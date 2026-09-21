import asyncio
from pathlib import Path
from tempfile import NamedTemporaryFile


class FasterWhisperProvider:
    def __init__(self, model_name: str, device: str, compute_type: str, language: str, beam_size: int):
        self.model_name, self.device, self.compute_type = model_name, device, compute_type
        self.language, self.beam_size = language, beam_size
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
        del language  # Keep the API argument compatible; this Thai baseline is forced by STT_LANGUAGE.
        if not self.model: raise RuntimeError(self.error or "STT model is not ready")
        temporary = NamedTemporaryFile(suffix=".wav", delete=False)
        try:
            temporary.write(audio); temporary.close()
            async with self.lock:
                try:
                    text, info = await asyncio.to_thread(
                        self._transcribe_file, temporary.name
                    )
                except RuntimeError as exc:
                    if self.device != "cuda" or not self._is_cuda_runtime_error(exc):
                        raise
                    print(f"[stt-service] CUDA runtime unavailable ({exc}); falling back to CPU int8", flush=True)
                    await asyncio.to_thread(self._load_cpu_fallback)
                    text, info = await asyncio.to_thread(
                        self._transcribe_file, temporary.name
                    )
                print(
                    f"[stt-service] Transcribed "
                    f"language={info.language} "
                    f"duration={info.duration:.2f}s "
                    f"text={text}",
                    flush=True,
                )
            return {"text": text, "language": info.language, "duration": info.duration}
        finally:
            temporary.close()
            Path(temporary.name).unlink(missing_ok=True)

    def _transcribe_file(self, path: str):
        segments, info = self.model.transcribe(
            path, language=self.language, vad_filter=True, beam_size=self.beam_size
        )
        # faster-whisper performs inference while consuming this generator, so
        # consumption must stay inside the worker thread as well.
        text = " ".join(segment.text.strip() for segment in segments).strip()
        return text, info

    @staticmethod
    def _is_cuda_runtime_error(exc: RuntimeError) -> bool:
        message = str(exc).lower()
        return any(token in message for token in ("cublas", "cudnn", "cudart", "cuda"))

    def _load_cpu_fallback(self) -> None:
        from faster_whisper import WhisperModel
        self.model = WhisperModel(self.model_name, device="cpu", compute_type="int8")
        self.device = "cpu"
        self.compute_type = "int8"
        self.error = None
