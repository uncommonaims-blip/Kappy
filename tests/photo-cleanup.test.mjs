import test from 'node:test';
import assert from 'node:assert/strict';
import {clearPhotos} from '../supabase/functions/kappy-photo-cleanup/handler.js';
const env=n=>({SUPABASE_URL:'https://db.example.test',SUPABASE_SERVICE_ROLE_KEY:'service'})[n];
function run({paths=['t/p/1.jpg'],list=200,drop=200,headers={'x-kappy-key':'k'}}={}){
 const calls=[],send=async(url,o)=>{calls.push([o.method,url.split('.test')[1],JSON.parse(o.body)]);if(url.endsWith('_to_clear'))return Response.json(list===200?paths:{},{status:list});return new Response('{}',{status:o.method==='DELETE'?drop:200})};
 return clearPhotos(new Request('https://fn.example.test',{method:'POST',headers}),env,send).then(async r=>({status:r.status,body:await r.json(),calls}));
}
test('deletes only what the database lists, then updates the entries',async()=>{
 const r=await run();assert.deepEqual(r.body,{cleared:1});
 assert.deepEqual(r.calls,[['POST','/rest/v1/rpc/kappy_photos_to_clear',{p_key:'k'}],['DELETE','/storage/v1/object/kappy-meal-photos',{prefixes:['t/p/1.jpg']}],['POST','/rest/v1/rpc/kappy_photos_cleared',{p_key:'k'}]]);
});
test('an empty list deletes nothing',async()=>{const r=await run({paths:[]});assert.equal(r.calls.filter(c=>c[0]==='DELETE').length,0)});
test('without the right key nothing is deleted',async()=>{
 assert.equal((await run({headers:{}})).calls.length,0);const r=await run({list:403});assert.equal(r.status,401);assert.equal(r.calls.length,1);
});
test('a failed delete leaves the entries alone',async()=>{const r=await run({drop:500});assert.equal(r.status,502);assert.equal(r.calls.length,2)});
