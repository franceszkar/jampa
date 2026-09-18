import time

from fastapi import FastAPI, File, HTTPException, UploadFile

from .provider import UnconfiguredProvider

app = FastAPI(title="JAMPA STT Service", version="0.1.0")
provider = UnconfiguredProvider()
started_at = time.monotonic()
request_count = 0


@app.get("/health")
async def health():
    return {"service": "stt-service", "status": "degraded", "version": app.version,
            "uptimeSeconds": int(time.monotonic() - started_at), "provider": "unconfigured",
            "requestCount": request_count}


@app.get("/metrics")
async def metrics():
    return {"service": "stt-service", "requestCount": request_count,
            "uptimeSeconds": int(time.monotonic() - started_at)}


@app.post("/v1/transcriptions")
async def transcribe(file: UploadFile = File(...), language: str | None = None):
    global request_count
    request_count += 1
    try:
        return await provider.transcribe(await file.read(), language)
    except RuntimeError as exc:
        raise HTTPException(501, str(exc)) from exc
