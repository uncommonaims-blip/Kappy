// The billing emails. The database says who is due one and supplies the week's records.
import {weeklyStatement} from '../_shared/weekly-statement.js';
import {weekText} from './weekly-pdf.js';
import {careRecords} from './care-documents.js';
// The financial manager needs hours and amounts, not a caregiver's reasons, which can mention someone's health.
const withoutNotes=s=>({...s,lines:s.lines.map(l=>({...l,description:!l.scheduled&&!l.start.includes('T')?l.description.split(' ')[0]:l.description==='Scheduled shift'?l.description:'Hours changed'}))});
const wording=(job,week)=>{
 const by=job.deadline&&new Date(job.deadline).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'long',month:'short',day:'numeric',hour:'numeric'})+' Eastern';
 const attached='The billing for '+job.team+', '+week+', is attached as a PDF.\n\n',
  why='\n\nYou get this because '+job.team+' chose you as its financial manager. If that is a mistake, please reply to this email.';
 if(job.kind==='approved')return ['Approved: Kappy billing, '+week,attached+'This week is approved.'+(job.replaces?' It replaces the unreviewed version you were sent earlier.':'')+why];
 if(job.kind==='unreviewed')return ['Not reviewed: Kappy billing, '+week,attached+'The Care Steward has not reviewed or approved it. Kappy sent it because the time to approve it ran out, so please check it before paying.'+why];
 if(job.kind==='caregivers')return ['Care team week, '+week,'The week for '+job.team+' is attached as a PDF: shifts, hours, pay and care notes. It is private, so please do not forward it.\n\n'+job.app+'\n\nTo stop these emails, open Messages in Kappy, then the ⋯ menu, then My message notifications.'];
 if(job.kind==='guardian')return ['Status update, '+week,'The weekly status update for '+job.team+' is attached as a PDF.\n\nYou get this because '+job.team+' listed you as the guardian. If that is a mistake, please reply to this email.'];
 if(job.kind==='reminder'){
  return ['Final reminder: approve billing by '+by,'The billing for '+job.team+', '+week+', is not approved yet. It is attached as a PDF.\n\nIf no Care Steward approves it by '+by+', Kappy will send it to your financial manager marked as not reviewed. To approve it, open My Hours in Kappy.\n\n'+job.app];
 }
 return ['Kappy billing, '+week,'The billing summary for '+job.team+', '+week+', is attached as a PDF.\n\n'+
  (job.approved_at?'This week is approved.':'This week is not approved yet, so its totals can still change.'+(by?' If no Care Steward approves it by '+by+', it goes to your financial manager marked as not reviewed.':''))+'\n\n'+job.app+'\n\nTo stop these emails, open My Hours in Kappy and tap Stop Monday emails.'];
};
export async function sendWeeklyBilling({key,rpc,deliver,makePdf,app,reply}){
 const claimed=await rpc('kappy_claim_billing_emails',{p_key:key}).catch(()=>null);
 if(claimed?.status===401||claimed?.status===403)return reply({error:'Unauthorized'},401);
 if(!claimed?.ok)return reply({error:'Billing unavailable'},502);
 let sent=0,failed=0;
 for(const job of await claimed.json()){
  let ok=false,mailing=false;
  try{
   const names=job.names,name=id=>names[id]||(id==='unknown'?'nobody':'Former member'),start=new Date(job.start).toISOString(),end=new Date(job.end).toISOString();
   const finance=job.kind==='approved'||job.kind==='unreviewed',made=weeklyStatement({...job,start,end,name}),full=job.snapshot||made.statement,statement=finance?withoutNotes(full):full,week=weekText(start,end);
   const warnings=made.warnings.map(w=>w.replace(' above.','.'));
   const pdf=await makePdf({kind:job.kind,team:job.team,statement,approved:job.approved_at,unreviewed:job.kind==='unreviewed',warnings,checks:job.checks.map(c=>({...c,worker:name(c.worker_id)})),
    ...(job.events&&{...careRecords(job.events,name),coming:job.coming.map(s=>({...s,worker:s.worker_id&&name(s.worker_id)}))})});
   // The amounts stay in the PDF, so they never show in a phone's email preview.
   const [subject,text]=wording({...job,app},week);
   mailing=true;await deliver({to:job.to,subject,text,
    attachments:[{filename:({caregivers:'Kappy-care-team',guardian:'Kappy-status-update'}[job.kind]||'Kappy-billing')+'-week-ending-'+new Date(Date.parse(end)-43200000).toISOString().slice(0,10)+'.pdf',content:pdf,contentType:'application/pdf'}]});
   ok=true;
  }catch(e){
   // Tried again next hour, unless Gmail went quiet after taking the message: then it may have been sent.
   if(mailing&&!e?.responseCode&&e?.command!=='CONN'&&e?.code!=='EAUTH')ok=null;
   console.error('Weekly billing email failed',e?.responseCode??e?.code??e?.name);
  }
  ok?sent++:failed++;
  await rpc('kappy_finish_billing_email',{p_team:job.team_id,p_kind:job.kind,p_to:job.to,p_end:job.end,p_sent:ok}).catch(()=>null);
 }
 return reply({sent,failed},failed?502:200);
}
