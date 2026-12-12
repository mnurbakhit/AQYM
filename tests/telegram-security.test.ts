import {test} from 'node:test';
import assert from 'node:assert/strict';
import {telegramBotUrl,redactTelegramSecret} from '../serverTelegramSecurity';
const token='123456:abcdefghijklmnopqrstuvwxyz_123456';
test('valid Telegram methods',()=>{
 for(const method of ['getMe','getUpdates','sendMessage']) assert.equal(telegramBotUrl('https://api.telegram.org/bot__BOT_TOKEN__/'+method,token),'https://api.telegram.org/bot'+token+'/'+method);
});
test('reject noncanonical or hostile endpoints',()=>{
 for(const url of ['http://api.telegram.org/bot__BOT_TOKEN__/getMe','https://api.telegram.org.evil.example/bot__BOT_TOKEN__/getMe','https://api.telegram.org@evil.example/bot__BOT_TOKEN__/getMe','https://api.telegram.org:444/bot__BOT_TOKEN__/getMe','https://api.telegram.org/bot__BOT_TOKEN__/../getMe','https://api.telegram.org/bot__BOT_TOKEN__/getMe?x=__BOT_TOKEN__','https://api.telegram.org/bot__BOT_TOKEN__/getMe#x']) assert.throws(()=>telegramBotUrl(url,token));
 assert.throws(()=>telegramBotUrl('https://api.telegram.org/bot__BOT_TOKEN__/getMe','invalid'));
});
test('redact raw and URL encoded secrets',()=>{
 assert.equal(redactTelegramSecret(token+' '+encodeURIComponent(token),token),'[REDACTED] [REDACTED]');
});
