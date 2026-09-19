import json
import re
import shutil
from dataclasses import asdict, dataclass
from pathlib import Path

SAFE_NAME = re.compile(r"^[A-Za-z0-9ก-๙_-]{1,48}$")
ALLOWED_AUDIO = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm"}
PROFILE_FILE = "profile.json"
PERSONA_FILE = "persona.txt"


@dataclass
class Voice:
    name: str
    audio_path: str
    ref_text: str = ""
    persona: str = ""
    protected: bool = False


class VoiceStore:
    """File-backed voice profiles: profile.json, reference audio, and persona.txt."""

    def __init__(self, root: Path, default_name: str, default_audio: str, default_text: str,
                 default_persona_file: Path | str):
        self.root = root.resolve()
        self.default_name = default_name
        self.default_audio = Path(default_audio).resolve() if default_audio else None
        self.default_text = default_text
        self.default_persona_file = Path(default_persona_file).resolve()
        self.selection_path = self.root / ".selected-voice.json"
        self.root.mkdir(parents=True, exist_ok=True)
        self._migrate_default_profile()
        self._migrate_legacy_profiles()

    def validate_name(self, name: str) -> str:
        if not SAFE_NAME.fullmatch(name):
            raise ValueError("ชื่อเสียงใช้ได้เฉพาะตัวอักษร ตัวเลข _ และ - (ไม่เกิน 48 ตัว)")
        return name

    def profile_dir(self, name: str) -> Path:
        return self.root / self.validate_name(name)

    def profile_path(self, name: str) -> Path:
        return self.profile_dir(name) / PROFILE_FILE

    def persona_path(self, name: str) -> Path:
        return self.profile_dir(name) / PERSONA_FILE

    @staticmethod
    def _read_text(path: Path) -> str:
        try:
            return path.read_text(encoding="utf-8").strip()
        except OSError:
            return ""

    @staticmethod
    def _copy_if_missing(source: Path | None, target: Path) -> bool:
        if not source or not source.is_file() or target.exists():
            return False
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        return True

    def _archive_legacy_file(self, source: Path) -> None:
        if not source.is_file():
            return
        archive = self.root / ".legacy-flat-backup"
        archive.mkdir(exist_ok=True)
        target = archive / source.name
        if not target.exists():
            source.replace(target)

    def _write_profile(self, name: str, audio_filename: str, ref_text: str, protected: bool) -> None:
        payload = {"name": name, "referenceAudio": audio_filename,
                   "referenceText": ref_text.strip(), "personaFile": PERSONA_FILE,
                   "protected": protected}
        path = self.profile_path(name)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(path)

    def _migrate_default_profile(self) -> None:
        if not self.default_audio or not self.default_audio.is_file():
            return
        directory = self.profile_dir(self.default_name)
        reference = directory / f"reference{self.default_audio.suffix.lower()}"
        self._copy_if_missing(self.default_audio, reference)
        self._copy_if_missing(self.default_persona_file, directory / PERSONA_FILE)
        if not self.profile_path(self.default_name).is_file():
            self._write_profile(self.default_name, reference.name, self.default_text, protected=True)
        self._archive_legacy_file(self.root / f"{self.default_name}.persona.txt")

    def _migrate_legacy_profiles(self) -> None:
        """Copy the old flat layout into profile folders without destroying rollback files."""
        for metadata_path in sorted(self.root.glob("*.json")):
            if metadata_path == self.selection_path:
                continue
            try:
                data = json.loads(metadata_path.read_text(encoding="utf-8"))
                name = self.validate_name(data["name"])
                source_audio = (self.root / data["filename"]).resolve()
                if source_audio.parent != self.root or not source_audio.is_file():
                    source_audio = None
                legacy_persona = self.root / f"{name}.persona.txt"
                if not self.profile_path(name).is_file():
                    if not source_audio:
                        continue
                    directory = self.profile_dir(name)
                    reference = directory / f"reference{source_audio.suffix.lower()}"
                    self._copy_if_missing(source_audio, reference)
                    if not self._copy_if_missing(legacy_persona, directory / PERSONA_FILE):
                        self._copy_if_missing(self.default_persona_file, directory / PERSONA_FILE)
                    self._write_profile(name, reference.name, data.get("ref_text", ""), protected=False)
                if self.get(name):
                    self._archive_legacy_file(metadata_path)
                    if source_audio:
                        self._archive_legacy_file(source_audio)
                    self._archive_legacy_file(legacy_persona)
            except (OSError, KeyError, ValueError, json.JSONDecodeError):
                continue

    def _load_profile(self, directory: Path) -> Voice | None:
        try:
            data = json.loads((directory / PROFILE_FILE).read_text(encoding="utf-8"))
            name = self.validate_name(data["name"])
            if directory.name != name:
                return None
            audio_name = data["referenceAudio"]
            if Path(audio_name).name != audio_name or Path(audio_name).suffix.lower() not in ALLOWED_AUDIO:
                return None
            audio = (directory / audio_name).resolve()
            if audio.parent != directory.resolve() or not audio.is_file():
                return None
            persona_name = data.get("personaFile", PERSONA_FILE)
            if Path(persona_name).name != persona_name:
                return None
            return Voice(name, str(audio), data.get("referenceText", ""),
                         self._read_text(directory / persona_name),
                         bool(data.get("protected", name == self.default_name)))
        except (OSError, KeyError, ValueError, json.JSONDecodeError):
            return None

    def list(self) -> list[Voice]:
        voices = [voice for directory in sorted(self.root.iterdir())
                  if directory.is_dir() and (voice := self._load_profile(directory))]
        return sorted(voices, key=lambda voice: (not voice.protected, voice.name.casefold()))

    def get(self, name: str) -> Voice | None:
        self.validate_name(name)
        return self._load_profile(self.profile_dir(name))

    def persona(self, name: str) -> str:
        voice = self.get(name)
        if not voice:
            raise FileNotFoundError(name)
        return voice.persona

    def update_persona(self, name: str, persona: str) -> Voice:
        voice = self.get(name)
        if not voice:
            raise FileNotFoundError(name)
        self.persona_path(name).write_text(persona.strip(), encoding="utf-8")
        voice.persona = persona.strip()
        return voice

    def selected(self) -> str:
        try:
            name = json.loads(self.selection_path.read_text(encoding="utf-8"))["name"]
            return name if self.get(name) else self.default_name
        except (OSError, KeyError, ValueError, json.JSONDecodeError):
            return self.default_name

    def select(self, name: str) -> str:
        self.validate_name(name)
        if not self.get(name):
            raise FileNotFoundError(name)
        temporary = self.selection_path.with_suffix(".tmp")
        temporary.write_text(json.dumps({"name": name}, ensure_ascii=False), encoding="utf-8")
        temporary.replace(self.selection_path)
        return name

    def save(self, name: str, filename: str, content: bytes, ref_text: str) -> Voice:
        self.validate_name(name)
        suffix = Path(filename).suffix.lower()
        if suffix not in ALLOWED_AUDIO:
            raise ValueError("รองรับเฉพาะ wav, mp3, m4a, ogg, flac และ webm")
        existing = self.get(name)
        selected = self.get(self.selected())
        inherited_persona = existing.persona if existing else selected.persona if selected else ""
        directory = self.profile_dir(name)
        directory.mkdir(parents=True, exist_ok=True)
        audio_path = directory / f"reference{suffix}"
        audio_path.write_bytes(content)
        self.persona_path(name).write_text(inherited_persona, encoding="utf-8")
        self._write_profile(name, audio_path.name, ref_text,
                            protected=bool(existing and existing.protected))
        return self.get(name)

    def delete(self, name: str) -> None:
        voice = self.get(name)
        if not voice:
            raise FileNotFoundError(name)
        if voice.protected:
            raise ValueError("ไม่สามารถลบเสียงที่ protected ได้")
        was_selected = self.selected() == name
        directory = self.profile_dir(name).resolve()
        if directory.parent != self.root:
            raise ValueError("ตำแหน่ง voice profile ไม่ปลอดภัย")
        shutil.rmtree(directory)
        legacy_metadata = self.root / f"{name}.json"
        try:
            data = json.loads(legacy_metadata.read_text(encoding="utf-8"))
            legacy_audio = (self.root / data["filename"]).resolve()
            if legacy_audio.parent == self.root:
                legacy_audio.unlink(missing_ok=True)
        except (OSError, KeyError, json.JSONDecodeError):
            pass
        legacy_metadata.unlink(missing_ok=True)
        (self.root / f"{name}.persona.txt").unlink(missing_ok=True)
        if was_selected:
            self.select(self.default_name)

    @staticmethod
    def public(voice: Voice) -> dict[str, str | bool]:
        data = asdict(voice)
        data.pop("audio_path")
        return data
