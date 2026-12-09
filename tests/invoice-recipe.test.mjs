import test from 'node:test';
import assert from 'node:assert/strict';
import {INVOICE_BALANCE_SOURCE,isInvoiceBalanceRecipe,calculateInvoiceBalance} from '../serverInvoiceRecipe.ts';
import fs from 'node:fs';
test('exact shipped invoice template maps to bounded server-owned calculation',()=>{
 const template=fs.readFileSync(new URL('../src/data/starterWorkflows.ts',import.meta.url),'utf8');
 assert.ok(template.includes(INVOICE_BALANCE_SOURCE));
 assert.equal(isInvoiceBalanceRecipe(INVOICE_BALANCE_SOURCE),true);
 for(const source of [INVOICE_BALANCE_SOURCE+' ',INVOICE_BALANCE_SOURCE+';process.exit()', 'while(true){}',null,{code:INVOICE_BALANCE_SOURCE}])assert.equal(isInvoiceBalanceRecipe(source),false);
 assert.deepEqual(calculateInvoiceBalance([{json:{invoice:'INV-20',daysOverdue:18,total:300,paid:100}}]),[{json:{invoice:'INV-20',daysOverdue:18,balance:200}}]);
 assert.deepEqual(calculateInvoiceBalance([{json:{invoice:'INV-21',daysOverdue:'3',total:'140',paid:'10'}}]),[{json:{invoice:'INV-21',daysOverdue:'3',balance:130}}]);
});
test('invalid, excessive and nonprimitive inputs rejected',()=>{
 const j={invoice:'A',daysOverdue:1,total:2,paid:1};
 for(const json of [{...j,total:{}},{...j,paid:'Infinity'},{...j,invoice:'x'.repeat(257)},{...j,paid:null},{...j,total:'1e309'},{...j,extra:'x'.repeat(1048577)}])assert.throws(()=>calculateInvoiceBalance([{json}]));
 assert.throws(()=>calculateInvoiceBalance(Array.from({length:1001},()=>({json:j}))));
 assert.throws(()=>calculateInvoiceBalance([{json:JSON.parse('{"__proto__":{"invoice":"A"},"total":2,"paid":1,"daysOverdue":1}')}]))
});
