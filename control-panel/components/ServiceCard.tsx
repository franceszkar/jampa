"use client";
import { useEffect, useRef, useState } from "react";
import { managerApi } from "@/lib/api";
import type { ModelCatalog, ServiceStatus } from "@/lib/types";

const labels: Record<string, string> = {
  "discord-gateway": "Discord Bot",
  "agent-service": "LLM Service",
  "tts-service": "TTS Service",
  "stt-service": "STT Service",
};
export function ServiceCard({ name }: { name: string }) {
  const [status, setStatus] = useState<ServiceStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [logs, setLogs] = useState<string[] | null>(null);
  const [models, setModels] = useState<ModelCatalog | null>(null);
  const active = useRef(false);
  async function refresh() {
    try {
      const value = await managerApi.status(name);
      if (active.current) {
        setStatus(value);
        setError("");
      }
    } catch (reason) {
      if (active.current)
        setError(
          reason instanceof Error
            ? reason.message
            : "Service Manager unavailable",
        );
    }
  }
  useEffect(() => {
    active.current = true;
    const initial = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      active.current = false;
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (name === "tts-service")
      managerApi
        .models()
        .then(setModels)
        .catch(() => { });
  }, [name, status?.state]);
  async function action(operation: string) {
    setBusy(operation);
    setError("");
    try {
      setStatus(await managerApi.action(name, operation));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Action failed");
    } finally {
      setBusy("");
      void refresh();
    }
  }
  const health = status?.health || {};
  const running = Boolean(status?.processRunning);
  return (
    <article className="card">
      <div className="cardTitle">
        <h2>{labels[name]}</h2>
        <span className={`badge ${status?.state || "checking"}`}>
          {busy || status?.state || "checking"}
        </span>
      </div>
      {name === "tts-service" && models && (
        <label className="field">
          Model
          <select
            value={models.selectedModel}
            disabled={status?.state !== "stopped" || running || Boolean(busy)}
            onChange={async (event) => {
              await managerApi.selectModel(event.target.value);
              setModels(await managerApi.models());
            }}
          >
            {models.models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <dl>
        <dt>PID</dt>
        <dd>{status?.pid ?? "—"}</dd>
        <dt>Uptime</dt>
        <dd>{String(health.uptimeSeconds ?? "—")}</dd>
        <dt>Provider</dt>
        <dd>{String(health.provider ?? "—")}</dd>
        <dt>Model</dt>
        <dd>
          {String(
            health.model ??
            status?.["activeModel" as keyof ServiceStatus] ??
            "—",
          )}
        </dd>
      </dl>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {running ? (
          <>
            <button disabled={Boolean(busy)} onClick={() => action("restart")}>
              Restart
            </button>
            <button disabled={Boolean(busy)} onClick={() => action("stop")}>
              Stop
            </button>
          </>
        ) : (
          <button disabled={Boolean(busy)} onClick={() => action("start")}>
            Start
          </button>
        )}
        <button
          onClick={async () => setLogs((await managerApi.logs(name)).lines)}
        >
          Logs
        </button>
      </div>
      {logs && (
        <div className="modal" onClick={() => setLogs(null)}>
          <section onClick={(event) => event.stopPropagation()}>
            <button className="close" onClick={() => setLogs(null)}>
              ×
            </button>
            <h2>{labels[name]} Logs</h2>
            <pre>{logs.join("\n") || "No captured logs."}</pre>
          </section>
        </div>
      )}
    </article>
  );
}
