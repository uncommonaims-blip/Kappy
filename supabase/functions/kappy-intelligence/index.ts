// Disabled by default. Synthetic test mode only; never fetch care records.
const cors={"Access-Control-Allow-Origin":"https://uncommonaims-blip.github.io","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store"};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:cors});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(req.method!=="POST")return reply({error:"Method not allowed"},405);
 const auth=req.headers.get("authorization")||"";
 if(!auth.startsWith("Bearer "))return reply({error:"Unauthorized"},401);
 const userResponse=await fetch(Deno.env.get("SUPABASE_URL")+"/auth/v1/user",{headers:{Authorization:auth,apikey:Deno.env.get("SUPABASE_ANON_KEY")||""}});
 if(!userResponse.ok)return reply({error:"Unauthorized"},401);
 const user=await userResponse.json();
 if(Deno.env.get("KAPPY_AI_ENABLED")!=="true"||!Deno.env.get("KAPPY_AI_TEST_USER")||user.id!==Deno.env.get("KAPPY_AI_TEST_USER"))return reply({error:"AI pilot disabled"},403);
 const key=Deno.env.get("KAPPY_AI_KEY"),model=Deno.env.get("KAPPY_AI_MODEL");
 if(!key||model!=="gpt-4.1-mini")return reply({error:"Provider not configured"},503);
 // Only fixed synthetic examples until privacy and durable quota controls are reviewed.
 const body=await req.json().catch(()=>null);
 if(body?.action!=="synthetic_coach_test")return reply({error:"Only synthetic tests supported"},400);
 const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!service)return reply({error:"Quota unavailable"},503);
 const quota=await fetch(Deno.env.get("SUPABASE_URL")+"/rest/v1/rpc/kappy_reserve_ai_pilot",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:"{}"}).catch(()=>null);
 if(!quota?.ok)return reply({error:"Quota unavailable"},503);
 if(await quota.json()!==true)return reply({error:"Pilot request limit reached"},429);
 const example="You never listen to anyone. Could we agree on a consistent handover checklist?";
 try{
 const response=await fetch("https://api.openai.com/v1/chat/completions",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({model,messages:[{role:"system",content:"Offer concise private communication coaching. Preserve legitimate concerns, avoid judgments, suggest observable facts and actionable requests. Never decide truth or discipline."},{role:"user",content:example}],max_completion_tokens:300}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)return reply({error:"Provider request failed"},502);
 const result=await response.json();return reply({coaching:result.choices?.[0]?.message?.content||"",synthetic:true});
 }catch{return reply({error:"Provider unavailable"},502)}
});
