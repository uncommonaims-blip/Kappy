import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {writeFileSync} from 'node:fs';
import * as lib from 'pdf-lib';
import {handle} from '../supabase/functions/kappy-email/handler.js';
import {byPerson} from '../supabase/functions/kappy-email/weekly-pdf.js';
import {documentPdf} from '../supabase/functions/kappy-email/care-documents.js';
import {weeklyStatement} from '../supabase/functions/_shared/weekly-statement.js';

// The words on the pages, in the order they were drawn.
const words=bytes=>{const s=Buffer.from(bytes).toString('latin1');let out='';
 for(const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)){let t;try{t=inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')}catch{continue}for(const h of t.matchAll(/<([0-9A-F]*)> Tj/g))out+=Buffer.from(h[1],'hex').toString('latin1')+'\n'}return out};
const shift=(id,assigned_to,starts_at,ends_at)=>({id,assigned_to,starts_at,ends_at});
// As the database returns it. Everyone here is made up.
const job=()=>({team_id:'t',kind:'summary',to:'ann@example.test',team:'Maple House',start:'2026-12-21T05:00:00+00:00',end:'2026-12-28T05:00:00+00:00',snapshot:null,approved_at:null,
 names:{ann:'Ann',ben:'Ben Ortiz',cara:'Cara Lind'},rates:[{user_id:'ben',rate:25},{user_id:'cara',rate:26.5}],
 shifts:[shift('a','ben','2026-12-21T13:00:00+00:00','2026-12-22T01:00:00+00:00'),shift('b','cara','2026-12-22T02:00:00+00:00','2026-12-22T14:00:00+00:00'),shift('c','ben','2026-12-28T01:00:00+00:00','2026-12-28T13:00:00+00:00')],
 reported:[{shift_id:'a',status:'approved',actual_start:'2026-12-21T13:00:00+00:00',actual_end:'2026-12-22T02:00:00+00:00',reason:'Stayed late for the doctor'}],
 expenses:[{worker_id:'ben',spent_on:'2026-12-22',description:'Groceries',amount:40.25}],
 extraWork:[{worker_id:'cara',work_date:'2026-12-23',category:'errand',hours:2,hourly_rate:26.5,notes:'Pharmacy',status:'approved'},{worker_id:'ben',work_date:'2026-12-24',category:'errand',hours:1,hourly_rate:25,notes:'',status:'pending'}],
 checks:[{worker_id:'ben',number:'104',amount:300,written:'2026-12-21',received:null}]});
const settings={KAPPY_GMAIL_ADDRESS:'kappy@example.test',KAPPY_GMAIL_APP_PASSWORD:'x',SUPABASE_URL:'https://db.example.test',SUPABASE_SERVICE_ROLE_KEY:'service'};
async function run({jobs=[job()],status=200,gmail=[],makePdf=s=>documentPdf(lib,s)}={}){
 const calls=[],emails=[];
 const send=async(url,o)=>{const name=url.split('/').at(-1);calls.push([name,JSON.parse(o.body)]);return name==='kappy_claim_billing_emails'?Response.json(jobs,{status}):new Response(null,{status:204})};
 const response=await handle(new Request('https://fn.example.test',{method:'POST',headers:{'x-kappy-key':'shared'},body:'{"weekly":true}'}),n=>settings[n],()=>({sendMail:async m=>{emails.push(m);const e=gmail.shift();if(e)throw Object.assign(Error('refused'),e)}}),send,makePdf);
 return {response,calls,emails,finished:calls.filter(c=>c[0]==='kappy_finish_billing_email').map(c=>c[1].p_sent)};
}

test('emails last week as a PDF whose totals add up',async()=>{
 const {response,emails,finished}=await run();
 assert.deepEqual(await response.json(),{sent:1,failed:0});assert.deepEqual(finished,[true]);
 const [m]=emails;assert.equal(m.to,'ann@example.test');assert.equal(m.subject,'Kappy billing, Mon, Dec 21 to Sun, Dec 27, 2026');
 assert.match(m.text,/not approved yet/);assert.doesNotMatch(m.text+m.subject,/\$|Ben/,'amounts and caregivers stay in the PDF');
 const [file]=m.attachments;assert.equal(file.filename,'Kappy-billing-week-ending-2026-12-27.pdf');
 if(process.env.SAMPLE)writeFileSync(process.env.SAMPLE,file.content);
 const t=words(file.content);
 // Ben: 13 + 4 hours at $25. Cara: 12 + 2 hours at $26.50. Hours after Sunday midnight wait for next week.
 assert.match(t,/Pay\n\$796\.00\nExpenses\n\$40\.25\nTotal\n\$836\.25\n/);
 assert.match(t,/Ben Ortiz\n17\.00\n\$425\.00\n\$40\.25\n\$465\.25\n/);
 assert.match(t,/Only the hours in this week are counted/);assert.match(t,/- Extra work is waiting for approval\.\n/);
 assert.match(t,/#104/);assert.doesNotMatch(t,/undefined|NaN|\d{4}-\d\d-\d\d/);
});
test('letters the PDF cannot draw never stop the email',async()=>{
 const j=job();j.names.cara='Jiří Nováková 🌼';
 const {emails}=await run({jobs:[j]});assert.ok(words(emails[0].attachments[0].content).includes('Jir\xed Nov\xe1kov\xe1 ?'));
});
test('an approved week uses the approved figures, not later changes',async()=>{
 const j=job();j.approved_at='2026-12-28T06:00:00+00:00';
 j.snapshot={start:j.start,end:j.end,lines:[{worker:'Ben Ortiz',scheduled:12,actual:12,rate:25,amount:300,description:'Scheduled shift',start:'2026-12-21T13:00:00Z',end:'2026-12-22T01:00:00Z'}],expenses:[]};
 const {emails}=await run({jobs:[j]}),t=words(emails[0].attachments[0].content);
 assert.match(emails[0].text,/This week is approved/);assert.match(t,/Total\n\$300\.00/);assert.match(t,/Approved Mon, Dec 28/);assert.doesNotMatch(t,/To settle/);
});
test('an empty week still arrives and says so',async()=>{
 const {emails}=await run({jobs:[{...job(),shifts:[],reported:[],expenses:[],extraWork:[],checks:[]}]});
 assert.match(words(emails[0].attachments[0].content),/No shifts, extra work or expenses were recorded/);
});
test('a busy week runs onto more pages without losing a line',async()=>{
 const j=job();j.expenses=Array.from({length:90},(_,i)=>({worker_id:'ben',spent_on:'2026-12-22',description:'Item '+i+' '+'long words '.repeat(i%9)+'x'.repeat(i===50?200:0),amount:1}));
 const {emails}=await run({jobs:[j]}),bytes=emails[0].attachments[0].content,t=words(bytes);
 for(let i=0;i<90;i++)assert.ok(new RegExp('Item '+i+'\\b').test(t),'item '+i);
 assert.ok((await lib.PDFDocument.load(bytes)).getPageCount()>2);assert.match(t,/Page 1 of \d/);
});
test('one failed email does not stop the next, and only clear failures are tried again',async()=>{
 const jobs=[job(),{...job(),to:'bo@example.test'},{...job(),to:'cy@example.test'}];
 const r=await run({jobs,gmail:[{responseCode:550},{code:'ETIMEDOUT',command:'DATA'}]});
 assert.deepEqual(r.finished,[false,null,true]);assert.equal(r.response.status,502);
 const broken=await run({makePdf:async()=>{throw Error('no')}});assert.deepEqual(broken.finished,[false]);assert.equal(broken.emails.length,0);
});
test('sends nothing when the key is wrong or nobody is due',async()=>{
 const wrong=await run({status:403});assert.equal(wrong.response.status,401);assert.equal(wrong.emails.length,0);
 assert.equal((await run({jobs:[]})).emails.length,0);
});
test('each person\'s figures add up to the statement',()=>{
 const j=job(),{statement}=weeklyStatement({...j,name:id=>j.names[id]}),people=byPerson(statement);
 assert.equal(people.reduce((n,p)=>n+p.pay,0),statement.lines.reduce((n,l)=>n+l.amount,0));
});
test('an unreviewed week tells the financial manager so and leaves out private reasons',async()=>{
 const {emails:[m],calls}=await run({jobs:[{...job(),kind:'unreviewed',to:'fay@example.test'}]}),t=words(m.attachments[0].content);
 if(process.env.SAMPLE)writeFileSync(process.env.SAMPLE.replace('sample','sample-not-reviewed'),m.attachments[0].content);
 assert.match(m.subject,/^Not reviewed: /);assert.match(m.text,/Care Steward has not reviewed/);assert.match(t,/Not reviewed\. Sent automatically/);assert.match(t,/Still unsettled/);
 assert.doesNotMatch(t+m.text,/doctor|Pharmacy|is approved/);assert.match(t,/Hours changed\. Scheduled for 12\.00 hours/);assert.match(t,/Errand\n/);assert.match(t,/\$836\.25/);
 assert.deepEqual(calls.at(-1),['kappy_finish_billing_email',{p_team:'t',p_kind:'unreviewed',p_to:'fay@example.test',p_end:job().end,p_sent:true}]);
});
test('a late approval says it replaces the unreviewed version',async()=>{
 const j={...job(),kind:'approved',approved_at:'2026-12-31T15:00:00+00:00',snapshot:weeklyStatement({...job(),name:id=>job().names[id]}).statement};
 const {emails}=await run({jobs:[{...j,replaces:true},{...j,replaces:false}]});
 assert.match(emails[0].subject,/^Approved: /);assert.match(emails[0].text,/It replaces the unreviewed/);assert.doesNotMatch(emails[1].text,/replaces/);
 assert.doesNotMatch(words(emails[0].attachments[0].content),/doctor|Pharmacy|Not reviewed/);
});
test('the reminder names the deadline in Eastern time',async()=>{
 const {emails:[m]}=await run({jobs:[{...job(),kind:'reminder',deadline:'2026-12-29T14:00:00+00:00'}]});
 assert.match(m.subject,/^Final reminder: approve billing by Tuesday, Dec 29(,| at) 9\sAM Eastern$/);assert.match(m.text,/marked as not reviewed/);
});
const care=kind=>({...job(),kind,coming:[{start:'2026-12-31T14:00:00+00:00',end:'2027-01-01T02:00:00+00:00',worker_id:null},{start:'2027-01-01T14:00:00+00:00',end:'2027-01-02T02:00:00+00:00',worker_id:'cara'}],
 events:[['water','Had water','22T15',1.5,null],['water','Had water','22T18',null,null],['meal','Ate a meal','22T17',null,'Half'],['medication','Medication','22T14',null,'Sample A, 1\nSample B, half'],['bm','BM','28T03',null,'Normal'],['custom_ab','Played cards','23T19',null,null]]
  .map(([key,label,t,amount,details])=>({key,label,at:'2026-12-'+t+':00:00+00:00',amount,details,author_id:'ben'}))});
test('caregivers get care notes, hours and total pay, but no rates, expenses or reasons',async()=>{
 const {emails:[m]}=await run({jobs:[care('caregivers')]}),t=words(m.attachments[0].content);
 assert.match(t,/Ben Ortiz\n17\.00\n\$425\.00\nCara Lind\n14\.00\n\$371\.00\nEveryone\n31\.00\n\$796\.00\n/);assert.match(t,/Sample A, 1; Sample B, half\nBen Ortiz/);
 assert.match(t,/Shifts that still need someone\n- Thu, Dec 31/);assert.match(t,/Meals: Half/);assert.match(t,/Played cards\n-\n-\n1\n/);assert.match(t,/1\.5\+/);
 assert.match(t,/BM\n-\n-\n-\n-\n-\n-\n1\n/,'10 PM Sunday Eastern is still Sunday');
 assert.doesNotMatch(t,/\$25\.00|\$26\.50|40\.25|Groceries|doctor|undefined|NaN/);assert.doesNotMatch(m.text+m.subject,/\$|Sample|BM/,'private details stay in the PDF');
 assert.match(m.text,/To stop these emails/);assert.equal(m.attachments[0].filename,'Kappy-care-team-week-ending-2026-12-27.pdf');
});
test('the guardian gets a short update without pay or detailed notes',async()=>{
 const {emails:[m]}=await run({jobs:[care('guardian')]}),bytes=m.attachments[0].content,t=words(bytes);
 assert.equal((await lib.PDFDocument.load(bytes)).getPageCount(),1);assert.match(t,/Medication\nRecorded on 1 of 7 days/);assert.match(t,/Walks\nNothing recorded/);
 assert.match(t,/1 shift this week still needs a caregiver: Thu, Dec 31/);assert.doesNotMatch(t,/\$|Sample|Half|Normal|doctor|undefined|NaN/);assert.match(m.text,/listed you as the guardian/);
});
test('billing emails never carry care details',async()=>{const {emails:[m]}=await run({jobs:[{...care('unreviewed'),events:undefined,coming:undefined}]});assert.doesNotMatch(words(m.attachments[0].content),/Sample|Medication/)});
