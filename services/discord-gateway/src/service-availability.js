import { EventEmitter } from 'node:events';

const label = name => name.toUpperCase();

export class ServiceAvailability extends EventEmitter {
  constructor() {
    super();
    this.values = { stt: false, tts: false };
  }

  isAvailable(name) { return this.values[name] === true; }

  setAvailable(name, available) {
    const next = Boolean(available);
    if (this.values[name] === next) return;
    const previous = this.values[name] ? 'healthy' : 'unavailable';
    this.values[name] = next;
    console.log(`[SERVICE] ${label(name)} availability: ${previous} -> ${next ? 'healthy' : 'unavailable'}`);
    this.emit(name, next);
  }

  markUnavailable(name) { this.setAvailable(name, false); }
  snapshot() { return { sttAvailable: this.values.stt, ttsAvailable: this.values.tts }; }
}

export class AvailabilityMonitor {
  constructor(state, targets, intervalMs = 3_000, fetcher = fetch) {
    this.state = state;
    this.targets = targets;
    this.intervalMs = intervalMs;
    this.fetcher = fetcher;
    this.running = new Set();
  }

  start() {
    if (this.timer) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), this.intervalMs);
    this.timer.unref();
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  async poll() {
    await Promise.all(Object.entries(this.targets).map(async ([name, baseUrl]) => {
      if (this.running.has(name)) return;
      this.running.add(name);
      try {
        const response = await this.fetcher(`${baseUrl}/health`, { signal: AbortSignal.timeout(2_000) });
        const health = response.ok ? await response.json() : null;
        this.state.setAvailable(name, Boolean(health && ['healthy', 'ready'].includes(health.status)));
      } catch {
        this.state.setAvailable(name, false);
      } finally {
        this.running.delete(name);
      }
    }));
  }
}
