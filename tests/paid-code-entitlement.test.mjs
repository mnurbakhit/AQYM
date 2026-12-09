import test from 'node:test';
import assert from 'node:assert/strict';
import {paidCodeEntitlement} from '../serverPaidCodeEntitlement.ts';
const now=Date.parse('2026-12-09T00:00:00Z');
const iso=n=>new Date(now+n).toISOString();
const fixture=()=>({id:'o',user_id:'u',mode:'live',status:'paid',plan_id:'starter',amount_minor:1900,paid_at:iso(-1000),data:{id:'o',userId:'u',mode:'live',gateway:'stripe',paymentId:'pi_verified',paidAt:iso(-1000),accessStartsAt:iso(-500),accessExpiresAt:iso(1000),amountCents:1900,plan:{id:'starter',monthlyPriceUsd:19,limits:{dailyExecutionsLimit:1000}}}});
test('paid live plan grants automatically and expiry/renewal uses purchased interval',()=>{
 const row=fixture();
 assert.equal(paidCodeEntitlement([row],'u',now).dailyLimit,1000);
 assert.equal(paidCodeEntitlement([row],'u',now+1000),null);
 const renewal=fixture();renewal.data.accessStartsAt=iso(1000);renewal.data.accessExpiresAt=iso(2000);
 assert.equal(paidCodeEntitlement([row,renewal],'u',now+1000).dailyLimit,1000);
});
test('reject spoofed, unpaid, test, refunded, revoked, free, workspace and foreign orders',()=>{
 const mutations=[
 r=>r.status='pending',r=>r.status='refunded',r=>r.code_revoked_at=iso(0),r=>r.mode='test',
 r=>r.data.mode='test',r=>r.user_id='other',r=>r.data.userId='other',r=>r.data.connectionId='merchant',
 r=>delete r.data.paymentId,r=>delete r.data.paidAt,r=>r.paid_at=null,r=>r.amount_minor=1,
 r=>r.data.plan.monthlyPriceUsd=0,r=>r.data.plan.id='free',r=>r.data.accessStartsAt='invalid',
 r=>r.data.accessStartsAt=iso(100),r=>r.data.accessExpiresAt=iso(-1),r=>r.data.gateway='custom'
 ];
 for(const mutate of mutations){const row=fixture();mutate(row);assert.equal(paidCodeEntitlement([row],'u',now),null);}
});
