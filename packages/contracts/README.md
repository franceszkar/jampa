# JAMPA contracts

Versioned JSON Schema documents shared by service clients. This package contains data
contracts only; services never import one another's implementation.

- `health.schema.json`: common lifecycle/health response
- `speech.schema.json`: TTS request
- `transcription.schema.json`: STT response
- `chat.schema.json`: Agent request/response
- `messenger.schema.json`: stateless Speak For Me request/response
