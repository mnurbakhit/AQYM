/** Extract only known verified-provider reversal identifiers. No network requests or trust in browser data.
 * Unknown/unsupported payload shapes are left for operator review.
 */
export function stripeBlockedPayment(event: any):string|null{
 if(event?.livemode!==true)return null;
 const obj=event.data?.object;
 if(!obj)return null;
 if(event.type==='charge.refunded'&&Number(obj.amount_refunded)>0 ||
    event.type==='charge.dispute.created' ||
    (['refund.created','refund.updated'].includes(event.type)&&obj.status==='succeeded')){
   const id=typeof obj.payment_intent==='string'?obj.payment_intent:obj.payment_intent?.id;
   return typeof id==='string'&&/^pi_[A-Za-z0-9_]{1,200}$/.test(id)?id:null;
 }
 return null;
}
export function paypalBlockedPayment(event:any):string|null{
 const resource=event?.resource;
 if(!resource||!['PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED'].includes(event.event_type))return null;
 let id=resource.supplementary_data?.related_ids?.capture_id;
 if(!id&&event.event_type==='PAYMENT.CAPTURE.REVERSED')id=resource.id;
 if(!id&&Array.isArray(resource.links)){
   for(const link of resource.links){
     if(link?.rel!=='up'||typeof link.href!=='string')continue;
     try{const url=new URL(link.href);
       if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&['api-m.paypal.com','api.paypal.com'].includes(url.hostname)){
         const match=url.pathname.match(/^\/v2\/payments\/captures\/([A-Za-z0-9]{1,64})$/);
         if(match){id=match[1];break;}
       }
     }catch{}
   }
 }
 return typeof id==='string'&&/^[A-Za-z0-9]{1,64}$/.test(id)?id:null;
}
