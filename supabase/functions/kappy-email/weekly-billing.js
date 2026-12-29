// The Monday billing email. The database says who is due one and supplies the week's records.
import {weeklyStatement} from '../_shared/weekly-statement.js';
import {weekText} from './weekly-pdf.js';
export async function sendWeeklyBilling({key,rpc,deliver,makePdf,app,reply}){
 const claimed=await rpc('kappy_claim_billing_emails',{p_key:key}).catch(()=>null);
 if(claimed?.status===401||claimed?.status===403)return reply({error:'Unauthorized'},401);
 if(!claimed?.ok)return reply({error:'Billing unavailable'},502);
 let sent=0,failed=0;
 for(const job of await claimed.json()){
  let ok=false,mailing=false;
  try{
   const names=job.names,name=id=>names[id]||(id==='unknown'?'nobody':'Former member'),start=new Date(job.start).toISOString(),end=new Date(job.end).toISOString();
   const made=weeklyStatement({...job,start,end,name}),statement=job.snapshot||made.statement,week=weekText(start,end);
   const warnings=made.warnings.map(w=>w.replace(' above.','.'));
   const pdf=await makePdf({team:job.team,statement,approved:job.approved_at,warnings,checks:job.checks.map(c=>({...c,worker:name(c.worker_id)}))});
   // The amounts stay in the PDF, so they never show in a phone's email preview.
   mailing=true;await deliver({to:job.to,subject:'Kappy billing, '+week,text:'The billing summary for '+job.team+', '+week+', is attached as a PDF.\n\n'+
    (job.approved_at?'This week is approved.':'This week is not approved yet, so its totals can still change.')+'\n\n'+app+
    '\n\nTo stop these emails, open My Hours in Kappy and tap Stop Monday emails.',
    attachments:[{filename:'Kappy-billing-week-ending-'+new Date(Date.parse(end)-43200000).toISOString().slice(0,10)+'.pdf',content:pdf,contentType:'application/pdf'}]});
   ok=true;
  }catch(e){
   // Tried again next hour, unless Gmail went quiet after taking the message: then it may have been sent.
   if(mailing&&!e?.responseCode&&e?.command!=='CONN'&&e?.code!=='EAUTH')ok=null;
   console.error('Weekly billing email failed',e?.responseCode??e?.code??e?.name);
  }
  ok?sent++:failed++;
  await rpc('kappy_finish_billing_email',{p_team:job.team_id,p_user:job.user_id,p_end:job.end,p_sent:ok}).catch(()=>null);
 }
 return reply({sent,failed},failed?502:200);
}
