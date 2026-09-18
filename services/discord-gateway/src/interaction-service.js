export class InteractionService {
  constructor(detector, agent) { this.detector = detector; this.agent = agent; }

  async handle(interaction) {
    const source = interaction.source.toUpperCase();
    console.log(`[${source}] ${interaction.userName}: ${JSON.stringify(interaction.content)}`);
    const activation = this.detector.match(interaction.content);
    if (!activation) {
      console.log('[GATE] rejected: wake word not found');
      return null;
    }
    console.log(`[GATE] activated by ${JSON.stringify(activation.word)}`);
    console.log('[LLM] generating');
    const message = activation.content || interaction.content;
    return this.agent.chat(interaction, message);
  }
}
