import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GuildConfigStore } from '../src/guild-settings.js';
import { MessageRoute, routeMessage } from '../src/channel-router.js';

function withStore(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jampa-guild-config-'));
  try { return callback(new GuildConfigStore(path.join(directory, 'guild-settings.json')), directory); }
  finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

test('guild configurations persist and route independently', () => withStore((store, directory) => {
  store.setSpeakForMe('A', { id: 'room-a', name: 'Room A' });
  store.setSpeakForMe('B', { id: 'room-b', name: 'Room B' });
  assert.equal(routeMessage('room-a', store.get('A')), MessageRoute.SPEAK_FOR_ME);
  assert.equal(routeMessage('room-b', store.get('A')), MessageRoute.TEXT_CHAT);
  assert.equal(routeMessage('room-b', store.get('B')), MessageRoute.SPEAK_FOR_ME);
  const restarted = new GuildConfigStore(path.join(directory, 'guild-settings.json'));
  assert.equal(restarted.get('A').speakForMeChannelId, 'room-a');
  assert.equal(restarted.get('B').speakForMeChannelId, 'room-b');
}));

test('rename updates display name while routing ID stays stable, deletion clears it', () => withStore(store => {
  store.setSpeakForMe('A', { id: 'room-a', name: 'Old Name' });
  store.updateChannelName('A', { id: 'room-a', name: 'New Name' });
  assert.equal(store.get('A').speakForMeChannelName, 'New Name');
  assert.equal(store.get('A').speakForMeChannelId, 'room-a');
  assert.equal(store.clearDeletedChannel('A', 'room-a'), true);
  assert.equal(store.get('A').speakForMeChannelId, null);
}));

test('legacy messageChannelId is migrated without guessing by channel name', () => withStore((_store, directory) => {
  const file = path.join(directory, 'legacy.json');
  fs.writeFileSync(file, JSON.stringify({ A: { messageChannelId: 'legacy-room' } }));
  const migrated = new GuildConfigStore(file).get('A');
  assert.equal(migrated.speakForMeChannelId, 'legacy-room');
  assert.equal(migrated.speakForMeChannelName, null);
}));
