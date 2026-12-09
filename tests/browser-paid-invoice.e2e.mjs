import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
if(process.env.A2U_HTTP_TEST!=='disposable')throw Error('Disposable stack required');
const require=createRequire('/tmp/a2u-browser/package.json');
const {chromium}=require('playwright');
const browser=await chromium.launch({headless:true});
try{
 for(const paid of [true,false]){
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto('http://127.0.0.1:3100');
 await page.getByTestId('home-signin').click();
 await page.locator('input[type=email]').fill(paid?'browser-paid@example.invalid':'browser-free@example.invalid');
 await page.locator('input[type=password]').fill('TestPassword-1234!');
 await page.locator('form button[type=submit]').click();
 await page.waitForSelector('[data-testid=workspace-shell]');
 assert.equal(await page.getByTestId('workflow-name').inputValue(),'Invoice Aging Report');
 const permission=await page.evaluate(async()=>{const r=await fetch('/api/code/permission');if(!r.ok)throw Error('permission '+r.status);return r.json()});
 assert.equal(permission.allowed,false);
 assert.match(permission.reason,paid?/Dedicated JavaScript Runner/:/paid Usage Plan/);
 if(!paid){assert.equal(permission.planId,'free');assert.equal(permission.dailyLimit,100);}
 const response=page.waitForResponse(r=>r.url().endsWith('/api/code/execute')&&r.request().method()==='POST');
 await page.getByTestId('workflow-test').click();
 const result=await response;
 assert.equal(result.status(),200);
 assert.deepEqual((await result.json()).items,[{json:{invoice:'INV-20',daysOverdue:18,balance:200}}]);
 await page.getByText(/Executed 3 steps in/).waitFor({timeout:15000});
 console.log('Browser '+(paid?'paid':'Free')+' member Test Workflow, remote runner disabled, balance 200: PASS');
 await page.close();
 }
}finally{await browser.close()}
