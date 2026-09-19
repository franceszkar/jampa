"use client";
import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { managerApi } from "@/lib/api";

type Message = { role: "user" | "assistant"; content: string };
type Metrics = {
  provider?: string;
  model?: string;
  ttftMs?: number | null;
  generationMs?: number | null;
  usage?: Record<string, number>;
};
type StreamEvent = Metrics & {
  type: "chunk" | "done" | "error";
  content?: string;
  error?: string;
};

export function ChatPanel() {
  const [messages, setMessages] = useState<Message[]>([]),
    [input, setInput] = useState("");
  const [ready, setReady] = useState(false),
    [generating, setGenerating] = useState(false);
  const [error, setError] = useState(""),
    [metrics, setMetrics] = useState<Metrics>({});
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const end = useRef<HTMLDivElement>(null),
    pending = useRef(false);

  useEffect(() => {
    let live = true;
    async function poll() {
      if (pending.current) return;
      pending.current = true;
      try {
        const status = await managerApi.status("agent-service");
        if (live)
          setReady(
            status.state === "healthy" && Boolean(status.health?.modelLoaded),
          );
      } catch {
        if (live) setReady(false);
      } finally {
        pending.current = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(
    () => end.current?.scrollIntoView({ behavior: "smooth" }),
    [messages],
  );

  function clear() {
    setSessionId(crypto.randomUUID());
    setMessages([]);
    setInput("");
    setError("");
    setMetrics({});
  }
  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = input.trim();
    if (!text || !ready || generating) return;
    const history: Message[] = [...messages, { role: "user", content: text }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setGenerating(true);
    setError("");
    setMetrics({});
    const sentAt = performance.now();
    let firstAt: number | null = null;
    try {
      const response = await fetch("/api/llm/v1/chat/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: history.slice(-31),
          metadata: { consumer: "panel", displayName: `web:${sessionId}` },
        }),
      });
      if (!response.ok || !response.body)
        throw new Error(
          (await response.text()).slice(0, 500) || `HTTP ${response.status}`,
        );
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const data = frame
            .split("\n")
            .find((line) => line.startsWith("data: "))
            ?.slice(6);
          if (!data) continue;
          const item = JSON.parse(data) as StreamEvent;
          if (item.type === "chunk" && item.content) {
            if (firstAt == null) firstAt = performance.now();
            setMessages((current) =>
              current.map((message, index) =>
                index === current.length - 1
                  ? { ...message, content: message.content + item.content }
                  : message,
              ),
            );
          }
          if (item.type === "done")
            setMetrics({
              ...item,
              ttftMs:
                firstAt == null
                  ? item.ttftMs
                  : Math.round((firstAt - sentAt) * 100) / 100,
            });
          if (item.type === "error")
            throw new Error(item.error || "Generation failed");
        }
        if (done) break;
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "LLM request failed");
      setMessages((current) =>
        current.filter(
          (message, index) => index !== current.length - 1 || message.content,
        ),
      );
    } finally {
      setGenerating(false);
    }
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }
  const outputTokens = metrics.usage?.completion_tokens,
    tokensPerSecond =
      outputTokens && metrics.generationMs
        ? outputTokens / (metrics.generationMs / 1000)
        : null;
  return (
    <main className="chatPage">
      <div className="chatHeading">
        <div>
          <p className="eyebrow">GENERIC INFERENCE</p>
          <h1>LLM Chat</h1>
          <p className="lede">Raw model conversation · isolated web session</p>
        </div>
        <div className={`chatAvailability ${ready ? "ready" : ""}`}>
          <i /> {ready ? "LLM READY" : "LLM STOPPED"}
        </div>
      </div>
      <section className="chatShell">
        <div className="chatToolbar">
          <span>Session {sessionId.slice(0, 8)}</span>
          <button onClick={clear} disabled={generating}>
            New conversation
          </button>
        </div>
        <div className="chatHistory">
          {messages.length === 0 && (
            <div className="chatEmpty">
              <strong>Start a raw LLM conversation</strong>
              <span>No JAMPA persona and no Discord context are applied.</span>
            </div>
          )}
          {messages.map((message, index) => (
            <article className={`chatMessage ${message.role}`} key={index}>
              <b>{message.role === "user" ? "YOU" : "ASSISTANT"}</b>
              <div>
                {message.content ||
                  (generating && index === messages.length - 1 ? (
                    <span className="typing">Generating…</span>
                  ) : (
                    ""
                  ))}
              </div>
            </article>
          ))}
          <div ref={end} />
        </div>
        <form className="chatComposer" onSubmit={submit}>
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={keyDown}
            disabled={!ready || generating}
            placeholder={
              ready ? "Message the raw LLM…" : "LLM Service is stopped."
            }
          />
          <button
            className="primary"
            disabled={!ready || generating || !input.trim()}
          >
            {generating ? "…" : "→"}
          </button>
        </form>
      </section>
      {error && <p className="error">{error}</p>}
      <section className="chatMetrics">
        <div>
          <span>Provider</span>
          <strong>{metrics.provider || "—"}</strong>
        </div>
        <div>
          <span>Model</span>
          <strong>{metrics.model || "—"}</strong>
        </div>
        <div>
          <span>TTFT</span>
          <strong>
            {metrics.ttftMs != null ? `${metrics.ttftMs} ms` : "—"}
          </strong>
        </div>
        <div>
          <span>Generation</span>
          <strong>
            {metrics.generationMs != null ? `${metrics.generationMs} ms` : "—"}
          </strong>
        </div>
        <div>
          <span>Input / Output</span>
          <strong>
            {metrics.usage
              ? `${metrics.usage.prompt_tokens ?? 0} / ${outputTokens ?? 0}`
              : "—"}
          </strong>
        </div>
        <div>
          <span>Tokens/sec</span>
          <strong>{tokensPerSecond ? tokensPerSecond.toFixed(1) : "—"}</strong>
        </div>
      </section>
    </main>
  );
}
