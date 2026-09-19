import asyncio
import time
import uuid
from collections import deque
from datetime import datetime, timezone


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class InferenceRuntime:
    def __init__(self, provider, model: str, provider_name: str, history_limit: int = 100):
        self.provider, self.model, self.provider_name = provider, model, provider_name
        self.history = deque(maxlen=history_limit)
        self.queue: asyncio.Queue = asyncio.Queue()
        self.queued: list[dict] = []
        self.current: dict | None = None
        self.request_count = 0
        self.worker_task: asyncio.Task | None = None

    def start(self):
        self.worker_task = asyncio.create_task(self._worker())

    async def close(self):
        if self.worker_task:
            self.worker_task.cancel()
            try: await self.worker_task
            except asyncio.CancelledError: pass

    async def submit(self, *, messages: list[dict], temperature: float, max_tokens: int, metadata: dict):
        future = await self._enqueue(messages=messages, temperature=temperature, max_tokens=max_tokens,
                                     metadata=metadata, stream_queue=None)
        return await future

    async def stream(self, *, messages: list[dict], temperature: float, max_tokens: int, metadata: dict):
        events: asyncio.Queue = asyncio.Queue()
        future = await self._enqueue(messages=messages, temperature=temperature, max_tokens=max_tokens,
                                     metadata=metadata, stream_queue=events)
        while True:
            event = await events.get()
            yield event
            if event["type"] in {"done", "error"}:
                try: await future
                except Exception: pass
                break

    async def _enqueue(self, *, messages: list[dict], temperature: float, max_tokens: int,
                       metadata: dict, stream_queue: asyncio.Queue | None):
        loop = asyncio.get_running_loop()
        future = loop.create_future()
        created_monotonic = time.monotonic()
        record = {
            "requestId": str(uuid.uuid4()), "status": "QUEUED", "model": self.model,
            "consumer": metadata.get("consumer") or "unknown",
            "guildId": metadata.get("guildId"), "channelId": metadata.get("channelId"),
            "userId": metadata.get("userId"), "displayName": metadata.get("displayName"),
            "createdAt": now_iso(), "startedAt": None, "completedAt": None,
            "messages": [{"role": item["role"], "content": item["content"]} for item in messages],
            "output": None, "error": None, "usage": None,
            "queueWaitMs": None, "ttftMs": None, "generationMs": None, "totalMs": None,
            "_createdMonotonic": created_monotonic,
        }
        self.request_count += 1
        self.queued.append(record)
        await self.queue.put((record, temperature, max_tokens, future, stream_queue))
        return future

    async def _worker(self):
        while True:
            record, temperature, max_tokens, future, stream_queue = await self.queue.get()
            started = time.monotonic()
            try:
                self.queued.remove(record)
                self.current = record
                record.update(status="RUNNING", startedAt=now_iso(),
                              queueWaitMs=round((started - record["_createdMonotonic"]) * 1000, 2))
                if stream_queue:
                    first_chunk = True
                    async def on_chunk(chunk):
                        nonlocal first_chunk
                        if first_chunk:
                            record["ttftMs"] = round((time.monotonic() - started) * 1000, 2)
                            first_chunk = False
                        await stream_queue.put({"type": "chunk", "content": chunk})
                    content, usage = await self.provider.chat_stream(
                        record["messages"], temperature, max_tokens, on_chunk
                    )
                else:
                    content, usage = await self.provider.chat(record["messages"], temperature, max_tokens)
                completed = time.monotonic()
                record.update(status="COMPLETED", completedAt=now_iso(), output=content, usage=usage,
                              generationMs=round((completed - started) * 1000, 2),
                              totalMs=round((completed - record["_createdMonotonic"]) * 1000, 2))
                result = {"requestId": record["requestId"], "content": content, "model": self.model,
                          "provider": self.provider_name, "usage": usage, "ttftMs": record["ttftMs"],
                          "generationMs": record["generationMs"]}
                if not future.cancelled(): future.set_result(result)
                if stream_queue: await stream_queue.put({"type": "done", **result})
            except Exception as exc:
                completed = time.monotonic()
                record.update(status="FAILED", completedAt=now_iso(), error=str(exc)[:2000],
                              generationMs=round((completed - started) * 1000, 2),
                              totalMs=round((completed - record["_createdMonotonic"]) * 1000, 2))
                if not future.cancelled(): future.set_exception(exc)
                if stream_queue: await stream_queue.put({"type": "error", "error": str(exc)[:1000]})
            finally:
                record.pop("_createdMonotonic", None)
                self.history.appendleft(record.copy())
                self.current = None
                self.queue.task_done()

    @staticmethod
    def public(record: dict | None):
        if record is None: return None
        return {key: value for key, value in record.items() if not key.startswith("_")}

    def snapshot(self, *, model_state: str, uptime_seconds: int):
        return {
            "model": self.model, "provider": self.provider_name, "modelState": model_state,
            "inferenceState": "BUSY" if self.current else "IDLE", "uptimeSeconds": uptime_seconds,
            "requestCount": self.request_count, "queueLength": len(self.queued),
            "currentRequest": self.public(self.current),
            "queuedRequests": [self.public(item) for item in self.queued],
            "recentRequests": [self.public(item) for item in self.history],
        }
