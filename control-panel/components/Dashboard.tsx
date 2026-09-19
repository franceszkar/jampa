"use client";
import { ServiceCard } from "./ServiceCard";
import { TtsStudio } from "./TtsStudio";
import { RuntimeControls } from "./RuntimeControls";
const services = [
  "discord-gateway",
  "agent-service",
  "tts-service",
  "stt-service",
];
export function Dashboard() {
  return (
    <main>
      <p className="eyebrow">LOCAL CONTROL PLANE</p>
      <h1>JAMPA</h1>
      <RuntimeControls />
      <h2 className="sectionTitle">Services</h2>
      <div className="grid">
        {services.map((name) => (
          <ServiceCard key={name} name={name} />
        ))}
      </div>
      <TtsStudio />
    </main>
  );
}
