from typing import Protocol


class TranscriptionProvider(Protocol):
    async def transcribe(self, audio: bytes, language: str | None = None) -> dict[str, str]: ...


class UnconfiguredProvider:
    async def transcribe(self, audio: bytes, language: str | None = None) -> dict[str, str]:
        raise RuntimeError("No STT provider is configured")
