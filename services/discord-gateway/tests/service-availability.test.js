import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { GuildPlayer } from '../src/guild-player.js';
import { AvailabilityMonitor, ServiceAvailability } from '../src/service-availability.js';
import { STTClient } from '../src/stt-client.js';
import { VoiceReceiver } from '../src/voice-receiver.js';

test('availability defaults unavailable and background polling recovers services', async () => {
  const state = new ServiceAvailability();
  assert.deepEqual(state.snapshot(), { sttAvailable: false, ttsAvailable: false });
  const monitor = new AvailabilityMonitor(state, { stt: 'http://stt', tts: 'http://tts' }, 3000,
    async url => url.includes('stt')
      ? { ok: true, json: async () => ({ status: 'healthy' }) }
      : { ok: false });
  await monitor.poll();
  assert.deepEqual(state.snapshot(), { sttAvailable: true, ttsAvailable: false });
});

test('voice listener checks cached STT state before capturing audio', () => {
  const state = new ServiceAvailability();
  const speaking = new EventEmitter();
  const receiver = new VoiceReceiver({
    client: { user: { id: 'bot' } },
    player: { connection: { receiver: { speaking } } },
    stt: {}, interactions: {}, availability: state, maxSeconds: 30, silenceMs: 1000,
  });
  let captures = 0;
  receiver.capture = () => { captures += 1; };
  speaking.emit('start', 'user');
  assert.equal(captures, 0);
  state.setAvailable('stt', true);
  speaking.emit('start', 'user');
  assert.equal(captures, 1);
  receiver.close();
});

test('TTS queue rejects new jobs while unavailable and clears pending jobs', () => {
  const state = new ServiceAvailability();
  const player = new GuildPlayer({ name: 'test' }, { synthesize: async () => Buffer.alloc(0) }, state);
  assert.equal(player.enqueue({ text: 'drop' }), false);
  assert.equal(player.queue.length, 0);
  state.setAvailable('tts', true);
  assert.equal(player.enqueue({ text: 'keep' }), true);
  assert.equal(player.queue.length, 1);
  state.on('tts', available => { if (!available) player.cancelPending(); });
  state.setAvailable('tts', false);
  assert.equal(player.queue.length, 0);
});

test('an STT connection failure marks cached availability unavailable without retry', async () => {
  const state = new ServiceAvailability();
  state.setAvailable('stt', true);
  let requests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { requests += 1; throw new TypeError('fetch failed'); };
  try {
    await assert.rejects(() => new STTClient('http://stt', state).transcribe(Buffer.from('wav')));
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(requests, 1);
  assert.equal(state.isAvailable('stt'), false);
});
