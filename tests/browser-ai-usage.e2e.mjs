import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
if(process.env.A2U_HTTP_TEST!=='disposable')throw Error('Disposable stack required');
const require=createRequire('/tmp/a2u-browser/package.json');
const {chromium}=require('playwright');
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 // Old unscoped cache must not affect any account.
 await page.addInitScript(()=>localStorage.setItem('flowcraft_ai_usage_v1',JSON.stringify({dateKey:new Date().toISOString().slice(0,10),totalRequests:999})));
 await page.goto('http://127.0.0.1:3100');
 for(const [email,used,limit] of [['browser-paid@example.invalid',3,250],['browser-free@example.invalid',1,50]]){
  await page.getByTestId('home-signin').click();
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill('TestPassword-1234!');
  await page.locator('form button[type=submit]').click();
  await page.waitForSelector('[data-testid=workspace-shell]');
  const usage=await page.evaluate(async()=>{const r=await fetch('/api/workspace/usage');if(!r.ok)throw Error('usage '+r.status);return r.json()});
  assert.equal(usage.usage.dailyAiRequests,used);
  assert.equal(usage.usage.dailyAiTokens,used*10);
  assert.equal(usage.limits.dailyAiRequestsLimit,limit);
  await page.getByText(used+' / '+limit,{exact:true}).waitFor({timeout:15000});
  await page.getByTestId('workspace-signout').click();
  await page.waitForSelector('[data-testid=workspace-shell]',{state:'detached'});
  await page.waitForFunction(async()=> (await fetch('/api/auth/me')).status===401);
 }
 console.log('Same-browser account switch: independent Free AI Usage API and sidebar; old local counter ignored: PASS');
}finally{await browser.close()}
