import {safeOutboundFetch} from './serverSsrf.ts';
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

export async function fetchTelegramBot(method: 'getMe'|'getUpdates'|'sendMessage', secret: string, body?: unknown, transport = safeOutboundFetch): Promise<unknown> {
  const url = telegramBotUrl('https://api.telegram.org/bot__BOT_TOKEN__/'+method, secret);
  try {
    const response = await transport(url, {method: body === undefined ? 'GET' : 'POST', body, timeoutMs: 12000}, true, 0);
    if (response.status < 200 || response.status >= 300) throw new Error('Upstream rejected request');
    const data = JSON.parse(redactTelegramSecret(response.rawText, secret));
    if (data?.ok !== true) throw new Error('Upstream rejected request');
    return data;
  } catch { throw new Error('Telegram request failed.'); }
}
