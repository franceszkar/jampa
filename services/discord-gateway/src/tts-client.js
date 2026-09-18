import { Blob } from 'node:buffer';

export class TTSClient {
  constructor(baseUrl) { this.baseUrl = baseUrl; }

  async request(path, options = {}, timeoutMs = 120_000) {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...options,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`TTS server ${response.status}: ${detail.slice(0, 500)}`);
    }
    return response;
  }

  async synthesize(text, voice) {
    const response = await this.request('/v1/speech', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, voice }),
    });
    return Buffer.from(await response.arrayBuffer());
  }

  async voices() {
    const response = await this.request('/voices', {}, 10_000);
    return (await response.json()).voices;
  }

  async health() {
    const response = await this.request('/health', {}, 10_000);
    return response.json();
  }

  async addVoice(name, attachment, refText = '') {
    const response = await fetch(attachment.url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`ดาวน์โหลดไฟล์แนบไม่สำเร็จ (${response.status})`);
    const form = new FormData();
    form.append('name', name);
    form.append('ref_text', refText);
    form.append('file', new Blob([await response.arrayBuffer()], { type: attachment.contentType || 'audio/wav' }), attachment.name);
    const saved = await this.request('/voices', { method: 'POST', body: form });
    return saved.json();
  }
}
