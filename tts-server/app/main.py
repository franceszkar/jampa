import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import soundfile as sf
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from .config import settings
from .engine import TTSEngine
from .normalizer import normalize_text
from .voices import VoiceStore

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger("tts.api")
engine = TTSEngine(settings)
voices = VoiceStore(
    settings.voice_dir, settings.default_voice, settings.default_ref_audio, settings.default_ref_text
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.temp_dir.mkdir(parents=True, exist_ok=True)
    # ให้ health endpoint ตอบได้ระหว่างดาวน์โหลด/โหลดโมเดล
    load_task = asyncio.create_task(engine.load())
    yield
    if not load_task.done():
        load_task.cancel()


app = FastAPI(title="Local Thai TTS", version="1.0.0", lifespan=lifespan)


class TTSRequest(BaseModel):
    text: str = Field(min_length=1)
    voice: str = settings.default_voice


@app.get("/health")
async def health():
    status = "ready" if engine.ready else "loading" if engine.loading else "error"
    body = {
        "status": status, "ready": engine.ready, "device": engine.device,
        "speed": settings.speed, "trailing_silence_ms": settings.trailing_silence_ms,
        "chunk_length": settings.chunk_length, "chunk_pause_ms": settings.chunk_pause_ms,
        "cross_fade_duration": settings.cross_fade_duration,
        "nfe_step": settings.nfe_step, "cfg_strength": settings.cfg_strength,
        "error": engine.error,
    }
    # คืน 503 ระหว่างโหลด เพื่อให้ Docker healthcheck/depends_on รอโมเดลจริง
    return JSONResponse(body, status_code=200 if engine.ready else 503)


@app.get("/voices")
async def list_voices():
    return {"voices": [voices.public(voice) for voice in voices.list()]}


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


@app.post("/tts")
async def tts(payload: TTSRequest, background: BackgroundTasks):
    if not engine.ready:
        raise HTTPException(503, f"โมเดลยังไม่พร้อม: {engine.error or 'กำลังโหลด'}")
    voice = voices.get(payload.voice)
    if not voice:
        raise HTTPException(404, f"ไม่พบเสียง '{payload.voice}' กรุณาเพิ่มเสียงด้วย POST /voices")
    try:
        text = normalize_text(payload.text, settings.max_text_length)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    try:
        output, elapsed = await engine.synthesize(text, voice)
        duration = sf.info(str(output)).duration
        logger.info("TTS | voice=%s | text=%r | audio=%.2fs | generate=%.2fs", voice.name, text, duration, elapsed)
        background.add_task(Path.unlink, output, missing_ok=True)
        return FileResponse(output, media_type="audio/wav", filename="speech.wav", background=background)
    except Exception as exc:
        logger.exception("สร้างเสียงไม่สำเร็จ")
        raise HTTPException(500, "สร้างเสียงไม่สำเร็จ กรุณาตรวจ log ของเซิร์ฟเวอร์") from exc
