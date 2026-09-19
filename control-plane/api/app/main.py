import asyncio
import json
import os
import subprocess
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from .manager import (
    DockerComposeManager, ObserveOnlyManager, ProcessServiceManager, SERVICES,
    TTS_MODELS, tts_model_store,
)

started_at = time.monotonic()
manager_kind = os.getenv("CONTROL_MANAGER", "process")
manager = (DockerComposeManager() if manager_kind == "docker" else
           ObserveOnlyManager() if manager_kind == "observe" else ProcessServiceManager())
app = FastAPI(title="JAMPA Control Plane", version="0.1.0")

PROFILES = {
    "full": {"discord-gateway", "tts-service", "stt-service", "agent-service"},
    "tts-only": {"discord-gateway", "tts-service"},
    "sleep": {"discord-gateway"},
    "shutdown": set(),
}
tts_service_url = os.getenv("TTS_SERVICE_URL", "http://127.0.0.1:8000").rstrip("/")


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    voice: str = Field(default="default", min_length=1, max_length=48)
    speed: float | None = Field(default=None, ge=0.75, le=1.25)
    cfgStrength: float | None = Field(default=None, ge=1.0, le=3.5)
    nfeStep: int | None = Field(default=None, ge=16, le=64)
    crossFadeDuration: float | None = Field(default=None, ge=0.0, le=0.5)


class TtsModelSelection(BaseModel):
    model: str


class VoiceSelection(BaseModel):
    name: str = Field(min_length=1, max_length=48)


class VoicePersona(BaseModel):
    persona: str = Field(max_length=20_000)


def tts_request(
    path: str, *, payload: bytes | None = None, content_type: str | None = None,
    method: str | None = None,
) -> tuple[bytes, str]:
    headers = {"content-type": content_type} if content_type else {}
    request = urllib.request.Request(f"{tts_service_url}{path}", data=payload, headers=headers,
                                     method=method or ("POST" if payload is not None else "GET"))
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            return response.read(), response.headers.get_content_type()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:1000]
        raise RuntimeError(f"TTS service returned {exc.code}: {detail}") from exc
    except (OSError, TimeoutError) as exc:
        raise RuntimeError(f"TTS service is unavailable: {exc}") from exc


def multipart_voice(name: str, ref_text: str, filename: str, content: bytes, media_type: str) -> tuple[bytes, str]:
    boundary = f"jampa-{uuid.uuid4().hex}"
    safe_filename = filename.replace('"', "").replace("\r", "").replace("\n", "") or "reference.wav"
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\n{name}\r\n'.encode("utf-8"),
        f'--{boundary}\r\nContent-Disposition: form-data; name="ref_text"\r\n\r\n{ref_text}\r\n'.encode("utf-8"),
        (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{safe_filename}"\r\n'
         f'Content-Type: {media_type}\r\n\r\n').encode("utf-8"),
        content,
        f"\r\n--{boundary}--\r\n".encode("utf-8"),
    ]
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def system_metrics() -> dict:
    result = {"gpu": None}
    try:
        import psutil
        memory = psutil.virtual_memory()
        result.update({"cpuPercent": psutil.cpu_percent(), "memoryUsedBytes": memory.used,
                       "memoryTotalBytes": memory.total})
    except ImportError:
        pass
    try:
        query = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=3, check=True,
        ).stdout.splitlines()[0].split(", ")
        result["gpu"] = {"name": query[0], "memoryUsedMb": int(query[1]), "memoryTotalMb": int(query[2]),
                         "loadPercent": int(query[3]), "temperatureC": int(query[4])}
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        pass
    return result


@app.get("/health")
async def health():
    return {"service": "control-plane", "status": "healthy", "version": app.version,
            "uptimeSeconds": int(time.monotonic() - started_at)}


@app.get("/api/services")
async def services():
    return {"services": [manager.status(name) for name in SERVICES],
            "profiles": {name: sorted(enabled) for name, enabled in PROFILES.items()},
            "lifecycleEnabled": manager_kind != "observe",
            "system": system_metrics(), "uptimeSeconds": int(time.monotonic() - started_at)}


@app.get("/api/system")
async def system_status():
    return {"system": await asyncio.to_thread(system_metrics),
            "uptimeSeconds": int(time.monotonic() - started_at)}


@app.get("/api/profiles")
async def profiles():
    return {"profiles": {name: sorted(enabled) for name, enabled in PROFILES.items()},
            "lifecycleEnabled": manager_kind != "observe"}


@app.get("/api/services/{name}/status")
async def service_status(name: str):
    if name not in SERVICES:
        raise HTTPException(404, "Unknown service")
    return await asyncio.to_thread(manager.status, name)


@app.get("/api/services/tts/models")
async def tts_models():
    status = await asyncio.to_thread(manager.status, "tts-service")
    return {"models": list(TTS_MODELS), "selectedModel": tts_model_store.get(),
            "activeModel": status.get("activeModel"),
            "editable": status["state"] == "stopped" and not status["processRunning"],
            "serviceState": status["state"], "processRunning": status["processRunning"]}


