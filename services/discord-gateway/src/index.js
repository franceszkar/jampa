import net from 'node:net';
import http from 'node:http';
import { Client, Events, GatewayIntentBits, PermissionFlagsBits, REST, Routes } from 'discord.js';
import { commands } from './commands.js';
import { config } from './config.js';
import { GuildPlayer } from './guild-player.js';
import { GuildSettings } from './guild-settings.js';
import { readableMessage } from './text.js';
import { TTSClient } from './tts-client.js';

// จอง local port เพื่อรับประกันว่ามีบอทเพียง process เดียวต่อเครื่อง
// วิธีนี้ไม่มี stale lock file: ระบบปฏิบัติการคืน port ให้อัตโนมัติเมื่อ process ตาย
async function acquireInstanceLock(port) {
  const server = net.createServer();
  server.unref();
  await new Promise((resolve, reject) => {
    server.once('error', error => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`มี Discord bot ทำงานอยู่แล้ว (instance port ${port} ถูกใช้งาน)`));
      } else {
        reject(error);
      }
    });
    server.listen({ host: '127.0.0.1', port, exclusive: true }, resolve);
  });
  return server;
}

let instanceLock;
try {
  instanceLock = await acquireInstanceLock(config.instancePort);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const startedAt = Date.now();
let requestCount = 0;
const healthServer = http.createServer((request, response) => {
  if (request.method !== 'GET' || !['/health', '/metrics'].includes(request.url)) {
    response.writeHead(404).end();
    return;
  }
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(request.url === '/metrics' ? {
    service: 'discord-gateway', requestCount, guildCount: client?.guilds?.cache?.size || 0,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
  } : {
    service: 'discord-gateway', status: client?.isReady() ? 'healthy' : 'starting',
    version: '0.1.0', uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000), requestCount,
  }));
});

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildVoiceStates],
});
const tts = new TTSClient(config.serverUrl);
const players = new Map();
const guildSettings = new GuildSettings();
const playerFor = guild => {
  if (!players.has(guild.id)) players.set(guild.id, new GuildPlayer(guild, tts));
  return players.get(guild.id);
};

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`ได้รับ ${signal}: กำลังออกจากห้องเสียงและปิดบอท...`);

  // ต้อง destroy voice connection ก่อนปิด gateway ไม่เช่นนั้นสมาชิกบอทอาจค้างในห้อง
  for (const player of players.values()) player.leave();
  players.clear();
  client.destroy();
  healthServer.close();
  instanceLock.close(() => process.exit(0));

  // กันกรณี close callback ไม่กลับมาบน Windows
  setTimeout(() => process.exit(0), 2_000).unref();
}

for (const signal of ['SIGINT', 'SIGTERM', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) {
  process.once(signal, () => shutdown(signal));
}

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  const route = config.guildId
    ? Routes.applicationGuildCommands(config.clientId, config.guildId)
    : Routes.applicationCommands(config.clientId);
  await rest.put(route, { body: commands });
  console.log(`ลงทะเบียน ${commands.length} slash commands สำเร็จ`);
}

client.once(Events.ClientReady, ready => console.log(`พร้อมใช้งานในชื่อ ${ready.user.tag}`));

client.on(Events.MessageCreate, async message => {
  if (!message.guild || message.author.bot || message.system || message.content.startsWith('/')) return;
  // ค่าจาก /set message มี priority เหนือ env และแยกอิสระต่อ guild
  const savedChannelId = guildSettings.getMessageChannelId(message.guild.id);
  const effectiveChannelId = savedChannelId || config.channelId;
  const isTtsChannel = effectiveChannelId
    ? message.channel.id === effectiveChannelId
    : message.channel.name === config.channelName;
  if (!isTtsChannel) return;
  if (message.content.length > config.maxLength) {
    await message.reply(`ข้อความยาวเกิน ${config.maxLength} ตัวอักษร`).catch(() => {});
    return;
  }
  const player = playerFor(message.guild);
  if (!player.connection) return;
  const text = readableMessage(message);
  if (text) {
    requestCount += 1;
    player.enqueue({ text, voice: player.selectedVoice, channel: message.channel });
  }
});

