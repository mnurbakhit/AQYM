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
 assert.match(permission.reason,/Dedicated JavaScript Runner/);
 if(!paid){assert.equal(permission.planId,'free');assert.equal(permission.dailyLimit,100);}
 if(paid){
  const nodes=page.getByTestId('canvas-node');
  const count=await nodes.count();
  assert.ok(count>=3);
  const search=page.getByRole('textbox',{name:'Find workflow node'});
  await search.fill('code');
  await page.getByTestId('canvas-search-result').first().click();
  await page.getByRole('button',{name:'Copy',exact:true}).click();
  await page.getByRole('button',{name:'Paste (1)',exact:true}).click();
  await page.waitForFunction(n=>document.querySelectorAll('[data-testid=canvas-node]').length===n,count+1);
  await page.getByRole('button',{name:'Undo graph edit'}).click();
  await page.waitForFunction(n=>document.querySelectorAll('[data-testid=canvas-node]').length===n,count);
  await page.getByRole('button',{name:'Redo graph edit'}).click();
  await page.waitForFunction(n=>document.querySelectorAll('[data-testid=canvas-node]').length===n,count+1);
  await page.getByRole('button',{name:'Undo graph edit'}).click();
  await page.waitForFunction(n=>document.querySelectorAll('[data-testid=canvas-node]').length===n,count);
  await search.fill('code');
  await page.getByTestId('canvas-search-result').first().click();
  await page.locator('[data-testid="canvas-node"][data-node-type="code"]').first().dblclick();
  const plain=page.getByRole('textbox',{name:'JavaScript source'});
  const original=await plain.inputValue();
  const editorMode=page.getByRole('combobox',{name:'JavaScript editor mode'});
  assert.equal(await editorMode.inputValue(),'default');
  assert.equal(await page.getByTestId('monaco-js-editor').count(),0);
  await editorMode.selectOption('monaco');
  await page.getByTestId('monaco-js-editor').locator('.monaco-editor').waitFor({timeout:20000});
  await editorMode.selectOption('default');
  assert.equal(await plain.inputValue(),original);
  await page.getByRole('button',{name:'Close inspector'}).click();
  console.log('Browser editor search, graph copy/paste, undo/redo, local Monaco load and code retention: PASS');
 }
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
