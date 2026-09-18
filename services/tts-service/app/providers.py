from .config import Settings


def create_engine(config: Settings):
    """Import only the selected provider implementation."""
    if config.model == "thonburian":
        from .engine import TTSEngine
        return TTSEngine(config)
    if config.model == "omnivoice":
        from .omnivoice_engine import OmniVoiceEngine
        return OmniVoiceEngine(config)
    raise ValueError(f"Unsupported TTS_MODEL: {config.model}")
