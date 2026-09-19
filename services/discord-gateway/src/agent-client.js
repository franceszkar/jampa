import { readFileSync } from 'node:fs';

export const defaultPersonality = readFileSync(new URL('../prompts/personality.txt', import.meta.url), 'utf8').trim();
export const preloadPersona = readFileSync(new URL('../prompts/preload.persona.txt', import.meta.url), 'utf8').trim();
const messengerPrompt = readFileSync(new URL('../prompts/messenger.txt', import.meta.url), 'utf8').trim();

export class AgentClient {
  constructor(baseUrl, personaProvider = () => defaultPersonality) {
    this.baseUrl = baseUrl;
    this.personaProvider = personaProvider;
  }

  systemPrompt() {
    const voicePersona = this.personaProvider()?.trim() || defaultPersonality;
    return `${preloadPersona}\n\n${voicePersona}`;
  }

  async request(messages, metadata, maxTokens = 160) {
    const response = await fetch(`${this.baseUrl}/v1/chat`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages, temperature: 0.75, max_tokens: maxTokens, metadata }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`Agent service returned ${response.status}: ${(await response.text()).slice(0, 500)}`);
    const result = await response.json();
    if (!result.content?.trim()) throw new Error('Agent service returned an empty response');
    let content = result.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
    if (content.startsWith('{') && content.endsWith('}')) {
      try {
        const parsed = JSON.parse(content);
        content = [parsed.message, parsed.text, parsed.content, parsed.response].find(value => typeof value === 'string')?.trim() || content;
      } catch { /* A plain spoken response may legitimately contain braces. */ }
    }
    // JAMPA is a female persona. Small local models can occasionally ignore
    // that instruction, so keep the spoken output consistent at the boundary.
    content = content.replaceAll('ครับ', 'ค่ะ');
    return content.length <= 300 ? content : `${content.slice(0, 297).trimEnd()}...`;
  }

  async chat(interaction, message) {
    return this.request([
      { role: 'system', content: this.systemPrompt() },
      { role: 'user', content: message },
    ], {
      consumer: interaction.source === 'voice' ? 'voice_chat' : 'discord',
      guildId: interaction.guildId, channelId: interaction.channelId,
      userId: interaction.userId, displayName: interaction.userName,
    }, 80);
  }

  async messenger(interaction) {
    return this.request([
      { role: 'system', content: `${messengerPrompt}\n\nThe verified Discord display name is: ${interaction.userName}` },
      { role: 'user', content: interaction.content },
    ], {
      consumer: 'speak_for_me', guildId: interaction.guildId, channelId: interaction.channelId,
      userId: interaction.userId, displayName: interaction.userName,
    }, 120);
  }
}
