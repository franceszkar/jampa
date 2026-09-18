import asyncio
import logging
import os
import sys
import tempfile
import time
from pathlib import Path
from tempfile import NamedTemporaryFile

import torch
import numpy as np
import soundfile as sf

# upstream wheel 1.0.0 ไม่บรรจุ flowtts จึงโหลด source revision ที่ vendor ไว้โดยตรง
VENDORED_THONBURIAN = Path(__file__).resolve().parents[1] / "vendor" / "thonburian-tts"
if VENDORED_THONBURIAN.is_dir():
    sys.path.insert(0, str(VENDORED_THONBURIAN))

# Native Windows ใช้ ffmpeg-static ของฝั่ง Node ได้ จึงไม่บังคับให้ติดตั้งซ้ำทั้งเครื่อง
PROJECT_ROOT = Path(__file__).resolve().parents[3]
LOCAL_FFMPEG = PROJECT_ROOT / "services" / "discord-gateway" / "node_modules" / "ffmpeg-static" / "ffmpeg.exe"
if LOCAL_FFMPEG.is_file():
    os.environ["PATH"] = f"{LOCAL_FFMPEG.parent}{os.pathsep}{os.environ.get('PATH', '')}"

# เก็บ cache ของ matplotlib ใน workspace เพื่อเลี่ยง AppData permission บน Windows
MPL_CACHE = Path(tempfile.gettempdir()) / "discordtts-matplotlib"
MPL_CACHE.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("MPLCONFIGDIR", str(MPL_CACHE))

from flowtts.inference import AudioConfig, FlowTTSPipeline, ModelConfig

from .config import Settings
from .voices import Voice

logger = logging.getLogger("tts.engine")


class TTSEngine:
    """โหลดโมเดลหนึ่งครั้ง และ serialize inference เพื่อป้องกันงานชนกันใน GPU"""

    def __init__(self, config: Settings):
        self.config = config
        self.pipeline: FlowTTSPipeline | None = None
        self.loading = False
        self.error: str | None = None
        self.lock = asyncio.Lock()
        self.device = self._device()

    def _device(self) -> str:
        if self.config.device != "auto":
            return self.config.device
        return "cuda" if torch.cuda.is_available() else "cpu"

    async def load(self) -> None:
        self.loading = True
        self.error = None
        try:
            logger.info("กำลังโหลด ThonburianTTS บน %s", self.device)
            model = ModelConfig(
                language="th", model_type="F5", checkpoint=self.config.checkpoint,
                vocab_file=self.config.vocab, vocoder="vocos", device=self.device,
            )
            audio = AudioConfig(
                silence_threshold=-45,
                cfg_strength=self.config.cfg_strength,
                nfe_step=self.config.nfe_step,
                cross_fade_duration=self.config.cross_fade_duration,
                speed=self.config.speed,
            )
            self.pipeline = await asyncio.to_thread(
                FlowTTSPipeline, model_config=model, audio_config=audio,
                temp_dir=str(self.config.temp_dir / "pipeline"),
            )
            logger.info("โหลดโมเดลสำเร็จและพร้อมใช้งาน")
        except Exception as exc:
            self.error = str(exc)
            logger.exception("โหลดโมเดลไม่สำเร็จ")
        finally:
            self.loading = False

    @property
    def ready(self) -> bool:
        return self.pipeline is not None

    async def synthesize(
        self, text: str, voice: Voice, *, speed: float | None = None,
        cfg_strength: float | None = None, nfe_step: int | None = None,
        cross_fade_duration: float | None = None,
    ) -> tuple[Path, float]:
        if not self.pipeline:
            raise RuntimeError("โมเดลยังไม่พร้อมใช้งาน")
        self.config.temp_dir.mkdir(parents=True, exist_ok=True)
        output = NamedTemporaryFile(suffix=".wav", dir=self.config.temp_dir, delete=False)
        output.close()
        started = time.perf_counter()
        try:
            async with self.lock:
                audio_config = self.pipeline.audio_config
                previous = (audio_config.cfg_strength, audio_config.nfe_step, audio_config.cross_fade_duration)
                audio_config.cfg_strength = cfg_strength if cfg_strength is not None else self.config.cfg_strength
                audio_config.nfe_step = nfe_step if nfe_step is not None else self.config.nfe_step
                audio_config.cross_fade_duration = (
                    cross_fade_duration if cross_fade_duration is not None else self.config.cross_fade_duration
                )
                request_speed = speed if speed is not None else self.config.speed
                # ส่งข้อความทั้ง request เข้า pipeline ครั้งเดียว เพื่อคง prosody และ
                # น้ำเสียงต่อเนื่องตลอดประโยค ไม่ตัดเป็นช่วงระดับคำเอง
                logger.info(
                    "ส่งข้อความเข้า pipeline ครั้งเดียว | speed=%.2f cfg=%.2f nfe=%d crossfade=%.2f | %s",
                    request_speed, audio_config.cfg_strength, audio_config.nfe_step,
                    audio_config.cross_fade_duration, text,
                )
                try:
                    await asyncio.to_thread(
                        self.pipeline, text=text, ref_voice=voice.audio_path,
                        ref_text=voice.ref_text or None, output_file=output.name,
                        speed=request_speed,
                    )
                finally:
                    (audio_config.cfg_strength, audio_config.nfe_step,
                     audio_config.cross_fade_duration) = previous
                audio, sample_rate = await asyncio.to_thread(sf.read, output.name)

                # เติมท้ายอย่างเดียวเพื่อไม่ให้ Discord กินพยางค์สุดท้าย
                tail_frames = int(sample_rate * self.config.trailing_silence_ms / 1000)
                if tail_frames > 0:
                    tail_shape = (tail_frames, *audio.shape[1:])
                    audio = np.concatenate((audio, np.zeros(tail_shape, dtype=audio.dtype)))
                    await asyncio.to_thread(sf.write, output.name, audio, sample_rate)
            return Path(output.name), time.perf_counter() - started
        except Exception:
            Path(output.name).unlink(missing_ok=True)
            raise

    async def close(self) -> None:
        """Release model references and return cached CUDA memory on shutdown."""
        async with self.lock:
            self.pipeline = None
            if torch.cuda.is_available():
                await asyncio.to_thread(torch.cuda.empty_cache)
