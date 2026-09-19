from pathlib import Path

from app.voices import VoiceStore


def make_store(tmp_path: Path) -> VoiceStore:
    default_audio = tmp_path / "default.wav"
    default_audio.write_bytes(b"RIFF")
    default_persona = tmp_path / "personality.txt"
    if not default_persona.exists():
        default_persona.write_text("default persona", encoding="utf-8")
    return VoiceStore(tmp_path / "voices", "default", str(default_audio), "hello", default_persona)


def test_selection_is_shared_and_persistent(tmp_path: Path):
    store = make_store(tmp_path)
    store.save("custom", "custom.wav", b"RIFF", "custom transcript")

    assert store.selected() == "default"
    assert store.select("custom") == "custom"
    assert make_store(tmp_path).selected() == "custom"


def test_deleting_selected_voice_returns_to_default(tmp_path: Path):
    store = make_store(tmp_path)
    store.save("custom", "custom.wav", b"RIFF", "custom transcript")
    store.select("custom")

    store.delete("custom")

    assert store.selected() == "default"


def test_voice_persona_is_stored_separately_and_inherited(tmp_path: Path):
    store = make_store(tmp_path)
    store.save("custom", "custom.wav", b"RIFF", "custom transcript")

    assert store.get("custom").persona == "default persona"
    store.update_persona("custom", "custom persona")
    assert make_store(tmp_path).get("custom").persona == "custom persona"

    store.select("custom")
    store.save("recursive", "recursive.wav", b"RIFF", "recursive transcript")
    assert store.get("recursive").persona == "custom persona"


def test_default_voice_edits_its_profile_persona_file(tmp_path: Path):
    store = make_store(tmp_path)
    bound_file = tmp_path / "voices" / "default" / "persona.txt"

    store.update_persona("default", "edited on disk")

    assert bound_file.read_text(encoding="utf-8") == "edited on disk"
    assert store.get("default").persona == "edited on disk"


def test_profile_keeps_audio_metadata_and_persona_together(tmp_path: Path):
    store = make_store(tmp_path)
    store.save("custom", "custom.wav", b"RIFF", "custom transcript")
    directory = tmp_path / "voices" / "custom"

    assert (directory / "profile.json").is_file()
    assert (directory / "reference.wav").read_bytes() == b"RIFF"
    assert (directory / "persona.txt").read_text(encoding="utf-8") == "default persona"


def test_legacy_flat_voice_is_migrated_and_archived_for_rollback(tmp_path: Path):
    root = tmp_path / "voices"
    root.mkdir()
    (root / "legacy.wav").write_bytes(b"RIFF")
    (root / "legacy.json").write_text(
        '{"name":"legacy","filename":"legacy.wav","ref_text":"old transcript"}',
        encoding="utf-8",
    )
    (root / "legacy.persona.txt").write_text("old persona", encoding="utf-8")

    store = make_store(tmp_path)

    assert store.get("legacy").ref_text == "old transcript"
    assert store.get("legacy").persona == "old persona"
    assert (root / "legacy" / "reference.wav").is_file()
    assert not (root / "legacy.json").exists()
    assert (root / ".legacy-flat-backup" / "legacy.json").is_file()
    assert (root / ".legacy-flat-backup" / "legacy.wav").is_file()
    assert (root / ".legacy-flat-backup" / "legacy.persona.txt").is_file()


def test_deleting_voice_also_deletes_persona_file(tmp_path: Path):
    store = make_store(tmp_path)
    store.save("custom", "custom.wav", b"RIFF", "custom transcript")
    persona_path = store.persona_path("custom")
    assert persona_path.is_file()

    store.delete("custom")

    assert not persona_path.exists()
