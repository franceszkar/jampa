import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

export const commands = [
  new SlashCommandBuilder().setName('join').setDescription('เข้าห้องเสียงที่คุณอยู่'),
  new SlashCommandBuilder().setName('leave').setDescription('ออกจากห้องเสียงและล้างคิว'),
  new SlashCommandBuilder().setName('voice').setDescription('เลือกหรือดูเสียงที่มีใน Voice Lab')
    .addStringOption(option => option.setName('name').setDescription('ชื่อเสียงจาก Voice Lab').setAutocomplete(true)),
  new SlashCommandBuilder().setName('tts-status').setDescription('ดูสถานะโมเดลและคิวเสียง'),
  new SlashCommandBuilder().setName('help').setDescription('แสดงวิธีใช้และคำสั่งทั้งหมด'),
  new SlashCommandBuilder().setName('set').setDescription('ตั้งค่าบอทสำหรับเซิร์ฟเวอร์นี้')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(subcommand => subcommand
      .setName('speak-for-me')
      .setDescription('เลือกห้องข้อความสำหรับฟีเจอร์ Speak For Me')
      .addChannelOption(option => option
        .setName('channel')
        .setDescription('ห้องข้อความที่ต้องการ')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(true))),
].map(command => command.toJSON());
