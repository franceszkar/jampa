import os
import time

from fastapi import FastAPI
from pydantic import BaseModel, Field

from .provider import EchoProvider

app = FastAPI(title="JAMPA Agent Service", version="0.1.0")
provider = EchoProvider()
started_at = time.monotonic()
request_count = 0


class ChatRequest(BaseModel):
    guildId: str
    channelId: str
    userId: str
    message: str = Field(min_length=1)


@app.get("/health")
async def health():
    return {"service": "agent-service", "status": "healthy", "version": app.version,
            "uptimeSeconds": int(time.monotonic() - started_at),
            "provider": os.getenv("AGENT_PROVIDER", "echo"), "requestCount": request_count}


@app.get("/metrics")
async def metrics():
    return {"service": "agent-service", "requestCount": request_count,
            "uptimeSeconds": int(time.monotonic() - started_at)}


@app.post("/v1/chat")
async def chat(payload: ChatRequest):
    global request_count
    request_count += 1
    text = await provider.chat(guild_id=payload.guildId, channel_id=payload.channelId,
                               user_id=payload.userId, message=payload.message)
    return {"text": text}