client.on(Events.InteractionCreate, async interaction => {
  if (interaction.isAutocomplete()) {
    if (interaction.commandName !== 'voice') return;
    try {
      const query = interaction.options.getFocused().toLowerCase();
      const choices = (await tts.voices()).filter(v => v.name.toLowerCase().includes(query)).slice(0, 25);
      await interaction.respond(choices.map(v => ({ name: v.name, value: v.name })));
    } catch { await interaction.respond([]).catch(() => {}); }
    return;
  }
  if (!interaction.isChatInputCommand() || !interaction.guild) return;
  const player = playerFor(interaction.guild);
  try {
    if (interaction.commandName === 'join') {
      const channel = interaction.member.voice?.channel;
      if (!channel) return void await interaction.reply({ content: 'กรุณาเข้าห้องเสียงก่อน', ephemeral: true });
      const permissions = channel.permissionsFor(interaction.guild.members.me);
      if (!permissions?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]))
        return void await interaction.reply({ content: 'บอทไม่มีสิทธิ์ Connect/Speak ในห้องนี้', ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      await player.join(channel);
      await interaction.editReply(`เข้าห้อง ${channel.name} แล้ว`);
    } else if (interaction.commandName === 'leave') {
      player.leave();
      await interaction.reply({ content: 'ออกจากห้องและล้างคิวแล้ว', ephemeral: true });
    } else if (interaction.commandName === 'voice') {
      const name = interaction.options.getString('name', true);
      if (!(await tts.voices()).some(v => v.name === name))
        return void await interaction.reply({ content: `ไม่พบเสียง ${name}`, ephemeral: true });
      player.selectedVoice = name;
      await interaction.reply({ content: `เปลี่ยนเป็นเสียง ${name} แล้ว`, ephemeral: true });
    } else if (interaction.commandName === 'addvoice') {
      await interaction.deferReply({ ephemeral: true });
      const voice = await tts.addVoice(interaction.options.getString('name', true), interaction.options.getAttachment('file', true), interaction.options.getString('transcript') || '');
      await interaction.editReply(`เพิ่มเสียง ${voice.name} สำเร็จ`);
    } else if (interaction.commandName === 'tts-status') {
      const health = await tts.health();
      const status = player.status();
      const savedChannelId = guildSettings.getMessageChannelId(interaction.guild.id);
      const channelDescription = savedChannelId
        ? `<#${savedChannelId}>`
        : config.channelId ? `<#${config.channelId}>` : `#${config.channelName}`;
      await interaction.reply({ content: `โมเดล: ${health.status} (${health.device})\nเสียง: ${status.voice}\nช่องรับข้อความ: ${channelDescription}\nรอคิว: ${status.queued}\nกำลังพูด: ${status.speaking || '-'}`, ephemeral: true });
    } else if (interaction.commandName === 'help') {
      await interaction.reply({
        ephemeral: true,
        content: [
          '**คำสั่ง JamPa-TTS**',
          '`/join` — เข้าห้องเสียงที่คุณอยู่',
          '`/leave` — ออกจากห้องเสียงและล้างคิว',
          '`/voice name:<ชื่อ>` — เลือกเสียงสำหรับ server นี้',
          '`/addvoice name:<ชื่อ> file:<ไฟล์> transcript:<ข้อความ>` — เพิ่มเสียงต้นแบบ',
          '`/tts-status` — ดูสถานะโมเดล คิว และช่องรับข้อความ',
          '`/set message channel:<ช่อง>` — กำหนดช่องที่บอทจะอ่านข้อความ (Manage Server)',
          '`/help` — แสดงรายการนี้',
          '',
          'วิธีใช้: เข้า Voice Channel → `/join` → พิมพ์ข้อความในช่องที่ตั้งไว้',
        ].join('\n'),
      });
    } else if (interaction.commandName === 'set' && interaction.options.getSubcommand() === 'message') {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return void await interaction.reply({ content: 'ต้องมีสิทธิ์ Manage Server จึงจะตั้งค่าได้', ephemeral: true });
      }
      const channel = interaction.options.getChannel('channel', true);
      guildSettings.setMessageChannel(interaction.guild.id, channel.id);
      await interaction.reply({ content: `ตั้งช่องรับข้อความ TTS เป็น ${channel} แล้ว`, ephemeral: true });
    }
  } catch (error) {
    console.error(`คำสั่ง ${interaction.commandName} ล้มเหลว`, error);
    const answer = { content: `เกิดข้อผิดพลาด: ${error.message.slice(0, 500)}`, ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.editReply(answer).catch(() => {});
    else await interaction.reply(answer).catch(() => {});
  }
});

healthServer.listen(config.healthPort, config.healthHost, () => {
  console.log(`[discord-gateway] health listening on http://${config.healthHost}:${config.healthPort}`);
});
await registerCommands();
await client.login(config.token);
