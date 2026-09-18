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


if __name__ == "__main__":
    unittest.main()
