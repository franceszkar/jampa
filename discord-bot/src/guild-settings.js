import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(moduleDir, '../data');
const settingsFile = path.join(dataDir, 'guild-settings.json');

/** เก็บการตั้งค่าแยกแต่ละ guild และเขียนแบบ atomic เพื่อลดโอกาสไฟล์เสีย */
export class GuildSettings {
  constructor() {
    fs.mkdirSync(dataDir, { recursive: true });
    this.data = this.load();
  }

  load() {
    try {
      return JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('อ่าน guild settings ไม่สำเร็จ', error);
      return {};
    }
  }

  save() {
    const temporary = `${settingsFile}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(temporary, settingsFile);
  }

  getMessageChannelId(guildId) {
    return this.data[guildId]?.messageChannelId || '';
  }

  setMessageChannel(guildId, channelId) {
    this.data[guildId] = { ...this.data[guildId], messageChannelId: channelId };
    this.save();
  }
}

