from typing import Protocol


class AgentProvider(Protocol):
    async def chat(self, *, guild_id: str, channel_id: str, user_id: str, message: str) -> str: ...


class EchoProvider:
    """Safe development provider; replace through the Agent boundary, not the gateway."""

    async def chat(self, *, guild_id: str, channel_id: str, user_id: str, message: str) -> str:
        return message
