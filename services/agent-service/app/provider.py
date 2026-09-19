import asyncio
from queue import Empty
from typing import Protocol


def next_stream_chunk(iterator):
    try:
        return True, next(iterator)
    except StopIteration:
        return False, None


class AgentProvider(Protocol):
    ready: bool
    error: str | None
    async def load(self) -> None: ...
    async def chat(self, messages: list[dict[str, str]], temperature: float, max_tokens: int) -> tuple[str, dict]: ...
    async def chat_stream(self, messages: list[dict[str, str]], temperature: float, max_tokens: int, on_chunk) -> tuple[str, dict]: ...


class EchoProvider:
    ready = True
    error = None
    async def load(self) -> None: return None
    async def chat(self, messages: list[dict[str, str]], temperature: float, max_tokens: int) -> tuple[str, dict]:
        del temperature, max_tokens
        content = messages[-1]["content"]
        return content, {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    async def chat_stream(self, messages, temperature, max_tokens, on_chunk):
        content, usage = await self.chat(messages, temperature, max_tokens)
        await on_chunk(content)
        return content, usage


class QwenProvider:
    def __init__(self, model: str, max_new_tokens: int, temperature: float):
        self.model_name, self.max_new_tokens, self.temperature = model, max_new_tokens, temperature
        self.pipeline, self.ready, self.error = None, False, None
        self.lock = asyncio.Lock()

    async def load(self) -> None:
        try:
            from transformers import pipeline
            self.pipeline = await asyncio.to_thread(
                pipeline, "image-text-to-text", model=self.model_name, device_map="auto", dtype="auto"
            )
            self.ready = True
        except Exception as exc:
            self.error = str(exc)

    async def chat(self, messages: list[dict[str, str]], temperature: float, max_tokens: int) -> tuple[str, dict]:
        if not self.pipeline: raise RuntimeError(self.error or "Qwen is not ready")
        formatted = [{"role": item["role"], "content": [{"type": "text", "text": item["content"]}]} for item in messages]
        async with self.lock:
            output = await asyncio.to_thread(
                self.pipeline, text=formatted,
                enable_thinking=False,
                generate_kwargs={"max_new_tokens": max_tokens, "do_sample": True, "temperature": temperature},
            )
        generated = output[0]["generated_text"]
        answer = generated[-1]["content"] if isinstance(generated, list) else generated
        if isinstance(answer, list):
            answer = "".join(part.get("text", "") for part in answer if part.get("type") == "text")
        content = str(answer).strip()
        # Thinking is disabled at the chat-template boundary. Keep a defensive
        # boundary here so hidden reasoning can never be forwarded to Discord/TTS.
        if "</think>" in content:
            content = content.rsplit("</think>", 1)[-1].strip()
        if content.lower().startswith("thinking process:"):
            for marker in ("Final Answer:", "**Final Answer:**", "Response:"):
                if marker in content:
                    content = content.rsplit(marker, 1)[-1].strip()
                    break
            else:
                raise RuntimeError("Qwen returned reasoning without a final answer")
        if not content:
            raise RuntimeError("Qwen returned an empty final answer")
        try:
            tokenizer = self.pipeline.processor.tokenizer
            prompt_tokens = len(tokenizer.apply_chat_template(formatted, tokenize=True))
            completion_tokens = len(tokenizer.encode(content, add_special_tokens=False))
        except Exception:
            prompt_tokens = completion_tokens = 0
        return content, {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens,
                         "total_tokens": prompt_tokens + completion_tokens}

    async def chat_stream(self, messages, temperature, max_tokens, on_chunk):
        if not self.pipeline: raise RuntimeError(self.error or "Qwen is not ready")
        from transformers import TextIteratorStreamer
        formatted = [{"role": item["role"], "content": [{"type": "text", "text": item["content"]}]} for item in messages]
        processor = self.pipeline.processor
        tokenizer = processor.tokenizer
        inputs = processor.apply_chat_template(
            formatted, tokenize=True, add_generation_prompt=True, return_dict=True,
            return_tensors="pt", enable_thinking=False,
        ).to(self.pipeline.model.device)
        streamer = TextIteratorStreamer(
            tokenizer, skip_prompt=True, skip_special_tokens=True, timeout=0.25,
        )
        kwargs = {
            **inputs, "streamer": streamer, "max_new_tokens": max_tokens,
            "do_sample": temperature > 0, "temperature": max(temperature, 1e-5),
        }
        chunks = []
        async with self.lock:
            generation = asyncio.create_task(asyncio.to_thread(self.pipeline.model.generate, **kwargs))
            iterator = iter(streamer)
            while True:
                try:
                    has_chunk, chunk = await asyncio.to_thread(next_stream_chunk, iterator)
                except Empty:
                    if generation.done():
                        await generation
                        break
                    continue
                if not has_chunk:
                    break
                if chunk:
                    chunks.append(chunk)
                    await on_chunk(chunk)
            await generation
        content = "".join(chunks).strip()
        if not content: raise RuntimeError("Qwen returned an empty final answer")
        try:
            prompt_tokens = int(inputs["input_ids"].shape[-1])
            completion_tokens = len(tokenizer.encode(content, add_special_tokens=False))
        except Exception:
            prompt_tokens = completion_tokens = 0
        return content, {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens,
                         "total_tokens": prompt_tokens + completion_tokens}


def create_provider(name: str, model: str, max_new_tokens: int, temperature: float) -> AgentProvider:
    if name == "echo": return EchoProvider()
    if name == "qwen": return QwenProvider(model, max_new_tokens, temperature)
    raise ValueError(f"Unsupported AGENT_PROVIDER: {name}")
