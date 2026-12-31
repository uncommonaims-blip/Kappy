// Deletes the meal photos the database lists, and nothing else. The database decides what is old enough and already reported.
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function clearPhotos(req,env,send=fetch){
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 const key=req.headers.get('x-kappy-key'),url=env('SUPABASE_URL'),service=env('SUPABASE_SERVICE_ROLE_KEY');
 if(!key)return reply({error:'Unauthorized'},401);
 const headers={apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'};
 const rpc=name=>send(url+'/rest/v1/rpc/'+name,{method:'POST',headers,body:JSON.stringify({p_key:key})});
 const listed=await rpc('kappy_photos_to_clear').catch(()=>null);
 if(listed?.status===401||listed?.status===403)return reply({error:'Unauthorized'},401);
 if(!listed?.ok)return reply({error:'List unavailable'},502);
 const paths=await listed.json();
 if(paths.length){
  const gone=await send(url+'/storage/v1/object/kappy-meal-photos',{method:'DELETE',headers,body:JSON.stringify({prefixes:paths})}).catch(()=>null);
  if(!gone?.ok)return reply({error:'Not deleted'},502);
 }
 // Also tidies up after an earlier run that stopped halfway.
 const tidied=await rpc('kappy_photos_cleared').catch(()=>null);
 return tidied?.ok?reply({cleared:paths.length}):reply({error:'Entries not updated',cleared:paths.length},502);
}
