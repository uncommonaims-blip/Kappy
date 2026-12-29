import test from 'node:test';
import assert from 'node:assert/strict';
import {handle} from '../supabase/functions/kappy-email/handler.js';

const id='11111111-2222-3333-4444-555555555555';
const settings={KAPPY_GMAIL_ADDRESS:'kappy@example.test',KAPPY_GMAIL_APP_PASSWORD:'abcd efgh ijkl mnop',SUPABASE_URL:'https://db.example.test',SUPABASE_SERVICE_ROLE_KEY:'service'};
const mail={to:'cara@example.test',subject:'Can you take a shift?',line:'Your team has an open shift.'};
function setup({claim=()=>Response.json(mail),gmail=[null],env=settings}={}){
 const calls=[],emails=[],logins=[],results=[...gmail];
 const send=async(url,options)=>{calls.push({name:url.split('/').at(-1),body:JSON.parse(options.body)});return url.endsWith('kappy_claim_email')?claim():new Response(null,{status:204})};
 const mailer=auth=>{logins.push(auth);return {sendMail:async m=>{emails.push(m);const e=results.shift();if(e)throw Object.assign(Error('refused'),e)}}};
 const run=(headers={'x-kappy-key':'shared'},body={id})=>handle(new Request('https://fn.example.test',{method:'POST',headers,body:JSON.stringify(body)}),name=>env[name],mailer,send);
 return {calls,emails,logins,run};
}

test('sends one plain email with only a link to the app',async()=>{
 const t=setup();assert.deepEqual(await (await t.run()).json(),{sent:true});
 assert.equal(t.emails.length,1);
 const [m]=t.emails;
 assert.equal(m.to,'cara@example.test');assert.equal(m.subject,'Can you take a shift?');
 assert.deepEqual(m.from,{name:'Kappy',address:'kappy@example.test'});
 assert.deepEqual(m.text.match(/https?:\S+/g),['https://uncommonaims-blip.github.io/Kappy/']);
 assert.match(m.text,/To stop these emails/);
 assert.deepEqual(t.calls,[{name:'kappy_claim_email',body:{p_notification:id,p_key:'shared'}},{name:'kappy_finish_email',body:{p_notification:id,p_sent:true}}]);
});
test('accepts the app password with the spaces Google shows',async()=>{const t=setup();await t.run();assert.equal(t.logins[0].pass,'abcdefghijklmnop')});
test('refuses callers without a key, or with one the database rejects',async()=>{
 const none=setup();assert.equal((await none.run({})).status,401);assert.equal(none.calls.length,0);
 const wrong=setup({claim:()=>Response.json({message:'Unauthorized'},{status:403})});assert.equal((await wrong.run()).status,401);assert.equal(wrong.emails.length,0);
});
test('does nothing until every setting is present',async()=>{
 for(const missing of Object.keys(settings)){const t=setup({env:{...settings,[missing]:undefined}});assert.equal((await t.run()).status,503);assert.equal(t.calls.length,0)}
});
test('sends nothing when the database says there is nobody to email',async()=>{
 const t=setup({claim:()=>Response.json(null)});assert.deepEqual(await (await t.run()).json(),{sent:false});assert.equal(t.emails.length,0);
});
test('tries again only when it never reached Gmail',async()=>{
 const t=setup({gmail:[{code:'ETIMEDOUT',command:'CONN'},null]});assert.equal((await t.run()).status,200);assert.equal(t.emails.length,2);
 const unsure=setup({gmail:[{code:'ETIMEDOUT',command:'DATA'},null]});assert.equal((await unsure.run()).status,502);assert.equal(unsure.emails.length,1);
});
test('records a refused email as failed without leaking the password',async()=>{
 const t=setup({gmail:[{code:'EAUTH',responseCode:535,command:'AUTH PLAIN'}]});const r=await t.run();
 assert.equal(r.status,502);assert.deepEqual(await r.json(),{error:'Gmail refused or did not answer',code:535});
 assert.deepEqual(t.calls.at(-1).body,{p_notification:id,p_sent:false});
});
test('rejects a malformed notice id',async()=>{const t=setup();assert.equal((await t.run(undefined,{id:'x'})).status,400);assert.equal(t.calls.length,0)});
