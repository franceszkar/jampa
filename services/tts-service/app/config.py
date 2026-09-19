import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

# โหลด .env ที่ root สำหรับ native mode; ค่า environment ที่มีอยู่แล้วจะไม่ถูกทับ
load_dotenv(Path(__file__).resolve().parents[3] / ".env")


def _path(name: str, default: str) -> Path:
    """แปลง relative path โดยยึด tts-service เพื่อให้ server/standalone เห็นไฟล์เดียวกัน"""
    value = Path(os.getenv(name, default)).expanduser()
    if not value.is_absolute():
        value = Path(__file__).resolve().parents[1] / value
    return value.resolve()


@dataclass(frozen=True)
class Settings:
    model: str = os.getenv("TTS_MODEL", "thonburian").lower()
    voice_dir: Path = _path("VOICE_DIR", "./voices")
    temp_dir: Path = _path("TEMP_DIR", "./tmp")
    default_voice: str = os.getenv("DEFAULT_VOICE", "default")
    default_ref_audio: str = os.getenv("DEFAULT_REF_AUDIO", "")
    default_ref_text: str = os.getenv("DEFAULT_REF_TEXT", "")
    default_persona_file: Path = _path(
        "DEFAULT_PERSONA_FILE", "../discord-gateway/prompts/personality.txt"
    )
    checkpoint: str = os.getenv(
        "MODEL_CHECKPOINT",
        "hf://biodatlab/ThonburianTTS/megaF5/mega_f5_last.safetensors",
    )
    vocab: str = os.getenv(
        "MODEL_VOCAB", "hf://biodatlab/ThonburianTTS/megaF5/mega_vocab.txt"
    )
    omnivoice_checkpoint: str = os.getenv("OMNIVOICE_CHECKPOINT", "k2-fsa/OmniVoice")
    device: str = os.getenv("MODEL_DEVICE", "auto")
    speed: float = float(os.getenv("TTS_SPEED", "0.95"))
    trailing_silence_ms: int = int(os.getenv("TTS_TRAILING_SILENCE_MS", "350"))
    cross_fade_duration: float = float(os.getenv("TTS_CROSS_FADE_DURATION", "0.10"))
    nfe_step: int = int(os.getenv("TTS_NFE_STEP", "32"))
    cfg_strength: float = float(os.getenv("TTS_CFG_STRENGTH", "2.0"))
    max_text_length: int = int(os.getenv("MAX_TEXT_LENGTH", "300"))
    max_upload_bytes: int = int(os.getenv("MAX_UPLOAD_MB", "20")) * 1024 * 1024


settings = Settings()
