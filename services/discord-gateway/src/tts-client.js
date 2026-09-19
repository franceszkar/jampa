export class TTSClient {
  constructor(baseUrl, availability) { this.baseUrl = baseUrl; this.availability = availability; }

  async request(path, options = {}, timeoutMs = 120_000) {
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        if ([502, 503, 504].includes(response.status)) this.availability.markUnavailable('tts');
        const detail = await response.text();
        throw new Error(`TTS server ${response.status}: ${detail.slice(0, 500)}`);
      }
      return response;
    } catch (error) {
      if (error instanceof TypeError || error?.name === 'TimeoutError') this.availability.markUnavailable('tts');
      throw error;
    }
  }

  async synthesize(text) {
    const response = await this.request('/v1/speech', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    return Buffer.from(await response.arrayBuffer());
  }

  async voices() {
    return (await this.voiceCatalog()).voices;
  }

  async voiceCatalog() {
    const response = await this.request('/voices', {}, 10_000);
    return response.json();
  }

  async selectVoice(name) {
    const response = await this.request('/voices/selected', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    }, 10_000);
    return response.json();
  }

  async health() {
    const response = await this.request('/health', {}, 10_000);
    return response.json();
  }

}
