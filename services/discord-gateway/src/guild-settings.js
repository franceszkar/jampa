import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const defaultFile = path.resolve(moduleDir, '../data/guild-settings.json');

export class GuildConfigStore {
  constructor(file = defaultFile) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.data = this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      let migrated = false;
      const data = Object.fromEntries(Object.entries(raw).map(([guildId, value]) => {
        const now = new Date().toISOString();
        if (value.messageChannelId && !value.speakForMeChannelId) migrated = true;
        return [guildId, {
          guildId,
          speakForMeChannelId: value.speakForMeChannelId || value.messageChannelId || null,
          speakForMeChannelName: value.speakForMeChannelName || null,
          textChatChannelId: value.textChatChannelId || null,
          createdAt: value.createdAt || now,
          updatedAt: value.updatedAt || now,
        }];
      }));
      if (migrated) this.save(data);
      return data;
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('อ่าน guild config ไม่สำเร็จ', error);
      return {};
    }
  }

  save(data = this.data) {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(temporary, this.file);
  }

  get(guildId) {
    if (!this.data[guildId]) {
      const now = new Date().toISOString();
      this.data[guildId] = {
        guildId, speakForMeChannelId: null, speakForMeChannelName: null,
        textChatChannelId: null, createdAt: now, updatedAt: now,
      };
      this.save();
    }
    return { ...this.data[guildId] };
  }

  setSpeakForMe(guildId, channel) {
    const current = this.get(guildId);
    this.data[guildId] = {
      ...current, speakForMeChannelId: channel.id, speakForMeChannelName: channel.name,
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return this.get(guildId);
  }

  updateChannelName(guildId, channel) {
    const current = this.data[guildId];
    if (!current || current.speakForMeChannelId !== channel.id || current.speakForMeChannelName === channel.name) return;
    this.data[guildId] = { ...current, speakForMeChannelName: channel.name, updatedAt: new Date().toISOString() };
    this.save();
  }

  clearDeletedChannel(guildId, channelId) {
    const current = this.data[guildId];
    if (!current || current.speakForMeChannelId !== channelId) return false;
    this.data[guildId] = {
      ...current, speakForMeChannelId: null, speakForMeChannelName: null,
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return true;
  }
}
