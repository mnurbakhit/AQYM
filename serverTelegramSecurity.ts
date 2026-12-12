export function telegramBotUrl(raw: string, secret: string): string {
  const token = secret.trim();
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('Invalid Telegram bot token format.');
  if (!/^https:\/\/api\.telegram\.org\/bot__BOT_TOKEN__\/(?:getMe|getUpdates|sendMessage)(?:\?[^#]*)?$/.test(raw)) throw new Error('Invalid Telegram API endpoint.');
  const url = new URL(raw);
  if (url.search.includes('__BOT_TOKEN__') || url.search.includes('__A2U_CREDENTIAL_VALUE__')) throw new Error('Invalid Telegram API query.');
  return url.toString().replace('__BOT_TOKEN__', token);
}
export function redactTelegramSecret(value: string, secret: string): string {
  const token = secret.trim();
  return token ? value.split(token).join('[REDACTED]').split(encodeURIComponent(token)).join('[REDACTED]').split(encodeURIComponent(token).replace(/%3A/g,'%3a')).join('[REDACTED]') : value;
}
