// Sends one alert email. The database calls this with a notice id and a key that only the database knows.
export const APP='https://uncommonaims-blip.github.io/Kappy/';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
// makeMailer({user,pass}) returns something with sendMail({from,to,subject,text}).
export async function handle(req,env,makeMailer,send=fetch){
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 const user=env('KAPPY_GMAIL_ADDRESS')?.trim(),pass=env('KAPPY_GMAIL_APP_PASSWORD')?.replace(/\s/g,''),url=env('SUPABASE_URL'),service=env('SUPABASE_SERVICE_ROLE_KEY');
 if(!user||!pass||!url||!service)return reply({error:'Email is not set up'},503);
 const key=req.headers.get('x-kappy-key');
 if(!key)return reply({error:'Unauthorized'},401);
 const id=(await req.json().catch(()=>null))?.id;
 if(typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id))return reply({error:'Notice id required'},400);
 const rpc=(name,body)=>send(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const claimed=await rpc('kappy_claim_email',{p_notification:id,p_key:key}).catch(()=>null);
 if(claimed?.status===401||claimed?.status===403)return reply({error:'Unauthorized'},401);
 if(!claimed?.ok)return reply({error:'Notice unavailable'},502);
 const mail=await claimed.json();
 if(!mail)return reply({sent:false});
 const text=mail.line+'\n\n'+APP+'\n\nTo stop these emails, open Messages in Kappy, then the ⋯ menu, then My message notifications.';
 const mailer=makeMailer({user,pass});
 const post=()=>mailer.sendMail({from:{name:'Kappy',address:user},to:mail.to,subject:mail.subject,text});
 let sent=false,code=null;
 try{
  // Only a failure to connect is tried again; after that the email may already have gone out.
  await post().catch(e=>{if(e?.command==='CONN')return post();throw e});
  sent=true;
 }catch(e){code=e?.responseCode??e?.code??null}
 await rpc('kappy_finish_email',{p_notification:id,p_sent:sent}).catch(()=>null);
 return sent?reply({sent}):reply({error:'Gmail refused or did not answer',code},502);
}
