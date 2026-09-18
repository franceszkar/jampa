export class STTClient {
  constructor(baseUrl) { this.baseUrl = baseUrl; }

  async transcribe(wav) {
    const form = new FormData();
    form.append('file', new Blob([wav], { type: 'audio/wav' }), 'utterance.wav');
    form.append('language', 'th');
    const response = await fetch(`${this.baseUrl}/v1/transcriptions`, {
      method: 'POST', body: form, signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`STT service returned ${response.status}: ${(await response.text()).slice(0, 500)}`);
    const result = await response.json();
    return String(result.text || '').trim();
  }
}
