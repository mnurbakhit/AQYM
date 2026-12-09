import test from 'node:test';import assert from 'node:assert/strict';
import {stripeBlockedPayment,paypalBlockedPayment} from '../serverPaidPaymentEvents.ts';
test('Stripe live refunds and disputes only',()=>{
 const event={livemode:true,type:'charge.refunded',data:{object:{payment_intent:'pi_paid',amount_refunded:100}}};
 assert.equal(stripeBlockedPayment(event),'pi_paid');assert.equal(stripeBlockedPayment({...event,livemode:false}),null);
 assert.equal(stripeBlockedPayment({...event,type:'charge.succeeded'}),null);
 assert.equal(stripeBlockedPayment({...event,data:{object:{payment_intent:'pi_paid',amount_refunded:0}}}),null);
 assert.equal(stripeBlockedPayment({...event,type:'charge.dispute.created'}),'pi_paid');
});
test('PayPal reversal identifier only; unknown URLs never fetched or accepted',()=>{
 const event={event_type:'PAYMENT.CAPTURE.REFUNDED',resource:{links:[{rel:'up',href:'https://api-m.paypal.com/v2/payments/captures/ABC123'}]}};
 assert.equal(paypalBlockedPayment(event),'ABC123');
 assert.equal(paypalBlockedPayment({...event,event_type:'PAYMENT.CAPTURE.COMPLETED'}),null);
 assert.equal(paypalBlockedPayment({event_type:event.event_type,resource:{links:[{rel:'up',href:'https://evil.invalid/v2/payments/captures/ABC123'}]}}),null);
 assert.equal(paypalBlockedPayment({event_type:'PAYMENT.CAPTURE.REVERSED',resource:{id:'ABC123'}}),'ABC123');
});
