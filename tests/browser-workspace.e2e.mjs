import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
if(process.env.A2U_HTTP_TEST!=='disposable')throw Error('Disposable stack required');
const require=createRequire('/tmp/a2u-browser/package.json');
const {chromium}=require('playwright');
const base='http://127.0.0.1:3100';
const password='TestPassword-1234!';
const register=async(email,name)=>{
 const r=await fetch(base+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,name,password,preferredLocale:'en'})});
 assert.equal(r.status,201);return r.json();
};
const a=await register('browser-a@example.invalid','Browser A');
const b=await register('browser-b@example.invalid','Browser B');
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const login=async(account)=>{
   await page.getByTestId('home-signin').click();
   await page.locator('input[type=email]').fill(account.user.email);
   await page.locator('input[type=password]').fill(password);
   await page.locator('form button[type=submit]').click();
   await page.waitForSelector('[data-testid=workspace-shell]');
   assert.equal(await page.getByTestId('workspace-shell').getAttribute('data-user-id'),account.user.id);
 };
 const state=async()=>page.evaluate(async()=>{const r=await fetch('/api/workspace/state');if(!r.ok)throw Error('workspace status '+r.status);return r.json()});
 const usage=async()=>page.evaluate(async()=>{const r=await fetch('/api/workspace/usage');if(!r.ok)throw Error('usage status '+r.status);return r.json()});
 await page.goto(base);
 await login(a);
 const first=await state();
 assert.equal((await usage()).usage.dailyAiRequests,0);
 assert.ok(first.workflows.length>0);
 const marker='Browser A private workflow';
 await page.getByTestId('workflow-name').fill(marker);
 await page.getByTestId('workflow-save').click();
 await page.waitForFunction(async(marker)=>{const r=await fetch('/api/workspace/state');return r.ok&&(await r.json()).workflows.some(w=>w.name===marker)},marker);
 await page.getByTestId('workspace-signout').click();
 await page.waitForSelector('[data-testid=workspace-shell]',{state:'detached'});
 await page.waitForFunction(async()=> (await fetch('/api/auth/me')).status===401);
 await login(b);
 const second=await state();
 assert.equal((await usage()).usage.dailyAiRequests,0);
 assert.ok(second.workflows.length>0);
 assert.ok(second.workflows.every(w=>!first.workflows.some(x=>x.id===w.id)&&w.name!==marker));
 assert.notEqual(await page.getByTestId('workflow-name').inputValue(),marker);
 await page.reload();
 await page.waitForSelector('[data-testid=workspace-shell]');
 assert.equal(await page.getByTestId('workspace-shell').getAttribute('data-user-id'),b.user.id);
 console.log('Browser login, save, logout, account switch, workspace isolation and cookie restore: PASS');
}finally{await browser.close()}
