import asyncio
import logging
import os
import time
from pathlib import Path
from tempfile import NamedTemporaryFile

import numpy as np
import soundfile as sf
import torch

from .config import Settings
from .voices import Voice

logger = logging.getLogger("tts.omnivoice")

PROJECT_ROOT = Path(__file__).resolve().parents[3]
LOCAL_FFMPEG = PROJECT_ROOT / "services" / "discord-gateway" / "node_modules" / "ffmpeg-static" / "ffmpeg.exe"
if LOCAL_FFMPEG.is_file():
    os.environ["PATH"] = f"{LOCAL_FFMPEG.parent}{os.pathsep}{os.environ.get('PATH', '')}"


class OmniVoiceEngine:
    def __init__(self, config: Settings):
        self.config = config
        self.model = None
        self.loading = False
        self.error: str | None = None
        self.lock = asyncio.Lock()
        self.device = self._device()

    def _device(self) -> str:
        if self.config.device != "auto":
            return self.config.device
        return "cuda:0" if torch.cuda.is_available() else "cpu"

    @property
    def ready(self) -> bool:
        return self.model is not None

    async def load(self) -> None:
        self.loading = True
        self.error = None
        try:
            try:
                from omnivoice import OmniVoice
            except ImportError as exc:
                raise RuntimeError(
                    "OmniVoice is not installed. Run bash scripts/setup-omnivoice.sh while TTS is stopped."
                ) from exc
            dtype = torch.float16 if self.device.startswith("cuda") else torch.float32
            logger.info("Loading %s on %s", self.config.omnivoice_checkpoint, self.device)
            self.model = await asyncio.to_thread(
                OmniVoice.from_pretrained, self.config.omnivoice_checkpoint,
                device_map=self.device, dtype=dtype,
            )
            logger.info("OmniVoice loaded successfully")
        except Exception as exc:
            self.error = str(exc)
            logger.exception("Unable to load OmniVoice")
        finally:
            self.loading = False

    async def synthesize(
        self, text: str, voice: Voice, *, speed: float | None = None,
        cfg_strength: float | None = None, nfe_step: int | None = None,
        cross_fade_duration: float | None = None,
    ) -> tuple[Path, float]:
        del cross_fade_duration
        if self.model is None:
            raise RuntimeError("OmniVoice is not ready")
        self.config.temp_dir.mkdir(parents=True, exist_ok=True)
        output = NamedTemporaryFile(suffix=".wav", dir=self.config.temp_dir, delete=False)
        output.close()
        started = time.perf_counter()
        try:
            async with self.lock:
                audios = await asyncio.to_thread(
                    self.model.generate,
                    text=text, ref_audio=voice.audio_path, ref_text=voice.ref_text or None,
                    speed=speed if speed is not None else self.config.speed,
                    num_step=nfe_step if nfe_step is not None else self.config.nfe_step,
                    guidance_scale=cfg_strength if cfg_strength is not None else self.config.cfg_strength,
                )
                audio = np.asarray(audios[0])
                sample_rate = int(self.model.sampling_rate or 24000)
                tail_frames = int(sample_rate * self.config.trailing_silence_ms / 1000)
                if tail_frames:
                    audio = np.concatenate((audio, np.zeros(tail_frames, dtype=audio.dtype)))
                await asyncio.to_thread(sf.write, output.name, audio, sample_rate)
            return Path(output.name), time.perf_counter() - started
        except Exception:
            Path(output.name).unlink(missing_ok=True)
            raise

    async def close(self) -> None:
        async with self.lock:
            self.model = None
            if torch.cuda.is_available():
                await asyncio.to_thread(torch.cuda.empty_cache)
