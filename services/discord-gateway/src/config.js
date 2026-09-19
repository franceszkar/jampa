import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// โหลด .env ที่ root ไม่ว่าเรียก npm จาก directory ใด
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(moduleDir, '../../../.env') });

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`กรุณากำหนด ${name} ในไฟล์ .env`);
  return value;
}

export const config = {
  token: required('DISCORD_BOT_TOKEN'),
  clientId: required('DISCORD_CLIENT_ID'),
  serverUrl: (process.env.TTS_SERVER_URL || 'http://localhost:8000').replace(/\/$/, ''),
  agentUrl: (process.env.AGENT_SERVER_URL || 'http://localhost:8030').replace(/\/$/, ''),
  sttUrl: (process.env.STT_SERVER_URL || 'http://localhost:8020').replace(/\/$/, ''),
  wakeWords: (process.env.JAMPA_WAKE_WORDS || 'จำปา,jampa').split(',').map(word => word.trim()).filter(Boolean),
  voiceSilenceMs: Number.parseInt(process.env.VOICE_SILENCE_MS || '1000', 10),
  voiceMaxSeconds: Number.parseInt(process.env.VOICE_MAX_SECONDS || '30', 10),
  maxLength: Number.parseInt(process.env.MAX_MESSAGE_LENGTH || '300', 10),
  instancePort: Number.parseInt(process.env.BOT_INSTANCE_PORT || '47831', 10),
  healthHost: process.env.DISCORD_HEALTH_HOST || '127.0.0.1',
  healthPort: Number.parseInt(process.env.DISCORD_HEALTH_PORT || '8010', 10),
  availabilityPollMs: Number.parseInt(process.env.SERVICE_AVAILABILITY_POLL_MS || '3000', 10),
};
