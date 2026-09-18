"""Standalone TTS: อ่านไฟล์ โหลดโมเดลจาก .env และสร้าง WAV โดยไม่ใช้ HTTP server"""

import argparse
import asyncio
import io
import re
import sys
import wave
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
TTS_ROOT = PROJECT_ROOT / "services" / "tts-service"
OUTPUT_DIR = PROJECT_ROOT / "output"
sys.path.insert(0, str(TTS_ROOT))

from app.config import settings  # noqa: E402
from app.engine import TTSEngine  # noqa: E402
from app.normalizer import normalize_text  # noqa: E402
from app.voices import VoiceStore  # noqa: E402


def split_requests(text: str, limit: int) -> list[str]:
    """แบ่งไฟล์ยาว โดยโหลดโมเดลเพียงครั้งเดียวตลอดทั้งไฟล์"""
    text = re.sub(r"\s+", " ", text).strip()
    chunks: list[str] = []
    while len(text) > limit:
        window = text[: limit + 1]
        candidates = [window.rfind(mark, limit // 2) for mark in ("。", ".", "!", "?", " ", ",")]
        break_at = max(candidates)
        if break_at < limit // 2:
            break_at = limit
        else:
            break_at += 1
        chunks.append(text[:break_at].strip())
        text = text[break_at:].strip()
    if text:
        chunks.append(text)
    return chunks


def merge_wavs(parts: list[bytes], destination: Path) -> float:
    params = None
    frames: list[bytes] = []
    total_frames = 0
    for part in parts:
        with wave.open(io.BytesIO(part), "rb") as source:
            current = (source.getnchannels(), source.getsampwidth(), source.getframerate())
            if params is None:
                params = current
            elif current != params:
                raise RuntimeError("รูปแบบ WAV แต่ละช่วงไม่ตรงกัน")
            frame_count = source.getnframes()
            total_frames += frame_count
            frames.append(source.readframes(frame_count))
    if not params:
        raise RuntimeError("โมเดลไม่คืนข้อมูลเสียง")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(destination), "wb") as output:
        output.setnchannels(params[0])
        output.setsampwidth(params[1])
        output.setframerate(params[2])
        for frame_data in frames:
            output.writeframes(frame_data)
    return total_frames / params[2]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Standalone Thai TTS จากไฟล์ UTF-8")
    parser.add_argument("text_file", type=Path, help="ไฟล์ข้อความ UTF-8")
    parser.add_argument("--voice", default=None, help="ชื่อเสียง; ค่าเริ่มต้นอ่านจาก .env")
    parser.add_argument("--output", type=Path, help="ชื่อ WAV; ค่าเริ่มต้นอยู่ใน output/")
    return parser.parse_args()


async def generate(args: argparse.Namespace) -> tuple[Path, float]:
    try:
        text = args.text_file.read_text(encoding="utf-8-sig").strip()
    except OSError as error:
        raise RuntimeError(f"อ่านไฟล์ไม่ได้: {error}") from error
    if not text:
        raise RuntimeError("ไฟล์ข้อความว่าง")

    voice_name = args.voice or settings.default_voice
    store = VoiceStore(
        settings.voice_dir, settings.default_voice,
        settings.default_ref_audio, settings.default_ref_text,
    )
    voice = store.get(voice_name)
    if not voice:
        raise RuntimeError(f"ไม่พบเสียง '{voice_name}' ตรวจ DEFAULT_REF_AUDIO หรือ voices/")

    destination = args.output or OUTPUT_DIR / f"tts-{datetime.now():%Y%m%d-%H%M%S}.wav"
    if not destination.is_absolute():
        destination = OUTPUT_DIR / destination

    print("Standalone mode: ไม่ได้เรียก TTS server")
    engine = TTSEngine(settings)
    print(
        f"device={engine.device}, speed={settings.speed}, nfe={settings.nfe_step}, "
        f"cfg={settings.cfg_strength}, voice={voice_name}"
    )
    await engine.load()
    if not engine.ready:
        raise RuntimeError(f"โหลดโมเดลไม่สำเร็จ: {engine.error}")

    requests = split_requests(text, settings.max_text_length)
    audio_parts: list[bytes] = []
    for index, request_text in enumerate(requests, 1):
        normalized = normalize_text(request_text, settings.max_text_length)
        print(f"[{index}/{len(requests)}] {normalized[:100]}")
        generated_path, _ = await engine.synthesize(normalized, voice)
        try:
            audio_parts.append(generated_path.read_bytes())
        finally:
            generated_path.unlink(missing_ok=True)

    duration = merge_wavs(audio_parts, destination)
    return destination, duration


def main() -> int:
    try:
        destination, duration = asyncio.run(generate(parse_args()))
    except (RuntimeError, ValueError) as error:
        print(f"ผิดพลาด: {error}", file=sys.stderr)
        return 1
    print(f"สำเร็จ: {destination.resolve()} ({duration:.2f} วินาที)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
