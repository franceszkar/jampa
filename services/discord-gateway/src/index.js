import net from "node:net";
import http from "node:http";
import {
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
} from "discord.js";
import { commands } from "./commands.js";
import { AgentClient, defaultPersonality } from "./agent-client.js";
import { MessageRoute, routeMessage } from "./channel-router.js";
import { config } from "./config.js";
import { GuildConfigStore } from "./guild-settings.js";
import { GuildPlayer } from "./guild-player.js";
import { InteractionService } from "./interaction-service.js";
import { MessengerService } from "./messenger-service.js";
import {
  AvailabilityMonitor,
  ServiceAvailability,
} from "./service-availability.js";
import { STTClient } from "./stt-client.js";
import { TTSClient } from "./tts-client.js";
import { VoiceReceiver } from "./voice-receiver.js";
import { VoicePersonaCache } from "./voice-persona-cache.js";
import { WakeWordDetector } from "./wake-word.js";

// จอง local port เพื่อรับประกันว่ามีบอทเพียง process เดียวต่อเครื่อง
// วิธีนี้ไม่มี stale lock file: ระบบปฏิบัติการคืน port ให้อัตโนมัติเมื่อ process ตาย
async function acquireInstanceLock(port) {
  const server = net.createServer();
  server.unref();
  await new Promise((resolve, reject) => {
    server.once("error", (error) => {
      if (error.code === "EADDRINUSE") {
        reject(
          new Error(
            `มี Discord bot ทำงานอยู่แล้ว (instance port ${port} ถูกใช้งาน)`,
          ),
        );
      } else {
        reject(error);
      }
    });
    server.listen({ host: "127.0.0.1", port, exclusive: true }, resolve);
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
const availability = new ServiceAvailability();
const availabilityMonitor = new AvailabilityMonitor(
  availability,
  {
    stt: config.sttUrl,
    tts: config.serverUrl,
  },
  config.availabilityPollMs,
);
const healthServer = http.createServer((request, response) => {
  if (
    request.method !== "GET" ||
    !["/health", "/metrics"].includes(request.url)
  ) {
    response.writeHead(404).end();
    return;
  }
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify(
      request.url === "/metrics"
        ? {
            service: "discord-gateway",
            requestCount,
            guildCount: client?.guilds?.cache?.size || 0,
            uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          }
        : {
            service: "discord-gateway",
            status: client?.isReady() ? "healthy" : "starting",
            version: "0.1.0",
            uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
            requestCount,
            availability: availability.snapshot(),
          },
    ),
  );
});

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});
const tts = new TTSClient(config.serverUrl, availability);
const voicePersonas = new VoicePersonaCache(
  tts,
  defaultPersonality,
  config.availabilityPollMs,
);
const agent = new AgentClient(config.agentUrl, () => voicePersonas.persona());
const interactions = new InteractionService(
  new WakeWordDetector(config.wakeWords),
  agent,
);
const messenger = new MessengerService(agent);
const stt = new STTClient(config.sttUrl, availability);
const players = new Map();
const voiceReceivers = new Map();
const guildConfigs = new GuildConfigStore();
const playerFor = (guild) => {
  if (!players.has(guild.id))
    players.set(guild.id, new GuildPlayer(guild, tts, availability));
  return players.get(guild.id);
};

