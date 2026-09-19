export class VoicePersonaCache {
  constructor(tts, fallbackPersona, pollMs = 5000) {
    this.tts = tts;
    this.fallbackPersona = fallbackPersona;
    this.pollMs = pollMs;
    this.current = fallbackPersona;
    this.timer = null;
  }

  persona() { return this.current || this.fallbackPersona; }

  async refresh() {
    try {
      const catalog = await this.tts.voiceCatalog();
      const selected = catalog.voices.find(voice => voice.name === catalog.selectedVoice);
      this.current = selected?.persona?.trim() || this.fallbackPersona;
    } catch {
      // Keep the last known persona while TTS is stopped or restarting.
    }
    return this.persona();
  }

  start() {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.pollMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
