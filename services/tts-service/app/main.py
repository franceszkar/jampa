import asyncio
import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

import soundfile as sf
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from .config import settings
from .normalizer import normalize_text
from .providers import create_engine
from .voices import VoiceStore

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("tts.api")
engine = create_engine(settings)
started_at = time.monotonic()
metrics = {"requestCount": 0, "failedRequests": 0, "totalInferenceSeconds": 0.0, "lastInferenceSeconds": None}
voices = VoiceStore(
    settings.voice_dir, settings.default_voice, settings.default_ref_audio, settings.default_ref_text,
    settings.default_persona_file,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.temp_dir.mkdir(parents=True, exist_ok=True)
    # ให้ health endpoint ตอบได้ระหว่างดาวน์โหลด/โหลดโมเดล
    load_task = asyncio.create_task(engine.load())
    yield
    if not load_task.done():
        load_task.cancel()
    await engine.close()


app = FastAPI(title="JAMPA TTS Service", version="0.1.0", lifespan=lifespan)


class TTSRequest(BaseModel):
    text: str = Field(min_length=1)
    voice: str | None = None
    speed: float | None = Field(default=None, ge=0.75, le=1.25)
    cfgStrength: float | None = Field(default=None, ge=1.0, le=3.5)
    nfeStep: int | None = Field(default=None, ge=16, le=64)
    crossFadeDuration: float | None = Field(default=None, ge=0.0, le=0.5)


@app.get("/health")
async def health():
    status = "healthy" if engine.ready else "starting" if engine.loading else "unhealthy"
    body = {
        "service": "tts-service", "status": status, "version": app.version,
        "uptimeSeconds": int(time.monotonic() - started_at),
        "model": settings.model, "modelLoaded": engine.ready,
        "requestCount": metrics["requestCount"], "failedRequests": metrics["failedRequests"],
        "ready": engine.ready, "device": engine.device, "selectedVoice": voices.selected(),
        "speed": settings.speed, "trailing_silence_ms": settings.trailing_silence_ms,
        "cross_fade_duration": settings.cross_fade_duration,
        "nfe_step": settings.nfe_step, "cfg_strength": settings.cfg_strength,
        "error": engine.error,
    }
    # คืน 503 ระหว่างโหลด เพื่อให้ Docker healthcheck/depends_on รอโมเดลจริง
    return JSONResponse(body, status_code=200 if engine.ready else 503)


@app.get("/metrics")
async def service_metrics():
    count = metrics["requestCount"]
    return {
        "service": "tts-service", **metrics,
        "averageInferenceSeconds": metrics["totalInferenceSeconds"] / count if count else None,
        "modelLoaded": engine.ready, "device": engine.device,
        "uptimeSeconds": int(time.monotonic() - started_at),
    }


@app.get("/voices")
async def list_voices():
    return {"voices": [voices.public(voice) for voice in voices.list()],
            "selectedVoice": voices.selected()}


class VoiceSelection(BaseModel):
    name: str = Field(min_length=1, max_length=48)


class VoicePersona(BaseModel):
    persona: str = Field(max_length=20_000)


@app.put("/voices/selected")
async def select_voice(payload: VoiceSelection):
    try:
        return {"selectedVoice": voices.select(payload.name)}
    except FileNotFoundError as exc:
        raise HTTPException(404, f"ไม่พบเสียง '{payload.name}'") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.put("/voices/{name}/persona")
async def update_voice_persona(name: str, payload: VoicePersona):
    try:
        voice = voices.update_persona(name, payload.persona)
        return {**voices.public(voice), "personaFile": str(voices.persona_path(name).resolve())}
    except FileNotFoundError as exc:
        raise HTTPException(404, f"Voice '{name}' was not found") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get("/voices/{name}/persona")
async def get_voice_persona(name: str):
    try:
        return {
            "name": name,
            "persona": voices.persona(name),
            "personaFile": str(voices.persona_path(name).resolve()),
        }
    except FileNotFoundError as exc:
        raise HTTPException(404, f"Voice '{name}' was not found") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/voices", status_code=201)
async def add_voice(
    name: str = Form(...), ref_text: str = Form(""), file: UploadFile = File(...),
):
    content = await file.read(settings.max_upload_bytes + 1)
    if len(content) > settings.max_upload_bytes:
        raise HTTPException(413, "ไฟล์ใหญ่เกินขนาดที่กำหนด")
    try:
        voice = voices.save(name, file.filename or "voice.wav", content, ref_text)
        return voices.public(voice)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.delete("/voices/{name}")
async def delete_voice(name: str):
    try:
        voices.delete(name)
        return {"deleted": name}
    except FileNotFoundError as exc:
        raise HTTPException(404, f"ไม่พบเสียง '{name}'") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/v1/speech")
async def tts(payload: TTSRequest, background: BackgroundTasks):
    metrics["requestCount"] += 1
    if not engine.ready:
        raise HTTPException(503, f"โมเดลยังไม่พร้อม: {engine.error or 'กำลังโหลด'}")
    voice_name = payload.voice or voices.selected()
    voice = voices.get(voice_name)
    if not voice:
        raise HTTPException(404, f"ไม่พบเสียง '{voice_name}' กรุณาเพิ่มเสียงด้วย POST /voices")
    try:
        text = normalize_text(payload.text, settings.max_text_length)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    try:
        output, elapsed = await engine.synthesize(
            text, voice, speed=payload.speed, cfg_strength=payload.cfgStrength,
            nfe_step=payload.nfeStep, cross_fade_duration=payload.crossFadeDuration,
        )
        metrics["totalInferenceSeconds"] += elapsed
        metrics["lastInferenceSeconds"] = elapsed
        duration = sf.info(str(output)).duration
        logger.info("TTS | voice=%s | text=%r | audio=%.2fs | generate=%.2fs", voice.name, text, duration, elapsed)
        background.add_task(Path.unlink, output, missing_ok=True)
        return FileResponse(output, media_type="audio/wav", filename="speech.wav", background=background)
    except Exception as exc:
        metrics["failedRequests"] += 1
        logger.exception("สร้างเสียงไม่สำเร็จ")
        raise HTTPException(500, "สร้างเสียงไม่สำเร็จ กรุณาตรวจ log ของเซิร์ฟเวอร์") from exc


# Compatibility route for existing clients and scripts.
app.add_api_route("/tts", tts, methods=["POST"], include_in_schema=False)
