export function readableMessage(message) {
  let text = message.content;
  // แทน mention ด้วย display name ที่ผู้ใช้เห็นจริงในเซิร์ฟเวอร์
  text = text.replace(/<@!?(\d+)>/g, (_, id) => {
    const member = message.mentions.members.get(id);
    return member?.displayName || 'ผู้ใช้';
  });
  text = text.replace(/<#(\d+)>/g, (_, id) => message.guild.channels.cache.get(id)?.name || 'ช่อง');
  text = text.replace(/<a?:([\w]+):\d+>/g, '$1');
  text = text.replace(/https?:\/\/\S+|www\.\S+/gi, ' ลิงก์ ');
  return text.replace(/\s+/g, ' ').trim();
}

