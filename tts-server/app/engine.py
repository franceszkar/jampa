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
PROJECT_ROOT = Path(__file__).resolve().parents[2]
LOCAL_FFMPEG = PROJECT_ROOT / "discord-bot" / "node_modules" / "ffmpeg-static" / "ffmpeg.exe"
if LOCAL_FFMPEG.is_file():
    os.environ["PATH"] = f"{LOCAL_FFMPEG.parent}{os.pathsep}{os.environ.get('PATH', '')}"

# เก็บ cache ของ matplotlib ใน workspace เพื่อเลี่ยง AppData permission บน Windows
MPL_CACHE = Path(tempfile.gettempdir()) / "discordtts-matplotlib"
MPL_CACHE.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("MPLCONFIGDIR", str(MPL_CACHE))

from flowtts.inference import AudioConfig, FlowTTSPipeline, ModelConfig

from .config import Settings
from .normalizer import split_for_tts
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

    async def synthesize(self, text: str, voice: Voice) -> tuple[Path, float]:
        if not self.pipeline:
            raise RuntimeError("โมเดลยังไม่พร้อมใช้งาน")
        self.config.temp_dir.mkdir(parents=True, exist_ok=True)
        output = NamedTemporaryFile(suffix=".wav", dir=self.config.temp_dir, delete=False)
        output.close()
        started = time.perf_counter()
        try:
            async with self.lock:
                generated: list[np.ndarray] = []
                sample_rate = 24000
                chunks = split_for_tts(text, self.config.chunk_length)
                logger.info("แบ่งข้อความเป็น %d ช่วง: %s", len(chunks), chunks)
                for chunk in chunks:
                    chunk_file = NamedTemporaryFile(
                        suffix=".wav", dir=self.config.temp_dir, delete=False
                    )
                    chunk_file.close()
                    try:
                        await asyncio.to_thread(
                            self.pipeline, text=chunk, ref_voice=voice.audio_path,
                            ref_text=voice.ref_text or None, output_file=chunk_file.name,
                            speed=self.config.speed,
                        )
                        audio, sample_rate = await asyncio.to_thread(sf.read, chunk_file.name)
                        generated.append(audio)
                    finally:
                        Path(chunk_file.name).unlink(missing_ok=True)

                # เว้นจังหวะระหว่างช่วง และเติมท้ายเพื่อไม่ให้ Discord กินพยางค์สุดท้าย
                pause_frames = int(sample_rate * self.config.chunk_pause_ms / 1000)
                tail_frames = int(sample_rate * self.config.trailing_silence_ms / 1000)
                pieces: list[np.ndarray] = []
                for index, audio in enumerate(generated):
                    pieces.append(audio)
                    if index < len(generated) - 1 and pause_frames > 0:
                        pieces.append(np.zeros(pause_frames, dtype=audio.dtype))
                if generated and tail_frames > 0:
                    pieces.append(np.zeros(tail_frames, dtype=generated[-1].dtype))
                await asyncio.to_thread(sf.write, output.name, np.concatenate(pieces), sample_rate)
            return Path(output.name), time.perf_counter() - started
        except Exception:
            Path(output.name).unlink(missing_ok=True)
            raise
