"use client";
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";

type Voice = { name: string; persona?: string; protected?: boolean };
type Preset = "neutral" | "soft" | "energetic" | "deep";
const api = "/api/manager/api/tts";
const presets: Record<Preset, [number, number, number]> = {
  neutral: [100, 100, 0],
  soft: [82, 94, -3],
  energetic: [125, 108, 5],
  deep: [108, 90, -7],
};

function bufferToWav(buffer: AudioBuffer) {
  const channels = buffer.numberOfChannels,
    align = channels * 2,
    output = new ArrayBuffer(44 + buffer.length * align),
    view = new DataView(output);
  const write = (offset: number, value: string) =>
    [...value].forEach((character, index) =>
      view.setUint8(offset + index, character.charCodeAt(0)),
    );
  write(0, "RIFF");
  view.setUint32(4, 36 + buffer.length * align, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * align, true);
  view.setUint16(32, align, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, buffer.length * align, true);
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame += 1)
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(
        -1,
        Math.min(1, buffer.getChannelData(channel)[frame]),
      );
      view.setInt16(
        offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true,
      );
      offset += 2;
    }
  return new Blob([output], { type: "audio/wav" });
}
function drawWave(canvas: HTMLCanvasElement, buffer: AudioBuffer) {
  const ratio = window.devicePixelRatio || 1,
    width = canvas.clientWidth,
    height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  if (!context) return;
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);
  const gradient = context.createLinearGradient(0, 0, width, 0);
  gradient.addColorStop(0, "#8250d2");
  gradient.addColorStop(1, "#d08aff");
  context.strokeStyle = gradient;
  context.lineWidth = 1.5;
  context.beginPath();
  const samples = buffer.getChannelData(0),
    stride = Math.max(1, Math.floor(samples.length / width));
  for (let x = 0; x < width; x += 1) {
    let min = 1,
      max = -1;
    for (
      let index = x * stride;
      index < Math.min(samples.length, (x + 1) * stride);
      index += 1
    ) {
      min = Math.min(min, samples[index]);
      max = Math.max(max, samples[index]);
    }
    context.moveTo(x, ((1 + min) * height) / 2);
    context.lineTo(x, ((1 + max) * height) / 2);
  }
  context.stroke();
}

