// A fixed server-owned calculation, NOT a JavaScript interpreter or a general code allowlist.
// The exact source is the existing Invoice Aging Report template. No user code is evaluated.
export const INVOICE_BALANCE_SOURCE = 'return items.map(({ json }) => ({ json: { invoice: json.invoice, daysOverdue: json.daysOverdue, balance: Number(json.total) - Number(json.paid) } }));';
export function isInvoiceBalanceRecipe(code:unknown):boolean {
  return typeof code==='string' && code===INVOICE_BALANCE_SOURCE;
}
function record(x:unknown):x is Record<string,unknown>{
  return x!==null && typeof x==='object' && !Array.isArray(x) && Object.getPrototypeOf(x)===Object.prototype;
}
function numberField(x:unknown):number{
  if(typeof x!=='number' && (typeof x!=='string'||x.length>64||!x.trim()))throw Error('Invalid invoice amount');
  const n=Number(x);
  if(!Number.isFinite(n))throw Error('Invalid invoice amount');
  return n;
}
export function calculateInvoiceBalance(items:unknown):unknown[]{
  if(!Array.isArray(items)||items.length>1000)throw Error('Invoice test accepts at most 1000 items');
  if(Buffer.byteLength(JSON.stringify(items))>1048576)throw Error('Invoice input exceeds 1 MiB');
  return items.map(item=>{
    if(!record(item)||!Object.hasOwn(item,'json')||!record(item.json))throw Error('Invalid invoice item');
    const j=item.json;
    if(!['invoice','daysOverdue','total','paid'].every(k=>Object.hasOwn(j,k)))throw Error('Missing invoice fields');
    if(typeof j.invoice!=='string'||j.invoice.length>256)throw Error('Invalid invoice identifier');
    numberField(j.daysOverdue);
    const balance=numberField(j.total)-numberField(j.paid);
    if(!Number.isFinite(balance))throw Error('Invalid invoice balance');
    return {json:{invoice:j.invoice,daysOverdue:j.daysOverdue,balance}};
  });
}
