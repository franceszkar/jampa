export const MessageRoute = Object.freeze({
  SPEAK_FOR_ME: 'SPEAK_FOR_ME', TEXT_CHAT: 'TEXT_CHAT', IGNORE: 'IGNORE',
});

export function routeMessage(channelId, { speakForMeChannelId, chatChannelId }) {
  if (speakForMeChannelId && channelId === speakForMeChannelId) return MessageRoute.SPEAK_FOR_ME;
  if (!chatChannelId || channelId === chatChannelId) return MessageRoute.TEXT_CHAT;
  return MessageRoute.IGNORE;
}
