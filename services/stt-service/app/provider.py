import asyncio
from pathlib import Path
from tempfile import NamedTemporaryFile


class FasterWhisperProvider:
    def __init__(self, model_name: str, device: str, compute_type: str):
        self.model_name, self.device, self.compute_type = model_name, device, compute_type
        self.model, self.error = None, None
        self.lock = asyncio.Lock()

    @property
    def ready(self) -> bool: return self.model is not None

    async def load(self) -> None:
        try:
            from faster_whisper import WhisperModel
            self.model = await asyncio.to_thread(
                WhisperModel, self.model_name, device=self.device, compute_type=self.compute_type
            )
        except Exception as exc:
            self.error = str(exc)

    async def transcribe(self, audio: bytes, language: str | None = None) -> dict:
        if not self.model: raise RuntimeError(self.error or "STT model is not ready")
        temporary = NamedTemporaryFile(suffix=".wav", delete=False)
        try:
            temporary.write(audio); temporary.close()
            async with self.lock:
                segments, info = await asyncio.to_thread(
                    self.model.transcribe, temporary.name, language=language or None,
                    vad_filter=True, beam_size=5,
                )
                text = " ".join(segment.text.strip() for segment in segments).strip()
            return {"text": text, "language": info.language, "duration": info.duration}
        finally:
            temporary.close()
            Path(temporary.name).unlink(missing_ok=True)
