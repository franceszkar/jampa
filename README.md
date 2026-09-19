# JAMPA

JAMPA is a local-first Discord Thai TTS bot organized as independently runnable
services. The existing ThonburianTTS voice pipeline is preserved; the refactor adds
clear boundaries for future speech recognition and agent capabilities.

## Architecture

```text
Discord <-> services/discord-gateway -> POST /v1/speech -> services/tts-service
                                      -> future STT/Agent APIs

Browser -> control-panel (Next.js :3000) -> control-plane/api (:8080)
                                          -> ServiceManager -> local processes
                                          -> agent-service runtime API (:8030)

packages/contracts contains versioned transport schemas only.
```

| Service | Port | Current responsibility |
|---|---:|---|
| Next.js panel | 3000 | Dashboard, TTS Studio, and LLM runtime monitor |
| Control API | 8080 | Local lifecycle, configuration, status, and bounded logs |
| Discord gateway | 8010 | Discord events, commands, voice playback, service calls |
| TTS service | 8000 | Existing ThonburianTTS inference and voice storage |
| STT service | 8020 | Provider-ready API boundary; no engine configured yet |
| Agent service | 8030 | Provider-ready chat boundary; development echo provider |

Management and service ports bind to `127.0.0.1` by default. Do not expose the
control plane publicly without adding authentication and transport security.

## Configuration

Copy `.env.example` to `.env` and set at least `DISCORD_BOT_TOKEN` and
`DISCORD_CLIENT_ID`. Never commit `.env`.

The TTS defaults are unchanged: the same model checkpoint, vocabulary, text
normalization, reference voice, speed, trailing silence, NFE, CFG and cross-fade
settings remain configurable through the existing environment
variables. Voice data lives in `services/tts-service/voices`.

## Native development

Requirements: Python 3.11, Node.js 20+, FFmpeg, and optionally an NVIDIA CUDA setup.
For RTX 50-series systems, install the matching PyTorch CUDA wheel before the TTS
requirements as described by PyTorch for the installed driver.

```bash
bash scripts/setup-native.sh
bash scripts/start-all.sh
```

`start-all.sh` starts the Service Manager, applies the **Full** profile, opens the
Next.js server, and keeps the terminal attached as a health monitor. Next.js logs
remain visible when the script owns that process. Press Ctrl+C to stop only the
manager and panel processes started by that invocation.

Open <http://127.0.0.1:3000>. The process manager can start, stop, and restart the
four services it owns. A service already running outside the panel is detected by
health checks but is not terminated by the panel, preventing accidental disruption.

The same page includes **TTS Studio**. Once TTS is healthy, select a voice, generate
speech, preview its waveform, apply non-destructive expression presets or manual
intensity/speed/tone adjustments, and download the rendered WAV. Audio editing runs
inside the browser and does not modify the model, reference voice, or server files.

The **Enhance / Recursive Voice** panel can register the current rendered WAV—or an
audio file processed in another application—as a new reference voice. Supply the
exact spoken transcript, save under a new name, and the Studio automatically selects
it for the next generation. Keep the original reference: repeated voice cloning can
accumulate noise and metallic artifacts instead of continually improving quality.

Each voice is stored as one self-contained profile under
`services/tts-service/voices/<voice-name>/`:

```text
profile.json
reference.wav
persona.txt
```

`preload.persona.txt` contains global spoken-output rules and is prepended by the
Discord gateway. `persona.txt` contains only the identity and style for that voice.
The first startup after upgrading copies legacy flat voice files into this layout;
the old files are moved to `.legacy-flat-backup/` for rollback and are no longer read.

### Selecting the TTS model

The TTS service card supports **Thonburian TTS** and **OmniVoice**. Model selection is
persisted in `control-plane/data/settings.json` and is editable only after the backend
confirms that the TTS process is fully stopped. Selecting a model does not start it;
the next Start uses the selected provider's isolated virtual environment and sets
`TTS_MODEL` for that process. Runtime hot-swapping is intentionally unsupported.

Install OmniVoice once, while TTS is stopped:

```bash
bash scripts/setup-omnivoice.sh
```

Then use: Stop Thonburian → wait for Stopped → select OmniVoice → Start. The first
OmniVoice startup downloads `k2-fsa/OmniVoice` unless `OMNIVOICE_CHECKPOINT` points to
a local model. Thonburian continues using `.venv`; OmniVoice uses `.venv-omnivoice`,
so only the selected provider and its model are loaded into the TTS process.

Use the control panel for individual service lifecycle actions. Separate start
scripts are intentionally omitted so there is only one supported startup path.

## APIs

