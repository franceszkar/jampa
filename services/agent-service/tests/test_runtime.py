import asyncio
import unittest

from app.runtime import InferenceRuntime


class FakeProvider:
    def __init__(self):
        self.active = 0
        self.max_active = 0

    async def chat(self, messages, temperature, max_tokens):
        del temperature, max_tokens
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        try:
            await asyncio.sleep(0.02)
            if messages[-1]["content"] == "fail":
                raise RuntimeError("simulated failure")
            return messages[-1]["content"], {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        finally:
            self.active -= 1

    async def chat_stream(self, messages, temperature, max_tokens, on_chunk):
        content, usage = await self.chat(messages, temperature, max_tokens)
        for chunk in (content[:2], content[2:]):
            if chunk: await on_chunk(chunk)
        return content, usage


class RuntimeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.provider = FakeProvider()
        self.runtime = InferenceRuntime(self.provider, "test-model", "fake", history_limit=2)
        self.runtime.start()

    async def asyncTearDown(self):
        await self.runtime.close()

    async def submit(self, content):
        return await self.runtime.submit(messages=[{"role": "user", "content": content}], temperature=0.5,
                                         max_tokens=10, metadata={"consumer": "panel"})

    async def test_serializes_requests_and_bounds_history(self):
        results = await asyncio.gather(self.submit("one"), self.submit("two"), self.submit("three"))
        self.assertEqual([item["content"] for item in results], ["one", "two", "three"])
        self.assertEqual(self.provider.max_active, 1)
        self.assertEqual(len(self.runtime.history), 2)
        self.assertEqual(self.runtime.snapshot(model_state="READY", uptime_seconds=1)["queueLength"], 0)

    async def test_failure_does_not_wedge_queue(self):
        failed, succeeded = await asyncio.gather(self.submit("fail"), self.submit("after"), return_exceptions=True)
        self.assertIsInstance(failed, RuntimeError)
        self.assertEqual(succeeded["content"], "after")
        self.assertEqual([item["status"] for item in self.runtime.history], ["COMPLETED", "FAILED"])
        self.assertIsNone(self.runtime.current)

    async def test_stream_uses_same_serial_queue_and_reports_metrics(self):
        events = [event async for event in self.runtime.stream(
            messages=[{"role": "user", "content": "hello"}], temperature=0.5,
            max_tokens=10, metadata={"consumer": "panel"},
        )]
        self.assertEqual("".join(item["content"] for item in events if item["type"] == "chunk"), "hello")
        self.assertEqual(events[-1]["type"], "done")
        self.assertIsNotNone(events[-1]["ttftMs"])
        self.assertEqual(events[-1]["usage"]["total_tokens"], 2)

    async def test_stream_and_regular_requests_share_one_model_slot(self):
        async def collect_stream():
            return [event async for event in self.runtime.stream(
                messages=[{"role": "user", "content": "web"}], temperature=0.5,
                max_tokens=10, metadata={"consumer": "panel"},
            )]
        streamed, regular = await asyncio.gather(collect_stream(), self.submit("discord"))
        self.assertEqual(streamed[-1]["content"], "web")
        self.assertEqual(regular["content"], "discord")
        self.assertEqual(self.provider.max_active, 1)


if __name__ == "__main__":
    unittest.main()
