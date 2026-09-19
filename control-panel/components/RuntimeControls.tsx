"use client";
import { useEffect, useRef, useState } from "react";
import { managerApi } from "@/lib/api";
import type { SystemStatus } from "@/lib/types";

const labels: Record<string, string> = {
  full: "Full",
  "tts-only": "TTS Only",
  sleep: "Sleep",
  shutdown: "Shutdown All",
};
const duration = (value: number) =>
  [Math.floor(value / 3600), Math.floor((value % 3600) / 60), value % 60]
    .map((item) => String(item).padStart(2, "0"))
    .join(":");

export function RuntimeControls() {
  const [profiles, setProfiles] = useState<string[]>([
    "full",
    "tts-only",
    "sleep",
    "shutdown",
  ]);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const polling = useRef(false);
  useEffect(() => {
    let live = true;
    const loadProfiles = async () => {
      try {
        const value = await managerApi.profiles();
        if (live) setProfiles(Object.keys(value.profiles));
      } catch { }
    };
    const poll = async () => {
      if (polling.current) return;
      polling.current = true;
      try {
        const value = await managerApi.system();
        if (live) {
          setSystem(value);
          setError("");
        }
      } catch {
        if (live) setError("Service Manager unavailable");
      } finally {
        polling.current = false;
      }
    };
    const first = setTimeout(() => {
      void loadProfiles();
      void poll();
    }, 0);
    const timer = setInterval(() => void poll(), 10_000);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  async function apply(profile: string) {
    if (profile === "shutdown" && !window.confirm("Stop all JAMPA services?"))
      return;
    setBusy(profile);
    setError("");
    try {
      await managerApi.applyProfile(profile);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Profile failed");
    } finally {
      setBusy("");
    }
  }
  const metrics = system?.system;
  const gpu = metrics?.gpu;
  return (
    <>
      <section className="toolbar">
        <div>
          <h2>Runtime profile</h2>
          <p>
            Control uptime{" "}
            {system ? duration(system.uptimeSeconds) : "checking…"}
          </p>
        </div>
        <div className="profileActions">
          {profiles.map((profile) => (
            <button
              className={profile === "shutdown" ? "danger" : ""}
              disabled={Boolean(busy)}
              key={profile}
              onClick={() => void apply(profile)}
            >
              {busy === profile ? "Applying…" : labels[profile] || profile}
            </button>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
      </section>
      <section>
        <h2>System</h2>
        <div className="systemGrid">
          <div>
            <span>CPU</span>
            <strong>{metrics?.cpuPercent ?? "—"}%</strong>
          </div>
          <div>
            <span>Memory</span>
            <strong>
              {metrics?.memoryUsedBytes
                ? `${Math.round(metrics.memoryUsedBytes / 1073741824)} / ${Math.round((metrics.memoryTotalBytes || 0) / 1073741824)} GB`
                : "—"}
            </strong>
          </div>
          <div>
            <span>GPU</span>
            <strong>{gpu?.name || "Unavailable"}</strong>
          </div>
          <div>
            <span>VRAM</span>
            <strong>
              {gpu ? `${gpu.memoryUsedMb} / ${gpu.memoryTotalMb} MB` : "—"}
            </strong>
          </div>
          <div>
            <span>GPU load</span>
            <strong>{gpu ? `${gpu.loadPercent}%` : "—"}</strong>
          </div>
          <div>
            <span>Temperature</span>
            <strong>{gpu ? `${gpu.temperatureC}°C` : "—"}</strong>
          </div>
        </div>
      </section>
    </>
  );
}
