import {test} from 'node:test';
import assert from 'node:assert/strict';
import {telegramBotUrl,redactTelegramSecret,fetchTelegramBot} from '../serverTelegramSecurity';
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

test('background transport forces SSRF protection and zero redirects',async()=>{
 const result=await fetchTelegramBot('getUpdates',token,undefined,async(url,init,ssrf,redirects)=>{
  assert.equal(url,'https://api.telegram.org/bot'+token+'/getUpdates');
  assert.equal(init?.method,'GET');assert.equal(ssrf,true);assert.equal(redirects,0);
  return {status:200,statusText:'OK',headers:{},rawText:JSON.stringify({ok:true,result:token})};
 });
 assert.deepEqual(result,{ok:true,result:'[REDACTED]'});
});
test('background transport hides upstream errors and rejects redirects',async()=>{
 await assert.rejects(fetchTelegramBot('getUpdates',token,undefined,async()=>{throw new Error(token)}),{message:'Telegram request failed.'});
 await assert.rejects(fetchTelegramBot('getUpdates',token,undefined,async()=>({status:302,statusText:token,headers:{location:'https://example.com'},rawText:''})),{message:'Telegram request failed.'});
});
