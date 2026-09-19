import { Readable } from 'node:stream';
import {
  AudioPlayerStatus, VoiceConnectionStatus, createAudioPlayer, createAudioResource,
  entersState, getVoiceConnection, joinVoiceChannel,
} from '@discordjs/voice';
import ffmpegPath from 'ffmpeg-static';

if (ffmpegPath) process.env.FFMPEG_PATH = ffmpegPath;

export class GuildPlayer {
  constructor(guild, tts, availability) {
    this.guild = guild;
    this.tts = tts;
    this.availability = availability;
    this.queue = [];
    this.current = null;
    this.player = createAudioPlayer();
    this.player.on('error', (error) => {
      console.error(`[${guild.name}] เล่นเสียงไม่สำเร็จ`, error);
      // AudioPlayer จะเปลี่ยนเป็น Idle หลัง resource error แล้ว handler ด้านล่างจะเดินคิวต่อ
    });
    this.player.on(AudioPlayerStatus.Idle, () => this.finishCurrent());
  }

  async join(channel) {
    const old = getVoiceConnection(this.guild.id);
    if (old) old.destroy();
    const connection = joinVoiceChannel({
      channelId: channel.id, guildId: this.guild.id,
      adapterCreator: this.guild.voiceAdapterCreator, selfDeaf: false,
    });
    this.connection = connection;
    connection.subscribe(this.player);
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      // รูปแบบ reconnect ตามคำแนะนำของ @discordjs/voice
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        connection.destroy();
        if (this.connection === connection) this.connection = null;
      }
    });
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    void this.process();
  }

  enqueue(item) {
    if (!this.availability.isAvailable('tts')) return false;
    this.queue.push(item);
    void this.process();
    return true;
  }

  cancelPending() { this.queue.length = 0; }

  isConnected() {
    return this.connection?.state?.status === VoiceConnectionStatus.Ready;
  }

  async process() {
    if (this.current || !this.queue.length || !this.connection) return;
    if (!this.availability.isAvailable('tts')) {
      this.cancelPending();
      return;
    }
    this.current = this.queue.shift();
    try {
      const audio = await this.tts.synthesize(this.current.text);
      this.player.play(createAudioResource(Readable.from(audio)));
    } catch (error) {
      console.error(`[${this.guild.name}] สร้างเสียงไม่สำเร็จ`, error);
      await this.current.channel?.send('สร้างเสียงไม่สำเร็จ ข้ามไปอ่านข้อความถัดไปแล้ว').catch(() => {});
      this.finishCurrent();
    }
  }

  finishCurrent() {
    this.current = null;
    void this.process();
  }

  leave() {
    this.queue.length = 0;
    this.current = null;
    this.player.stop(true);
    this.connection?.destroy();
    this.connection = null;
  }

  status() {
    return { queued: this.queue.length, speaking: this.current?.text || null };
  }
}