@app.put("/api/services/tts/model")
async def select_tts_model(payload: TtsModelSelection):
    status = await asyncio.to_thread(manager.status, "tts-service")
    if status["state"] != "stopped" or status["processRunning"]:
        raise HTTPException(409, "TTS must be fully stopped before changing models")
    try:
        tts_model_store.set(payload.model)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"selectedModel": tts_model_store.get()}


@app.post("/api/services/{name}/{action}")
async def service_action(name: str, action: str):
    if name not in SERVICES or action not in {"start", "stop", "restart"}:
        raise HTTPException(404, "Unknown service or action")
    try:
        await asyncio.to_thread(getattr(manager, action), name)
        return await asyncio.to_thread(manager.status, name)
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        raise HTTPException(500, str(exc)) from exc


@app.get("/api/services/{name}/logs")
async def service_logs(name: str):
    if name not in SERVICES:
        raise HTTPException(404, "Unknown service")
    return {"service": name, "lines": await asyncio.to_thread(manager.logs, name)}


@app.post("/api/profiles/{profile}")
async def apply_profile(profile: str):
    if profile not in PROFILES:
        raise HTTPException(404, "Unknown profile")
    def change_profile():
        enabled = PROFILES[profile]
        # Stop expensive services first, then start dependencies before the gateway.
        for name in reversed(tuple(SERVICES)):
            if name not in enabled:
                manager.stop(name)
        for name in ("tts-service", "stt-service", "agent-service", "discord-gateway"):
            if name in enabled:
                manager.start(name)
        return {"profile": profile}
    return await asyncio.to_thread(change_profile)


@app.get("/api/tts/voices")
async def tts_voices():
    try:
        body, media_type = await asyncio.to_thread(tts_request, "/voices")
        return Response(body, media_type=media_type)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.put("/api/tts/voices/selected")
async def select_tts_voice(payload: VoiceSelection):
    try:
        request_body = json.dumps(payload.model_dump(), ensure_ascii=False).encode("utf-8")
        body, media_type = await asyncio.to_thread(
            tts_request, "/voices/selected", payload=request_body,
            content_type="application/json", method="PUT",
        )
        return Response(body, media_type=media_type)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.put("/api/tts/voices/{name}/persona")
async def update_tts_voice_persona(name: str, payload: VoicePersona):
    try:
        request_body = json.dumps(payload.model_dump(), ensure_ascii=False).encode("utf-8")
        body, media_type = await asyncio.to_thread(
            tts_request, f"/voices/{quote(name, safe='')}/persona", payload=request_body,
            content_type="application/json", method="PUT",
        )
        return Response(body, media_type=media_type)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.get("/api/tts/voices/{name}/persona")
async def get_tts_voice_persona(name: str):
    try:
        body, media_type = await asyncio.to_thread(
            tts_request, f"/voices/{quote(name, safe='')}/persona"
        )
        return Response(body, media_type=media_type)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.post("/api/tts/speech")
async def tts_speech(payload: SpeechRequest):
    try:
        request_body = json.dumps(payload.model_dump(), ensure_ascii=False).encode("utf-8")
        try:
            body, media_type = await asyncio.to_thread(
                tts_request, "/v1/speech", payload=request_body, content_type="application/json"
            )
        except RuntimeError as exc:
            if "returned 404" not in str(exc):
                raise
            body, media_type = await asyncio.to_thread(
                tts_request, "/tts", payload=request_body, content_type="application/json"
            )
        return Response(body, media_type=media_type, headers={
            "Content-Disposition": 'attachment; filename="jampa-speech.wav"',
            "Cache-Control": "no-store",
        })
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.post("/api/tts/voices", status_code=201)
async def add_tts_voice(
    name: str = Form(..., min_length=1, max_length=48),
    ref_text: str = Form(..., min_length=1, max_length=2000),
    file: UploadFile = File(...),
):
    content = await file.read(20 * 1024 * 1024 + 1)
    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(413, "Reference audio must not exceed 20 MB")
    body, content_type = multipart_voice(
        name.strip(), ref_text.strip(), file.filename or "reference.wav", content,
        file.content_type or "audio/wav",
    )
    try:
        response, media_type = await asyncio.to_thread(
            tts_request, "/voices", payload=body, content_type=content_type
        )
        return Response(response, media_type=media_type)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.delete("/api/tts/voices/{name}")
async def delete_tts_voice(name: str):
    try:
        response, media_type = await asyncio.to_thread(
            tts_request, f"/voices/{quote(name, safe='')}", method="DELETE"
        )
        return Response(response, media_type=media_type)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.get("/", include_in_schema=False)
async def dashboard():
    return {"service": "control-plane", "ui": "Next.js", "uiUrl": "http://127.0.0.1:3000"}
