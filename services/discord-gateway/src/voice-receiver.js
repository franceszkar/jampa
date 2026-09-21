import { Transform } from "node:stream";
import { EndBehaviorType } from "@discordjs/voice";
import opus from "@discordjs/opus";

const { OpusEncoder } = opus;

function wavFromPcm(pcm, sampleRate = 48_000, channels = 2) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

class OpusDecodeStream extends Transform {
  constructor() {
    super();
    this.decoder = new OpusEncoder(48_000, 2);
  }
  _transform(packet, _encoding, callback) {
    try {
      callback(null, this.decoder.decode(packet));
    } catch (error) {
      callback(error);
    }
  }
}

export class VoiceReceiver {
  constructor({
    client,
    player,
    stt,
    interactions,
    availability,
    maxSeconds,
    silenceMs,
  }) {
    Object.assign(this, {
      client,
      player,
      stt,
      interactions,
      availability,
      maxSeconds,
      silenceMs,
    });
    this.active = new Set();
    this.onStart = (userId) => {
      if (this.availability.isAvailable("stt")) void this.capture(userId);
    };
    player.connection.receiver.speaking.on("start", this.onStart);
  }

  async capture(userId) {
    if (
      userId === this.client.user.id ||
      this.active.has(userId) ||
      this.player.current
    )
      return;
    const member = await this.player.guild.members
      .fetch(userId)
      .catch(() => null);
    if (!member || member.user.bot) return;
    this.active.add(userId);
    console.log(`[VOICE] utterance received user=${member.displayName}`);
    const opus = this.player.connection.receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: this.silenceMs },
    });
    const decoder = new OpusDecodeStream();
    const chunks = [];
    let bytes = 0;
    const maximum = 48_000 * 2 * 2 * this.maxSeconds;
    decoder.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes <= maximum) chunks.push(chunk);
      else opus.destroy();
    });
    try {
      await new Promise((resolve, reject) => {
        decoder.once("end", resolve);
        decoder.once("error", reject);
        opus.once("error", reject);
        opus.pipe(decoder);
      });
      if (!chunks.length) return;
      if (!this.availability.isAvailable("stt")) return;
      const transcript = await this.stt.transcribe(
        wavFromPcm(Buffer.concat(chunks)),
      );
      console.log(`[STT] ${JSON.stringify(transcript)}`);
      if (!transcript) return;
      const response = await this.interactions.handle({
        source: "voice",
        guildId: this.player.guild.id,
        channelId: this.player.connection.joinConfig.channelId,
        userId,
        userName: member.displayName,
        content: transcript,
        timestamp: new Date().toISOString(),
      });
      if (response) {
        console.log("[TTS] generating");
        this.player.enqueue({ text: response });
      }
    } catch (error) {
      console.error(
        `[VOICE] processing failed user=${member.displayName}`,
        error,
      );
    } finally {
      this.active.delete(userId);
    }
  }

  close() {
    this.player.connection?.receiver.speaking.off("start", this.onStart);
    this.active.clear();
  }
}
