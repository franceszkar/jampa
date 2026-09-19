export class STTClient {
  constructor(baseUrl, availability) { this.baseUrl = baseUrl; this.availability = availability; }

  async transcribe(wav) {
    const form = new FormData();
    form.append('file', new Blob([wav], { type: 'audio/wav' }), 'utterance.wav');
    form.append('language', 'th');
    try {
      const response = await fetch(`${this.baseUrl}/v1/transcriptions`, {
        method: 'POST', body: form, signal: AbortSignal.timeout(180_000),
      });
      if (!response.ok) {
        if ([502, 503, 504].includes(response.status)) this.availability.markUnavailable('stt');
        throw new Error(`STT service returned ${response.status}: ${(await response.text()).slice(0, 500)}`);
      }
      const result = await response.json();
      return String(result.text || '').trim();
    } catch (error) {
      if (error instanceof TypeError || error?.name === 'TimeoutError') this.availability.markUnavailable('stt');
      throw error;
    }
  }
}
