import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentClient, preloadPersona } from '../src/agent-client.js';

test('preload persona is always placed before the selected voice persona', () => {
  const agent = new AgentClient('http://agent.test', () => 'persona for selected voice');

  assert.equal(agent.systemPrompt(), `${preloadPersona}\n\npersona for selected voice`);
});

test('blank voice persona falls back without dropping preload rules', () => {
  const agent = new AgentClient('http://agent.test', () => '');

  assert.ok(agent.systemPrompt().startsWith(`${preloadPersona}\n\n`));
  assert.ok(agent.systemPrompt().includes('จำปา'));
});