- TTS: `POST /v1/speech` with `{"text":"...","voice":"default"}` returns `audio/wav`.
  Legacy `POST /tts` remains available. `GET /voices`, `POST /voices`,
  `GET|PUT /voices/{name}/persona`, `GET /health`, and `GET /metrics` remain available.
- STT: `POST /v1/transcriptions` accepts multipart audio. It returns `501` until a
  provider is configured; health is therefore `degraded`, not falsely healthy.
- LLM: `POST /v1/chat` accepts structured chat messages plus safe metadata and routes
  every consumer through one serialized Qwen queue. `GET /runtime` exposes bounded
  operational history for the Next.js `/llm` monitor. The `echo` provider remains
  available for lightweight wiring tests.
- Every service exposes the shared health shape from `packages/contracts`.

## Runtime profiles

### JAMPA conversations (V1)

Discord text and voice share one interaction gate. Every turn must independently
contain `จำปา` or `jampa`; ordinary text is discarded in the gateway before any AI
service call. Text responses are posted as replies. Voice is decoded after `/join`,
transcribed by faster-whisper, passed through the same gate and conversation service,
then queued through the existing TTS player. There is no follow-up mode or barge-in.

```bash
bash scripts/setup-ai.sh
bash scripts/start-all.sh
```

The default LLM is `Qwen/Qwen3.5-4B`; its weights and the faster-whisper `small`
model download on first start. Set `AGENT_PROVIDER=echo` for a test without Qwen.
The central service is intentionally stateless for conversation behavior; its bounded
request history is observability data only. Consumer prompts live in the Discord gateway.

Enable **Message Content Intent** in the Discord Developer Portal. The bot needs
View Channel, Read Message History and Send Messages; voice additionally needs
Connect and Speak.

Text test: send `สวัสดี` (no response), then `จำปา สวัสดี` (text reply). Voice test:
run `/join`, say `เกมนี้สนุกดี` (STT only), then `จำปา เกมนี้สนุกไหม` (STT → LLM →
TTS playback). Voice identity comes from Discord; there is no acoustic recognition.
Utterances are bounded by `VOICE_MAX_SECONDS`, end after `VOICE_SILENCE_MS`, and
responses use the existing non-overlapping playback queue.

### Speak For Me

Each guild administrator configures its own channel with `/set speak-for-me channel:`.
The channel ID and display name are persisted in
`services/discord-gateway/data/guild-settings.json`; routing uses only the ID.
Messages from human users in this channel bypass the wake-word gate, are rewritten
with the dedicated `app/messenger.txt` prompt, and enter the same
OmniVoice playback queue used by voice chat. If the LLM times out, fails, returns an
empty response, or drops a protected time/number/negation, the gateway speaks a
deterministic direct relay instead. Messenger calls are stateless and never enter
normal JAMPA conversation history. New guilds remain unconfigured until an admin runs
the command; no channel is guessed by name.

Slash commands are registered globally, so `DISCORD_GUILD_ID` is no longer used.
The gateway also removes legacy guild-scoped command copies after login to prevent
duplicate commands. Global command updates can take longer to appear than development
guild commands; restarting Discord or invoking the command once can trigger Discord's
command read-repair behavior.

The dashboard applies these simple desired-state sets:

- Full: Discord, TTS, STT, Agent
- TTS Only: Discord, TTS
- Sleep: Discord only
- Shutdown: all managed services stopped

Services with slow model loading report `starting` separately from stopped or
unhealthy. This foundation also allows a future gateway to ask the control plane to
start TTS lazily without coupling Discord code to Docker.

## Docker

```bash
docker compose up --build
```

The dashboard is at <http://127.0.0.1:8080>. Container management remains with
Compose; the containerized dashboard observes health but intentionally does not
mount the Docker socket. Run the control plane natively with `CONTROL_MANAGER=docker`
when host-side lifecycle buttons should execute Docker Compose.

GPU access is opt-in so machines without NVIDIA hardware can still validate the
stack:

```bash
docker compose -f docker-compose.yml -f infrastructure/docker/compose.gpu.yml up --build
```

NVIDIA mode requires NVIDIA Container Toolkit. GPU metrics degrade gracefully when
`nvidia-smi` is unavailable.

## Graceful shutdown and logs

The gateway leaves voice channels before closing. FastAPI stops accepting requests,
the TTS engine waits for its inference lock, drops the model reference, and clears
the CUDA cache. The native control plane captures the last 200 log lines per child.
Force-kill is used only after a 15-second graceful timeout.

Full voice operation requires the configured reference audio/model and may download
several gigabytes on first use. The ThonburianTTS upstream license includes
CC BY-NC-SA terms; review it before commercial distribution.
