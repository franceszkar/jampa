export class MessengerService {
  constructor(agent) { this.agent = agent; }

  fallback(interaction) {
    return `${interaction.userName} บอกว่า ${interaction.content}`;
  }

  preservesCriticalDetails(interaction, generated) {
    const protectedTokens = interaction.content.match(/[0-9๐-๙]+(?::[0-9๐-๙]+)?|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)(?:โมง|ทุ่ม|นาฬิกา)|(?:ไม่|ห้าม|อย่า)/gu) || [];
    return generated.includes(interaction.userName) && protectedTokens.every(token => generated.includes(token));
  }

  async relay(interaction) {
    console.log(`[SPEAK_FOR_ME] ${interaction.userName}: ${JSON.stringify(interaction.content)}`);
    try {
      const response = await this.agent.messenger(interaction);
      const spoken = response?.trim();
      if (!spoken || spoken.length > 300 || !this.preservesCriticalDetails(interaction, spoken)) {
        console.warn('[SPEAK_FOR_ME] Generated relay lost a critical detail; using direct relay');
        return this.fallback(interaction);
      }
      return spoken;
    } catch (error) {
      console.error('[SPEAK_FOR_ME] Messenger LLM unavailable; using direct relay', error.message);
      return this.fallback(interaction);
    }
  }
}