availability.on("stt", (available) => {
  console.log(`[VOICE] STT listener ${available ? "enabled" : "disabled"}`);
});
availability.on("tts", (available) => {
  if (!available) for (const player of players.values()) player.cancelPending();
  console.log(`[TTS] queue ${available ? "enabled" : "disabled"}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`ได้รับ ${signal}: กำลังออกจากห้องเสียงและปิดบอท...`);
  availabilityMonitor.stop();
  voicePersonas.stop();

  // ต้อง destroy voice connection ก่อนปิด gateway ไม่เช่นนั้นสมาชิกบอทอาจค้างในห้อง
  for (const receiver of voiceReceivers.values()) receiver.close();
  voiceReceivers.clear();
  for (const player of players.values()) player.leave();
  players.clear();
  client.destroy();
  healthServer.close();
  instanceLock.close(() => process.exit(0));

  // กันกรณี close callback ไม่กลับมาบน Windows
  setTimeout(() => process.exit(0), 2_000).unref();
}

for (const signal of [
  "SIGINT",
  "SIGTERM",
  ...(process.platform === "win32" ? ["SIGBREAK"] : []),
]) {
  process.once(signal, () => shutdown(signal));
}

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(config.token);
  await rest.put(Routes.applicationCommands(config.clientId), {
    body: commands,
  });
  console.log(`ลงทะเบียน ${commands.length} global slash commands สำเร็จ`);
}

async function clearLegacyGuildCommands(guilds) {
  const rest = new REST({ version: "10" }).setToken(config.token);
  await Promise.all(
    [...guilds.keys()].map((guildId) =>
      rest.put(Routes.applicationGuildCommands(config.clientId, guildId), {
        body: [],
      }),
    ),
  );
}

async function reconcileGuildChannels(guilds) {
  await Promise.all(
    [...guilds.values()].map(async (guild) => {
      const guildConfig = guildConfigs.get(guild.id);
      if (!guildConfig.speakForMeChannelId) return;
      try {
        const channel = await guild.channels.fetch(
          guildConfig.speakForMeChannelId,
        );
        if (channel) guildConfigs.updateChannelName(guild.id, channel);
      } catch (error) {
        if (error.code === 10003)
          guildConfigs.clearDeletedChannel(
            guild.id,
            guildConfig.speakForMeChannelId,
          );
        else
          console.warn(
            `[GUILD_CONFIG] ตรวจสอบ Speak For Me channel ไม่สำเร็จ guild=${guild.id}`,
            error.message,
          );
      }
    }),
  );
}

client.once(Events.ClientReady, async (ready) => {
  console.log(
    `พร้อมใช้งานในชื่อ ${ready.user.tag} จำนวน ${ready.guilds.cache.size} guild`,
  );
  await clearLegacyGuildCommands(ready.guilds.cache).catch((error) =>
    console.error("ล้าง guild-scoped commands เดิมไม่สำเร็จ", error),
  );
  await reconcileGuildChannels(ready.guilds.cache);
});

client.on(Events.ChannelUpdate, (_oldChannel, channel) => {
  if (channel.guildId) guildConfigs.updateChannelName(channel.guildId, channel);
});

client.on(Events.ChannelDelete, (channel) => {
  if (
    channel.guildId &&
    guildConfigs.clearDeletedChannel(channel.guildId, channel.id)
  ) {
    console.warn(
      `[GUILD_CONFIG] Speak For Me channel deleted guild=${channel.guildId}; configuration cleared`,
    );
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (
    !message.guild ||
    message.author.bot ||
    message.system ||
    message.content.startsWith("/")
  )
    return;
  if (!message.content.trim() || message.content.length > config.maxLength)
    return;
  const guildConfig = guildConfigs.get(message.guildId);
  const route = routeMessage(message.channel.id, guildConfig);
  if (route === MessageRoute.IGNORE) return;
  try {
    if (route === MessageRoute.SPEAK_FOR_ME) {
      if (!availability.isAvailable("tts")) {
        await message.reply({
          content: "🔇 TTS Service is currently stopped.",
          allowedMentions: { repliedUser: false },
        });
        return;
      }
      const player = playerFor(message.guild);
      const spoken = await messenger.relay({
        source: "speak_for_me",
        guildId: message.guild.id,
        channelId: message.channel.id,
        userId: message.author.id,
        userName: message.member?.displayName || message.author.displayName,
        content: message.content,
        timestamp: message.createdAt.toISOString(),
      });
      requestCount += 1;
      if (!player.enqueue({ text: spoken, channel: message.channel })) {
        await message.reply({
          content: "🔇 TTS Service is currently stopped.",
          allowedMentions: { repliedUser: false },
        });
      }
      return;
    }
    const response = await interactions.handle({
      source: "text",
      guildId: message.guild.id,
      channelId: message.channel.id,
      userId: message.author.id,
      userName: message.member?.displayName || message.author.displayName,
      content: message.content,
      timestamp: message.createdAt.toISOString(),
    });

    if (response) {
      requestCount += 1;
      console.log(`[TEXT] JAMPA response: ${JSON.stringify(response)}`);
      const player = playerFor(message.guild);
      if (player.isConnected()) {
        console.log("[TEXT] forwarding JAMPA response to TTS playback queue");
        player.enqueue({ text: response, channel: message.channel });
      } else {
        await message.reply({
          content:
            "จำปาตอบได้แล้ว แต่ยังไม่ได้อยู่ในห้องเสียง ใช้ `/join` ในห้องเสียงก่อนนะ",
          allowedMentions: { repliedUser: false },
        });
      }
    }
  } catch (error) {
    console.error("[TEXT] interaction failed", error);
    await message
      .reply("ตอนนี้จำปาคิดไม่ออก ลองเรียกใหม่อีกทีนะ")
      .catch(() => {});
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isAutocomplete()) {
    if (interaction.commandName !== "voice") return;
    try {
      const query = interaction.options.getFocused().toLowerCase();
      const choices = (await tts.voices())
        .filter((v) => v.name.toLowerCase().includes(query))
        .slice(0, 25);
      await interaction.respond(
        choices.map((v) => ({ name: v.name, value: v.name })),
      );
    } catch {
      await interaction.respond([]).catch(() => {});
    }
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  if (!interaction.guild || !interaction.guildId) {
    await interaction
      .reply({
        content: "คำสั่งนี้ใช้ได้ภายใน Discord server เท่านั้น",
        ephemeral: true,
      })
      .catch(() => {});
    return;
  }
  const player = playerFor(interaction.guild);
  try {
    if (interaction.commandName === "join") {
      const channel = interaction.member.voice?.channel;
      if (!channel)
        return void (await interaction.reply({
          content: "กรุณาเข้าห้องเสียงก่อน",
          ephemeral: true,
        }));
      const permissions = channel.permissionsFor(interaction.guild.members.me);
      if (
        !permissions?.has([
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak,
        ])
      )
        return void (await interaction.reply({
          content: "บอทไม่มีสิทธิ์ Connect/Speak ในห้องนี้",
          ephemeral: true,
        }));
      await interaction.deferReply({ ephemeral: true });
      await player.join(channel);
      voiceReceivers.get(interaction.guild.id)?.close();
      voiceReceivers.set(
        interaction.guild.id,
        new VoiceReceiver({
          client,
          player,
          stt,
          interactions,
          availability,
          maxSeconds: config.voiceMaxSeconds,
          silenceMs: config.voiceSilenceMs,
        }),
      );
      await interaction.editReply(`เข้าห้อง ${channel.name} แล้ว`);
    } else if (interaction.commandName === "leave") {
      voiceReceivers.get(interaction.guild.id)?.close();
      voiceReceivers.delete(interaction.guild.id);
      player.leave();
      await interaction.reply({
        content: "ออกจากห้องและล้างคิวแล้ว",
        ephemeral: true,
      });
    } else if (interaction.commandName === "voice") {
      const name = interaction.options.getString("name");
      const catalog = await tts.voiceCatalog();
      if (!name) {
        const available = catalog.voices
          .map(
            (voice) =>
              `${voice.name === catalog.selectedVoice ? "✓" : "•"} ${voice.name}`,
          )
          .join("\n");
        return void (await interaction.reply({
          content: `**เสียงใน Voice Lab**\n${available || "ยังไม่มีเสียง"}\n\nเสียงที่ใช้อยู่: **${catalog.selectedVoice}**`,
          ephemeral: true,
        }));
      }
      if (!catalog.voices.some((voice) => voice.name === name))
        return void (await interaction.reply({
          content: `ไม่พบเสียง ${name}`,
          ephemeral: true,
        }));
      await tts.selectVoice(name);
      await voicePersonas.refresh();
      await interaction.reply({
        content: `เปลี่ยนเสียงที่ใช้ร่วมกับ Voice Lab เป็น ${name} แล้ว`,
        ephemeral: true,
      });
    } else if (interaction.commandName === "tts-status") {
      const health = await tts.health();
      const status = player.status();
      await interaction.reply({
        content: `โมเดล: ${health.status} (${health.device})\nเสียง: ${health.selectedVoice}\nรอคิว: ${status.queued}\nกำลังพูด: ${status.speaking || "-"}`,
        ephemeral: true,
      });
    } else if (interaction.commandName === "help") {
      const guildConfig = guildConfigs.get(interaction.guildId);
      await interaction.reply({
        ephemeral: true,
        content: [
          "**คำสั่ง JamPa-TTS**",
          "`/join` — เข้าห้องเสียงที่คุณอยู่",
          "`/leave` — ออกจากห้องเสียงและล้างคิว",
          "`/voice` — ดูเสียงทั้งหมดจาก Voice Lab",
          "`/voice name:<ชื่อ>` — เลือกเสียงที่ใช้ร่วมกับ Voice Lab",
          "`/tts-status` — ดูสถานะโมเดลและคิวเสียง",
          "`/help` — แสดงรายการนี้",
          "",
          "ข้อความ: เรียก “จำปา” หรือ “jampa” ในช่องที่บอทมองเห็น",
          `พูดแทนคุณ: ${guildConfig.speakForMeChannelId ? `พิมพ์ใน <#${guildConfig.speakForMeChannelId}>` : "ผู้ดูแลต้องตั้งค่าด้วย /set speak-for-me"}`,
          "เสียง: เข้า Voice Channel → `/join` → เรียก “จำปา” ก่อนพูดคำถาม",
        ].join("\n"),
      });
    } else if (
      interaction.commandName === "set" &&
      interaction.options.getSubcommand() === "speak-for-me"
    ) {
      if (
        !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
      ) {
        return void (await interaction.reply({
          content: "ต้องมีสิทธิ์ Manage Server จึงจะตั้งค่าได้",
          ephemeral: true,
        }));
      }
      const channel = interaction.options.getChannel("channel", true);
      if (!channel.isTextBased() || channel.isThread()) {
        return void (await interaction.reply({
          content: "กรุณาเลือกห้องข้อความของเซิร์ฟเวอร์",
          ephemeral: true,
        }));
      }
      const permissions = channel.permissionsFor(interaction.guild.members.me);
      if (
        !permissions?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.SendMessages,
        ])
      ) {
        return void (await interaction.reply({
          content:
            "บอทต้องมีสิทธิ์ View Channel, Read Message History และ Send Messages ในห้องนี้",
          ephemeral: true,
        }));
      }
      guildConfigs.setSpeakForMe(interaction.guildId, channel);
      await interaction.reply({
        content: `ตั้งห้อง Speak For Me เป็น ${channel} แล้ว`,
        ephemeral: true,
      });
    }
  } catch (error) {
    console.error(`คำสั่ง ${interaction.commandName} ล้มเหลว`, error);
    const answer = {
      content: `เกิดข้อผิดพลาด: ${error.message.slice(0, 500)}`,
      ephemeral: true,
    };
    if (interaction.deferred || interaction.replied)
      await interaction.editReply(answer).catch(() => {});
    else await interaction.reply(answer).catch(() => {});
  }
});

healthServer.listen(config.healthPort, config.healthHost, () => {
  console.log(
    `[discord-gateway] health listening on http://${config.healthHost}:${config.healthPort}`,
  );
});
availabilityMonitor.start();
voicePersonas.start();
await registerCommands();
await client.login(config.token);
