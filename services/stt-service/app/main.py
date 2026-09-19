import asyncio
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from dotenv import load_dotenv

from .provider import FasterWhisperProvider

load_dotenv(Path(__file__).resolve().parents[3] / ".env")
provider = FasterWhisperProvider(
    os.getenv("STT_MODEL", "large-v3"), os.getenv("STT_DEVICE", "cuda"),
    os.getenv("STT_COMPUTE_TYPE", "float16"),
    os.getenv("STT_LANGUAGE", "th"), int(os.getenv("STT_BEAM_SIZE", "5")),
)
started_at, request_count = time.monotonic(), 0


@asynccontextmanager
async def lifespan(_: FastAPI):
    print(
        f"[STT] model={provider.model_name} device={provider.device} "
        f"compute_type={provider.compute_type} language={provider.language} "
        f"beam_size={provider.beam_size}",
        flush=True,
    )
    task = asyncio.create_task(provider.load())
    yield
    if not task.done(): task.cancel()


app = FastAPI(title="JAMPA STT Service", version="0.2.0", lifespan=lifespan)


@app.get("/health")
async def health():
    status = "healthy" if provider.ready else "unhealthy" if provider.error else "starting"
    body = {"service": "stt-service", "status": status, "version": app.version,
            "uptimeSeconds": int(time.monotonic() - started_at), "provider": "faster-whisper",
            "model": provider.model_name, "modelLoaded": provider.ready,
            "device": provider.device, "computeType": provider.compute_type,
            "requestCount": request_count, "error": provider.error}
    return JSONResponse(body, status_code=200 if provider.ready else 503)


@app.get("/metrics")
async def metrics():
    return {"service": "stt-service", "requestCount": request_count,
            "uptimeSeconds": int(time.monotonic() - started_at)}


@app.post("/v1/transcriptions")
async def transcribe(file: UploadFile = File(...), language: str | None = Form(None)):
    global request_count
    request_count += 1
    try: return await provider.transcribe(await file.read(), language)
    except RuntimeError as exc: raise HTTPException(503, str(exc)) from exc
