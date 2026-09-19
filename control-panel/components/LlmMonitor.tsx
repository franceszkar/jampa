"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import { llmApi } from "@/lib/api";
import type { LlmRuntime, RuntimeRequest } from "@/lib/types";

function age(iso: string | null, now: number) {
  return iso
    ? `${(Math.max(0, now - Date.parse(iso)) / 1000).toFixed(1)}s`
    : "—";
}
function elapsed(request: RuntimeRequest, now: number) {
  if (request.generationMs != null)
    return `${(request.generationMs / 1000).toFixed(2)}s`;
  return request.startedAt
    ? `${((now - Date.parse(request.startedAt)) / 1000).toFixed(1)}s`
    : "queued";
}
function RequestDetail({
  request,
  now,
}: {
  request: RuntimeRequest;
  now: number;
}) {
  return (
    <details>
      <summary>
        <strong>{request.displayName || request.consumer}</strong>
        <span>
          {request.status} · {elapsed(request, now)}
        </span>
      </summary>
      <div className="requestMeta">
        ID {request.requestId}
        <br />
        Consumer {request.consumer}
        <br />
        Guild {request.guildId || "—"} · Channel {request.channelId || "—"}
      </div>
      {request.messages.map((message, index) => (
        <div className="message" key={index}>
          <b>{message.role}</b>
          <pre>{message.content}</pre>
        </div>
      ))}
      {request.output && (
        <div className="message output">
          <b>output</b>
          <pre>{request.output}</pre>
        </div>
      )}
      {request.error && <p className="error">{request.error}</p>}
    </details>
  );
}
export function LlmMonitor() {
  const [runtime, setRuntime] = useState<LlmRuntime | null>(null);
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("ช่วยนับ 1 ถึง 20 ช้า ๆ");
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(0);
  const [lastPrompt, setLastPrompt] = useState("");
  const [lastAnswer, setLastAnswer] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    let live = true;
    async function poll() {
      if (pending.current) return;
      pending.current = true;
      try {
        const value = await llmApi.runtime();
        if (live) {
          setRuntime(value);
          setError("");
        }
      } catch (reason) {
        if (live) {
          setRuntime(null);
          setError(
            reason instanceof Error ? reason.message : "LLM unavailable",
          );
        }
      } finally {
        pending.current = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 750);
    const clock = setInterval(() => setNow(Date.now()), 100);
    return () => {
      live = false;
      clearInterval(timer);
      clearInterval(clock);
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const message = prompt.trim();
    if (!message) return;
    setSending(true);
    setError("");
    setLastPrompt(message);
    setLastAnswer("");
    try {
      const result = await llmApi.chat(message);
      setLastAnswer(result.content);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "LLM request failed");
    } finally {
      setSending(false);
    }
  }
  return (
    <main>
      <p className="eyebrow">OBSERVABILITY</p>
      <h1>LLM Runtime Monitor</h1>
      {error && <p className="error">{error}</p>}
      <section className="runtimeHeader">
        <div>
          <span>Provider</span>
          <strong>{runtime?.provider || "checking"}</strong>
        </div>
        <div>
          <span>Model</span>
          <strong>{runtime?.model || "checking"}</strong>
        </div>
        <div>
          <span>Model State</span>
          <strong>{runtime?.modelState || "unknown"}</strong>
        </div>
        <div>
          <span>Inference</span>
          <strong>{runtime?.inferenceState || "unknown"}</strong>
        </div>
        <div>
          <span>Requests</span>
          <strong>{runtime?.requestCount ?? "—"}</strong>
        </div>
        <div>
          <span>Queue</span>
          <strong>{runtime?.queueLength ?? "—"}</strong>
        </div>
      </section>
      <form className="testBox" onSubmit={submit}>
        <label>
          One-off Qwen prompt
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Type a standalone prompt…"
          />
        </label>
        <button
          disabled={sending || !runtime || runtime.modelState !== "READY"}
        >
          {sending ? "Qwen is answering…" : "Send prompt"}
        </button>
      </form>
      {(lastPrompt || lastAnswer) && (
        <section className="testResponse">
          <h2>Latest test response</h2>
          <div className="message">
            <b>You</b>
            <pre>{lastPrompt}</pre>
          </div>
          <div className="message output">
            <b>Qwen</b>
            <pre>{lastAnswer || (sending ? "Generating…" : "No response")}</pre>
          </div>
        </section>
      )}
      <section>
        <h2>Current Request</h2>
        {runtime?.currentRequest ? (
          <RequestDetail request={runtime.currentRequest} now={now} />
        ) : (
          <p className="empty">IDLE</p>
        )}
      </section>
      <section>
        <h2>Queue ({runtime?.queuedRequests.length || 0})</h2>
        {runtime?.queuedRequests.map((request, index) => (
          <div className="queueRow" key={request.requestId}>
            <b>{index + 1}</b>
            <span>{request.displayName || request.consumer}</span>
            <span>{age(request.createdAt, now)}</span>
          </div>
        ))}
      </section>
      <section>
        <h2>Recent</h2>
        <div className="recent">
          {runtime?.recentRequests.map((request) => (
            <RequestDetail
              request={request}
              now={now}
              key={request.requestId}
            />
          ))}
        </div>
      </section>
    </main>
  );
}
