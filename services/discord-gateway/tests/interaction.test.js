import assert from 'node:assert/strict';
import test from 'node:test';
import { InteractionService } from '../src/interaction-service.js';
import { MessageRoute, routeMessage } from '../src/channel-router.js';
import { MessengerService } from '../src/messenger-service.js';
import { WakeWordDetector } from '../src/wake-word.js';

test('wake words are exact enough and Latin is case insensitive', () => {
  const detector = new WakeWordDetector(['จำปา', 'jampa']);
  assert.equal(detector.shouldActivate('วันนี้กินอะไรดี'), false);
  assert.equal(detector.shouldActivate('จำปา วันนี้กินอะไรดี'), true);
  assert.equal(detector.shouldActivate('JAMPA what are you doing?'), true);
  assert.equal(detector.shouldActivate('jampalaya'), false);
});

test('Speak For Me routing has priority and chat routing remains configurable', () => {
  const config = { speakForMeChannelId: 'speak', chatChannelId: 'chat' };
  assert.equal(routeMessage('speak', config), MessageRoute.SPEAK_FOR_ME);
  assert.equal(routeMessage('chat', config), MessageRoute.TEXT_CHAT);
  assert.equal(routeMessage('elsewhere', config), MessageRoute.IGNORE);
});

test('Messenger uses deterministic direct relay when LLM fails or is empty', async () => {
  const interaction = { userName: 'Franceska', content: 'เดี๋ยวกลับมา' };
  const failed = new MessengerService({ messenger: async () => { throw new Error('offline'); } });
  const empty = new MessengerService({ messenger: async () => '  ' });
  assert.equal(await failed.relay(interaction), 'Franceska บอกว่า เดี๋ยวกลับมา');
  assert.equal(await empty.relay(interaction), 'Franceska บอกว่า เดี๋ยวกลับมา');
});

test('Messenger falls back if generated speech loses a time or negation', async () => {
  const messenger = new MessengerService({ messenger: async () => 'Franceska บอกว่าคืนนี้ลงดันนะ' });
  assert.equal(
    await messenger.relay({ userName: 'Franceska', content: 'คืนนี้สามทุ่มลงดัน' }),
    'Franceska บอกว่า คืนนี้สามทุ่มลงดัน',
  );
});

test('Messenger accepts a concise attributed relay that preserves critical details', async () => {
  const messenger = new MessengerService({ messenger: async () => 'Franceska บอกว่าคืนนี้สามทุ่มลงดันนะ' });
  assert.equal(
    await messenger.relay({ userName: 'Franceska', content: 'คืนนี้สามทุ่มลงดัน' }),
    'Franceska บอกว่าคืนนี้สามทุ่มลงดันนะ',
  );
});

test('rejected interaction never reaches agent and accepted input removes wake word', async () => {
  let calls = 0;
  const agent = { chat: async (_interaction, message) => { calls += 1; return message; } };
  const service = new InteractionService(new WakeWordDetector(['จำปา', 'jampa']), agent);
  const metadata = { source: 'text', guildId: 'g', channelId: 'c', userId: 'u', userName: 'User' };
  assert.equal(await service.handle({ ...metadata, content: 'สวัสดี' }), null);
  assert.equal(calls, 0);
  assert.equal(await service.handle({ ...metadata, content: 'เฮ้จำปา สวัสดี' }), 'เฮ้ สวัสดี');
  assert.equal(calls, 1);
});