export function TtsStudio() {
  const [text, setText] = useState(""),
    [voices, setVoices] = useState<Voice[]>([]),
    [search, setSearch] = useState(""),
    [voice, setVoice] = useState("default");
  const [audioUrl, setAudioUrl] = useState(""),
    [duration, setDuration] = useState(0),
    [hasGenerated, setHasGenerated] = useState(false),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const [generationSpeed, setGenerationSpeed] = useState(0.95),
    [cfg, setCfg] = useState(2),
    [nfe, setNfe] = useState(32),
    [crossfade, setCrossfade] = useState(0.1);
  const [gain, setGain] = useState(100),
    [editSpeed, setEditSpeed] = useState(100),
    [tone, setTone] = useState(0),
    [preset, setPreset] = useState<Preset>("neutral");
  const [source, setSource] = useState<Blob | null>(null),
    [sourceUrl, setSourceUrl] = useState(""),
    [sourceLabel, setSourceLabel] = useState("Source not selected"),
    [newName, setNewName] = useState("jampa-enhanced-r1"),
    [transcript, setTranscript] = useState(""),
    [iteration, setIteration] = useState(1);
  const [editingVoice, setEditingVoice] = useState<Voice | null>(null),
    [personaDraft, setPersonaDraft] = useState(""),
    [personaFile, setPersonaFile] = useState(""),
    [personaStatus, setPersonaStatus] = useState("");
  const originalBuffer = useRef<AudioBuffer | null>(null),
    originalBlob = useRef<Blob | null>(null),
    currentBlob = useRef<Blob | null>(null),
    generatedTranscript = useRef(""),
    canvas = useRef<HTMLCanvasElement>(null),
    audioUrlRef = useRef(""),
    sourceUrlRef = useRef("");

  async function loadVoices() {
    try {
      const response = await fetch(`${api}/voices`, { cache: "no-store" });
      if (!response.ok) throw new Error(await response.text());
      const body = await response.json();
      const items: Voice[] = body.voices || [];
      setVoices(items);
      setVoice(body.selectedVoice || items[0]?.name || "default");
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "TTS unavailable");
    }
  }
  async function selectVoice(name: string) {
    setVoice(name);
    try {
      const response = await fetch(`${api}/voices/selected`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) throw new Error(await response.text());
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Voice selection failed",
      );
      await loadVoices();
    }
  }
  useEffect(() => {
    const initial = setTimeout(() => void loadVoices(), 0),
      refresh = setInterval(() => void loadVoices(), 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(refresh);
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    };
  }, []);
  function setAudioAsset(buffer: AudioBuffer, blob: Blob) {
    currentBlob.current = blob;
    setHasGenerated(true);
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const url = URL.createObjectURL(blob);
    audioUrlRef.current = url;
    setAudioUrl(url);
    setDuration(buffer.duration);
    requestAnimationFrame(() => {
      if (canvas.current) drawWave(canvas.current, buffer);
    });
  }
  function selectPreset(name: Preset) {
    const values = presets[name];
    setPreset(name);
    setGain(values[0]);
    setEditSpeed(values[1]);
    setTone(values[2]);
  }
  async function generate(event: FormEvent) {
    event.preventDefault();
    setBusy("Generating…");
    setError("");
    try {
      const response = await fetch(`${api}/speech`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: text.trim(),
          voice,
          speed: generationSpeed,
          cfgStrength: cfg,
          nfeStep: nfe,
          crossFadeDuration: crossfade,
        }),
      });
      if (!response.ok) throw new Error((await response.text()).slice(0, 500));
      const blob = await response.blob(),
        context = new AudioContext(),
        buffer = await context.decodeAudioData(await blob.arrayBuffer());
      await context.close();
      originalBuffer.current = buffer;
      originalBlob.current = blob;
      generatedTranscript.current = text.trim();
      selectPreset("neutral");
      setAudioAsset(buffer, blob);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Generation failed");
    } finally {
      setBusy("");
    }
  }
  async function applyExpression() {
    const original = originalBuffer.current;
    if (!original) return;
    setBusy("Rendering expression…");
    try {
      const rate = editSpeed / 100,
        offline = new OfflineAudioContext(
          original.numberOfChannels,
          Math.ceil(original.length / rate),
          original.sampleRate,
        ),
        input = offline.createBufferSource(),
        filter = offline.createBiquadFilter(),
        compressor = offline.createDynamicsCompressor(),
        volume = offline.createGain();
      input.buffer = original;
      input.playbackRate.value = rate;
      filter.type = "highshelf";
      filter.frequency.value = 1800;
      filter.gain.value = tone * 1.5;
      compressor.threshold.value = -8;
      compressor.ratio.value = 3;
      volume.gain.value = gain / 100;
      input
        .connect(filter)
        .connect(compressor)
        .connect(volume)
        .connect(offline.destination);
      input.start();
      const rendered = await offline.startRendering();
      setAudioAsset(rendered, bufferToWav(rendered));
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Audio processing failed",
      );
    } finally {
      setBusy("");
    }
  }
  function resetExpression() {
    selectPreset("neutral");
    if (originalBuffer.current && originalBlob.current)
      setAudioAsset(originalBuffer.current, originalBlob.current);
  }
  function chooseSource(blob: Blob, label: string, exactText = "") {
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    const url = URL.createObjectURL(blob);
    sourceUrlRef.current = url;
    setSource(blob);
    setSourceUrl(url);
    setSourceLabel(label);
    if (exactText) setTranscript(exactText);
  }
  function uploadSource(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) chooseSource(file, `Uploaded: ${file.name}`);
  }
  function useCurrentSource() {
    if (currentBlob.current)
      chooseSource(
        currentBlob.current,
        "Current generated WAV selected",
        generatedTranscript.current,
      );
  }
  async function saveVoice(event: FormEvent) {
    event.preventDefault();
    if (!source) return;
    setBusy("Saving voice…");
    setError("");
    try {
      const form = new FormData();
      form.append("name", newName.trim());
      form.append("ref_text", transcript.trim());
      form.append(
        "file",
        source,
        source instanceof File ? source.name : `jampa-r${iteration}.wav`,
      );
      const response = await fetch(`${api}/voices`, {
        method: "POST",
        body: form,
      });
      if (!response.ok) throw new Error((await response.text()).slice(0, 500));
      const saved = await response.json();
      await selectVoice(saved.name);
      await loadVoices();
      const next = iteration + 1;
      setIteration(next);
      setNewName(`jampa-enhanced-r${next}`);
      setSourceLabel(`Saved “${saved.name}” and selected it for Discord`);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Voice upload failed",
      );
    } finally {
      setBusy("");
    }
  }
  async function removeVoice(item: Voice) {
    if (
      item.protected ||
      !window.confirm(
        `Delete voice profile “${item.name}” including its audio and persona permanently?`,
      )
    )
      return;
    setBusy(`Deleting ${item.name}…`);
    try {
      const response = await fetch(
        `${api}/voices/${encodeURIComponent(item.name)}`,
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error(await response.text());
      if (voice === item.name) setVoice("default");
      await loadVoices();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Delete failed");
    } finally {
      setBusy("");
    }
  }
  async function editPersona(item: Voice) {
    setEditingVoice(item);
    setPersonaDraft("");
    setPersonaFile("");
    setPersonaStatus("Loading persona…");
    setError("");
    try {
      const response = await fetch(
        `${api}/voices/${encodeURIComponent(item.name)}/persona`,
        { cache: "no-store" },
      );
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? "Persona API is not active yet. Restart Service Manager and TTS Service, then try again."
            : await response.text(),
        );
      const body = await response.json();

      setPersonaDraft(body.persona || "");
      setPersonaFile(body.personaFile || `${item.name}.persona.txt`);
      setPersonaStatus(
        body.persona?.trim()
          ? "Loaded from disk"
          : "No instructions yet — fallback persona will be used",
      );
    } catch (reason) {
      setPersonaStatus("");
      setError(
        reason instanceof Error ? reason.message : "Persona loading failed",
      );
    }
  }
  async function savePersona(event: FormEvent) {
    event.preventDefault();
    if (!editingVoice || !personaFile) return;
    setBusy(`Saving ${editingVoice.name} persona…`);
    setPersonaStatus("Saving…");
    setError("");
    try {
      const response = await fetch(
        `${api}/voices/${encodeURIComponent(editingVoice.name)}/persona`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ persona: personaDraft }),
        },
      );
      if (!response.ok) throw new Error(await response.text());
      const saved = await response.json();
      setPersonaFile(saved.personaFile || personaFile);
      setPersonaStatus(`Saved ${new Date().toLocaleTimeString()}`);
      setVoices((current) =>
        current.map((item) =>
          item.name === editingVoice.name
            ? { ...item, persona: personaDraft }
            : item,
        ),
      );
    } catch (reason) {
      setPersonaStatus("Save failed");
      setError(
        reason instanceof Error ? reason.message : "Persona update failed",
      );
    } finally {
      setBusy("");
    }
  }
  const shownVoices = voices.filter((item) =>
    item.name.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <section className="studio">
      <div className="sectionHeading">
        <div>
          <p className="eyebrow">VOICE LAB</p>
          <h2>TTS Studio</h2>
        </div>
        <span className="badge">
          {voices.length ? "TTS READY" : "CHECKING TTS"}
        </span>
      </div>
      <form className="studioGrid" onSubmit={generate}>
        <div>
          <label>
            Enter your text
            <textarea
              maxLength={4000}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="พิมพ์ข้อความที่ต้องการให้ JAMPA พูด…"
            />
            <small>{text.length} / 4000</small>
          </label>
          <details>
            <summary>Generation Settings</summary>
            <div className="settings">
              <label>
                Speed {generationSpeed.toFixed(2)}×
                <input
                  type="range"
                  min=".75"
                  max="1.25"
                  step=".01"
                  value={generationSpeed}
                  onChange={(event) =>
                    setGenerationSpeed(Number(event.target.value))
                  }
                />
              </label>
              <label>
                CFG {cfg.toFixed(1)}
                <input
                  type="range"
                  min="1"
                  max="3.5"
                  step=".1"
                  value={cfg}
                  onChange={(event) => setCfg(Number(event.target.value))}
                />
              </label>
              <label>
                NFE {nfe}
                <input
                  type="range"
                  min="16"
                  max="64"
                  step="8"
                  value={nfe}
                  onChange={(event) => setNfe(Number(event.target.value))}
                />
              </label>
              <label>
                Cross-fade {Math.round(crossfade * 1000)} ms
                <input
                  type="range"
                  min="0"
                  max=".5"
                  step=".025"
                  value={crossfade}
                  onChange={(event) => setCrossfade(Number(event.target.value))}
                />
              </label>
            </div>
          </details>
        </div>
        <aside>
          <label>
            Select a voice
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search voices"
            />
          </label>
          <div className="voiceRows">
            {shownVoices.map((item) => (
              <div
                className={voice === item.name ? "selected" : ""}
                key={item.name}
              >
                <button
                  type="button"
                  onClick={() => void selectVoice(item.name)}
                >
                  <span>{item.name}</span>
                  <small>
                    {item.protected ? "Protected profile" : "Voice profile"}
                  </small>
                </button>
                <button
                  className="editPersona"
                  type="button"
                  aria-label={`Edit ${item.name} persona`}
                  disabled={Boolean(busy)}
                  onClick={() => editPersona(item)}
                >
                  Edit
                </button>
                <button
                  className="trash"
                  type="button"
                  aria-label={`Delete ${item.name}`}
                  disabled={item.protected || Boolean(busy)}
                  onClick={() => void removeVoice(item)}
                >
                  ♲
                </button>
              </div>
            ))}
          </div>
          <button
            className="primary generate"
            disabled={!text.trim() || !voices.length || Boolean(busy)}
          >
            {busy || "Generate Speech"}
          </button>
        </aside>
      </form>
      {audioUrl && (
        <section className="audioEditor">
          <div className="editorHeading">
            <div>
              <p className="eyebrow">EXPRESSION EDITOR</p>
              <h3>Shape the generated voice</h3>
            </div>
            <span>{duration.toFixed(1)}s</span>
          </div>
          <canvas ref={canvas} height="180" />
          <audio controls src={audioUrl} />
          <div className="presetRow">
            {(Object.keys(presets) as Preset[]).map((name) => (
              <button
                type="button"
                className={preset === name ? "active" : ""}
                key={name}
                onClick={() => selectPreset(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="editorControls">
            <label>
              Wave intensity {gain}%
              <input
                type="range"
                min="40"
                max="180"
                value={gain}
                onChange={(event) => setGain(Number(event.target.value))}
              />
            </label>
            <label>
              Speed {(editSpeed / 100).toFixed(2)}×
              <input
                type="range"
                min="75"
                max="125"
                value={editSpeed}
                onChange={(event) => setEditSpeed(Number(event.target.value))}
              />
            </label>
            <label>
              Tone {tone > 0 ? `+${tone}` : tone}
              <input
                type="range"
                min="-10"
                max="10"
                value={tone}
                onChange={(event) => setTone(Number(event.target.value))}
              />
            </label>
          </div>
          <div className="editorActions">
            <button
              disabled={Boolean(busy)}
              onClick={() => void applyExpression()}
            >
              Apply Changes
            </button>
            <button disabled={Boolean(busy)} onClick={resetExpression}>
              Reset
            </button>
            <a href={audioUrl} download="jampa-speech.wav">
              Download WAV
            </a>
          </div>
        </section>
      )}
      <section className="recursive">
        <div className="editorHeading">
          <div>
            <p className="eyebrow">REFERENCE LOOP</p>
            <h3>Enhance / Recursive Voice</h3>
          </div>
          <span>{sourceLabel}</span>
        </div>
        <p className="lede">
          นำเสียงที่ generate หรือไฟล์ที่ปรับแต่งจากโปรแกรมภายนอกกลับมาเป็น
          reference voice ใหม่ โดย transcript ต้องตรงกับเสียงทุกคำ
        </p>
        <div className="sourcePicker">
          <button disabled={!hasGenerated} onClick={useCurrentSource}>
            Use Current Generated WAV
          </button>
          <label className="fileButton">
            Upload Processed Audio
            <input type="file" accept="audio/*,.wav" onChange={uploadSource} />
          </label>
          {sourceUrl && <audio controls src={sourceUrl} />}
        </div>
        <form className="recursiveForm" onSubmit={saveVoice}>
          <label>
            New voice name
            <input
              required
              maxLength={48}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <label>
            Exact transcript
            <textarea
              required
              maxLength={2000}
              value={transcript}
              onChange={(event) => setTranscript(event.target.value)}
            />
          </label>
          <button
            className="primary"
            disabled={
              !source || !newName.trim() || !transcript.trim() || Boolean(busy)
            }
          >
            Save as New Voice
          </button>
        </form>
        <p className="warning">
          เก็บเสียงต้นฉบับไว้เสมอ: การ clone ซ้ำหลายรอบอาจสะสม noise และ
          metallic tone ทำให้เสียงเป็นหุ่นยนต์มากขึ้น
        </p>
      </section>
      {error && <p className="error">{error}</p>}
      {editingVoice && (
        <div
          className="modal personaModal"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit ${editingVoice.name} persona`}
        >
          <section>
            <button
              className="close"
              type="button"
              aria-label="Close"
              onClick={() => setEditingVoice(null)}
            >
              ×
            </button>
            <p className="eyebrow">VOICE PERSONA</p>
            <h3>{editingVoice.name}</h3>
            <p className="lede">
              This system prompt controls how JAMPA thinks and responds whenever
              this voice is selected.
            </p>
            <div className="personaMeta">
              <span>{personaStatus || "Unable to load persona"}</span>
              {personaFile && <code title={personaFile}>{personaFile}</code>}
            </div>
            <form onSubmit={savePersona}>
              <label>
                Persona instructions
                <textarea
                  autoFocus
                  maxLength={20000}
                  disabled={
                    !personaFile || personaStatus === "Loading persona…"
                  }
                  value={personaDraft}
                  onChange={(event) => {
                    setPersonaDraft(event.target.value);
                    setPersonaStatus("Unsaved changes");
                  }}
                  placeholder="Describe this voice's identity, tone, language, and response style…"
                />
              </label>
              <small>{personaDraft.length} / 20000</small>
              {error && <p className="error">{error}</p>}
              <div className="editorActions">
                <button
                  className="primary"
                  disabled={Boolean(busy) || !personaFile}
                >
                  {busy.startsWith("Saving") ? "Saving…" : "Save Persona"}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => setEditingVoice(null)}
                >
                  Close
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}
