import assert from 'node:assert/strict';
import test from 'node:test';
import { VoicePersonaCache } from '../src/voice-persona-cache.js';

test('uses the selected voice persona and keeps fallback for blank persona', async () => {
  let catalog = {
    selectedVoice: 'custom',
    voices: [{ name: 'default', persona: 'default persona' }, { name: 'custom', persona: 'custom persona' }],
  };
  const cache = new VoicePersonaCache({ voiceCatalog: async () => catalog }, 'fallback');

  assert.equal(await cache.refresh(), 'custom persona');
  catalog = { selectedVoice: 'default', voices: [{ name: 'default', persona: '' }] };
  assert.equal(await cache.refresh(), 'fallback');
});

test('keeps the last known persona when TTS is unavailable', async () => {
  let unavailable = false;
  const cache = new VoicePersonaCache({
    voiceCatalog: async () => {
      if (unavailable) throw new Error('offline');
      return { selectedVoice: 'custom', voices: [{ name: 'custom', persona: 'cached persona' }] };
    },
  }, 'fallback');

  await cache.refresh();
  unavailable = true;
  assert.equal(await cache.refresh(), 'cached persona');
});
