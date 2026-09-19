import asyncio
import json
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from .provider import create_provider
from .runtime import InferenceRuntime

load_dotenv(Path(__file__).resolve().parents[3] / ".env")
provider_name = os.getenv("AGENT_PROVIDER", "qwen").lower()
model_name = os.getenv("AGENT_MODEL", "Qwen/Qwen3.5-4B")
default_max_tokens = int(os.getenv("AGENT_MAX_NEW_TOKENS", "160"))
default_temperature = float(os.getenv("AGENT_TEMPERATURE", "0.75"))
provider = create_provider(provider_name, model_name, default_max_tokens, default_temperature)
runtime = InferenceRuntime(provider, model_name, provider_name, int(os.getenv("AGENT_RUNTIME_HISTORY", "100")))
started_at = time.monotonic()


class Message(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(min_length=1, max_length=20_000)


class Metadata(BaseModel):
    consumer: Literal["discord", "voice_chat", "speak_for_me", "panel", "panel_test", "system", "unknown"] = "unknown"
    guildId: str | None = None
    channelId: str | None = None
    userId: str | None = None
    displayName: str | None = Field(default=None, max_length=100)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=32)
    temperature: float = Field(default=default_temperature, ge=0.0, le=2.0)
    max_tokens: int = Field(default=default_max_tokens, ge=1, le=2048)
    metadata: Metadata = Field(default_factory=Metadata)


@asynccontextmanager
async def lifespan(_: FastAPI):
    runtime.start()
    load_task = asyncio.create_task(provider.load())
    yield
    if not load_task.done(): load_task.cancel()
    await runtime.close()


app = FastAPI(title="JAMPA Generic LLM Service", version="0.3.0", lifespan=lifespan)


def model_state() -> str:
    return "READY" if provider.ready else "ERROR" if provider.error else "LOADING"


@app.get("/health")
async def health():
    state = model_state()
    body = {"service": "agent-service", "status": "healthy" if state == "READY" else "unhealthy" if state == "ERROR" else "starting",
            "version": app.version, "uptimeSeconds": int(time.monotonic() - started_at),
            "provider": provider_name, "model": model_name, "modelState": state,
            "inferenceState": "BUSY" if runtime.current else "IDLE", "modelLoaded": provider.ready,
            "requestCount": runtime.request_count, "queueLength": len(runtime.queued), "error": provider.error}
    return JSONResponse(body, status_code=200 if provider.ready else 503)


@app.get("/metrics")
async def metrics():
    return {"service": "agent-service", "requestCount": runtime.request_count,
            "queueLength": len(runtime.queued), "inferenceBusy": runtime.current is not None,
            "uptimeSeconds": int(time.monotonic() - started_at)}


@app.get("/runtime")
async def get_runtime():
    return runtime.snapshot(model_state=model_state(), uptime_seconds=int(time.monotonic() - started_at))


@app.post("/v1/chat")
async def chat(payload: ChatRequest):
    if not provider.ready: raise HTTPException(503, provider.error or "LLM is still loading")
    safe_metadata = payload.metadata.model_dump()
    try:
        return await runtime.submit(messages=[item.model_dump() for item in payload.messages],
                                    temperature=payload.temperature, max_tokens=payload.max_tokens,
                                    metadata=safe_metadata)
    except Exception as exc:
        raise HTTPException(500, f"LLM generation failed: {str(exc)[:1000]}") from exc


@app.post("/v1/chat/stream")
async def chat_stream(payload: ChatRequest):
    if not provider.ready: raise HTTPException(503, provider.error or "LLM is still loading")
    async def events():
        async for event in runtime.stream(
            messages=[item.model_dump() for item in payload.messages],
            temperature=payload.temperature, max_tokens=payload.max_tokens,
            metadata=payload.metadata.model_dump(),
        ):
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
    return StreamingResponse(events(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache", "X-Accel-Buffering": "no",
    })
