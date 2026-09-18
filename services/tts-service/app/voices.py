import json
import re
from dataclasses import asdict, dataclass
from pathlib import Path

SAFE_NAME = re.compile(r"^[A-Za-z0-9ก-๙_-]{1,48}$")
ALLOWED_AUDIO = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm"}


@dataclass
class Voice:
    name: str
    audio_path: str
    ref_text: str = ""


class VoiceStore:
    """เก็บ metadata แยกจากไฟล์เสียง และป้องกัน path traversal ด้วยชื่อแบบ whitelist"""

    def __init__(self, root: Path, default_name: str, default_audio: str, default_text: str):
        self.root = root
        self.default_name = default_name
        self.default_audio = default_audio
        self.default_text = default_text
        self.root.mkdir(parents=True, exist_ok=True)

    def validate_name(self, name: str) -> str:
        if not SAFE_NAME.fullmatch(name):
            raise ValueError("ชื่อเสียงใช้ได้เฉพาะตัวอักษร ตัวเลข _ และ - (ไม่เกิน 48 ตัว)")
        return name

    def list(self) -> list[Voice]:
        voices: list[Voice] = []
        if self.default_audio and Path(self.default_audio).is_file():
            voices.append(Voice(self.default_name, str(Path(self.default_audio).resolve()), self.default_text))
        for metadata in sorted(self.root.glob("*.json")):
            try:
                data = json.loads(metadata.read_text(encoding="utf-8"))
                audio = self.root / data["filename"]
                if audio.is_file():
                    voices.append(Voice(data["name"], str(audio), data.get("ref_text", "")))
            except (OSError, KeyError, json.JSONDecodeError):
                continue
        return voices

    def get(self, name: str) -> Voice | None:
        return next((voice for voice in self.list() if voice.name == name), None)

    def save(self, name: str, filename: str, content: bytes, ref_text: str) -> Voice:
        self.validate_name(name)
        suffix = Path(filename).suffix.lower()
        if suffix not in ALLOWED_AUDIO:
            raise ValueError("รองรับเฉพาะ wav, mp3, m4a, ogg, flac และ webm")
        audio_path = self.root / f"{name}{suffix}"
        audio_path.write_bytes(content)
        metadata = {"name": name, "filename": audio_path.name, "ref_text": ref_text.strip()}
        (self.root / f"{name}.json").write_text(
            json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return Voice(name, str(audio_path), ref_text.strip())

    def delete(self, name: str) -> None:
        self.validate_name(name)
        if name == self.default_name:
            raise ValueError("ไม่สามารถลบเสียง default ได้")
        metadata_path = self.root / f"{name}.json"
        if not metadata_path.is_file():
            raise FileNotFoundError(name)
        try:
            data = json.loads(metadata_path.read_text(encoding="utf-8"))
            audio_path = (self.root / data["filename"]).resolve()
            if audio_path.parent != self.root.resolve():
                raise ValueError("ตำแหน่งไฟล์เสียงไม่ปลอดภัย")
            audio_path.unlink(missing_ok=True)
            metadata_path.unlink()
        except (KeyError, json.JSONDecodeError) as exc:
            raise ValueError("ข้อมูล voice เสียหาย") from exc

    @staticmethod
    def public(voice: Voice) -> dict[str, str]:
        data = asdict(voice)
        data.pop("audio_path")
        return data
