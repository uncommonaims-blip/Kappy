// My Hours on a phone-sized screen, with made-up people and an in-memory database.
import {chromium,devices} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
const types={'/styles.css':'text/css'};
for(const f of ['hours-view','work-records','calendar-billing','monthly-statements','payments','pay-approvals','care-details','clock'])types['/'+f+'.js']='text/javascript';
types['/supabase/functions/_shared/weekly-statement.js']='text/javascript';
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://x').pathname;
 if(path==='/'){res.setHeader('content-type','text/html');return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles.css"><main class="app" id="kappy-app"><section id="live-workspace"><section class="card"><div class="care-pane"><div id="hours"></div></div></section></section></main>')}
 if(!types[path]){res.statusCode=404;return res.end()}
 res.setHeader('content-type',types[path]);res.end(await readFile(new URL('.'+path,root)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch();
try{
 const page=await browser.newPage({...devices['Pixel 7'],viewport:{width:360,height:740},timezoneId:'America/New_York'});
 page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.clock.setFixedTime(new Date('2026-12-28T18:56:00Z'));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const mount=(user,data)=>page.evaluate(async({user,data})=>{
  const people=[['ann','Ann','admin'],['ben','Ben','caregiver'],['cara','Cara','caregiver']].map(([user_id,display_name,role])=>({team_id:'t',user_id,display_name,role,active:true}));
  const db=window.db={kappy_members:people,...data};window.calls=[];
  const from=table=>{let rows=db[table]??=[],one=false;const q={};
   for(const m of ['select','order','limit'])q[m]=()=>q;
   q.eq=(k,v)=>{rows=rows.filter(r=>!(k in r)||r[k]===v);return q};q.neq=(k,v)=>{rows=rows.filter(r=>r[k]!==v);return q};q.is=(k,v)=>{rows=rows.filter(r=>(r[k]??null)===v);return q};
   q.lt=(k,v)=>{rows=rows.filter(r=>r[k]<v);return q};q.gt=(k,v)=>{rows=rows.filter(r=>r[k]>v);return q};q.gte=(k,v)=>{rows=rows.filter(r=>r[k]>=v);return q};
   q.maybeSingle=()=>{one=true;return q};q.insert=q.upsert=row=>{calls.push([table,row]);db[table].push(row);return q};
   q.then=(ok,bad)=>Promise.resolve({data:one?rows[0]??null:rows}).then(ok,bad);return q};
  const {mountWorkRecords}=await import('/work-records.js');
  window.mountAgain=who=>mountWorkRecords({from,rpc:async()=>({data:people})},document.getElementById('hours'),{id:who,email:who+'@example.test'},'t');
  await mountAgain(user);
 },{user,data});
 const text=()=>page.locator('#hours').innerText(),opener=t=>page.locator('summary',{hasText:t});
 const shot=async name=>{if(process.env.SHOTS){await page.waitForTimeout(500);await page.locator('#hours').screenshot({path:process.env.SHOTS+'/'+name+'.png'})}};
 // Everything that can be tapped is large, and neighbours never touch.
 const checkLayout=async()=>{
  assert.doesNotMatch(await text(),/\d{4}-\d\d-\d\d|T\d\d:\d\d|undefined|NaN|Invalid/,'dates are written for people');
  const boxes=await page.locator('#hours :is(button,summary):visible').evaluateAll(x=>x.map(n=>{const r=n.getBoundingClientRect();return {name:n.textContent,left:r.left,right:r.right,top:r.top,bottom:r.bottom}}));
  for(const b of boxes)assert.ok(b.bottom-b.top>=48,b.name+' is at least 48px tall');
  for(const a of boxes)for(const b of boxes)if(a!==b&&a.left<b.right&&b.left<a.right&&b.top>=a.top)assert.ok(b.top-a.bottom>=11.5,a.name+' and '+b.name+' are spaced apart');
  assert.equal(await page.evaluate(()=>Math.max(0,...[...document.querySelectorAll('#hours, #hours *')].map(n=>n.getBoundingClientRect().right-innerWidth))),0,'nothing runs off the screen');
  assert.equal(await page.locator('#hours table').evaluateAll(x=>x.some(t=>t.scrollWidth>t.clientWidth)),false,'no table is cut off');
 };

 await mount('ann',{});await checkLayout();await shot('empty');
 assert.match(await text(),/Mon, Dec 21 to Sun, Dec 27/);
 assert.doesNotMatch(await text(),/missing|Awaiting/,'no reminder for a timesheet nobody can send');
 for(const name of ['Set hourly rates','Add a shift','Add extra work','Add an expense','Record a check'])await opener(name).tap();
 await checkLayout();await shot('open');
 await page.getByLabel('Ben',{exact:true}).fill('25');await page.getByRole('button',{name:'Save rate for Ben'}).tap();
 await page.getByText('Rate saved for Ben').waitFor();
 assert.deepEqual(await page.evaluate(()=>calls.at(-1)),['kappy_billing_rates',{team_id:'t',user_id:'ben',rate:25}]);
 await page.getByLabel('Type of work').selectOption('errand');await page.getByLabel('Hours',{exact:true}).fill('1.5');await page.getByRole('button',{name:'Save extra work'}).tap();
 await page.waitForFunction(()=>calls.some(c=>c[0]==='kappy_work_entries'));
 assert.deepEqual(await page.evaluate(()=>calls.at(-1)),['kappy_work_entries',{work_date:'2026-12-28',hours:1.5,notes:'',category:'errand',team_id:'t',worker_id:'ann'}]);
 await opener('Add an expense').tap();await page.getByLabel('Amount ($)').first().fill('12.37');await page.getByLabel('What was it for?').fill('Milk');await page.getByRole('button',{name:'Save expense'}).tap();
 await page.waitForFunction(()=>calls.some(c=>c[0]==='kappy_expenses'));
 assert.deepEqual(await page.evaluate(()=>calls.at(-1)),['kappy_expenses',{spent_on:'2026-12-28',amount:12.37,description:'Milk',category:'groceries',team_id:'t',worker_id:'ann',receipt_path:null}]);

 const shift=(id,who,starts_at,ends_at)=>({id,team_id:'t',kind:'shift',status:'approved',assigned_to:who,starts_at,ends_at});
 const work=(id,worker_id,work_date,status)=>({id,team_id:'t',worker_id,work_date,category:'errand',hours:2,hourly_rate:25,notes:'Pharmacy',status});
 const busy={
  kappy_calendar_entries:[shift('a','ben','2026-12-21T13:00:00.000Z','2026-12-22T01:00:00.000Z'),shift('b','cara','2026-12-22T02:00:00.000Z','2026-12-22T14:00:00.000Z'),shift('c',null,'2026-12-30T13:00:00.000Z','2026-12-31T01:00:00.000Z')],
  kappy_shift_amendments:[{shift_id:'a',worker_id:'ben',team_id:'t',status:'approved',actual_start:'2026-12-21T13:00:00.000Z',actual_end:'2026-12-22T02:00:00.000Z',reason:'Stayed late',shift:{starts_at:'2026-12-21T13:00:00.000Z',ends_at:'2026-12-22T01:00:00.000Z'}}],
  kappy_billing_rates:[{user_id:'ben',rate:25},{user_id:'cara',rate:25}],
  kappy_work_entries:[work('w1','cara','2026-12-23','approved'),work('w2','ben','2026-12-28','approved'),work('w3','cara','2026-12-28','pending')],
  kappy_expenses:[{id:'e',worker_id:'ben',spent_on:'2026-12-22',category:'groceries',description:'Groceries',amount:40},{id:'f',worker_id:'cara',spent_on:'2026-12-28',category:'supplies',description:'Gloves',amount:12.5}],
  kappy_payments:[{id:'p',worker_id:'ben',amount:325,check_number:'104',written_on:'2026-12-28',delivery_note:'Kitchen drawer',received_at:null}]};
 await mount('ann',busy);await checkLayout();await opener('See each person').tap();await checkLayout();await shot('busy');
 const page1=await text();
 assert.match(page1,/Pay\s+\$675\.00\s+Expenses\s+\$40\.00\s+Total\s+\$715\.00/,'13 + 12 + 2 hours at $25, plus groceries');
 assert.match(page1,/Extra work\s+2 hours\s+Pay\s+\$50\.00\s+Expenses\s+\$12\.50\s+Total\s+\$62\.50/,'pending work is not counted');
 assert.match(page1,/Ben, 2 hours\s+\$50\.00/);
 await page.getByRole('button',{name:'Approve weekly statement'}).tap();await page.getByRole('button',{name:'Print or save as PDF'}).waitFor();
 const saved=await page.evaluate(()=>calls.find(c=>c[0]==='kappy_billing_statements')[1]);
 assert.equal(saved.period_end,'2026-12-28T05:00:00.000Z');assert.deepEqual(saved.snapshot.lines.map(l=>[l.worker,l.scheduled,l.actual,l.amount]),[['Ben',12,13,325],['Cara',12,12,300],['Cara',0,2,50]]);
 await checkLayout();

 // The Monday email is off until an administrator asks for it, and remembers the choice.
 await page.getByRole('button',{name:'Email me every Monday'}).tap();await page.getByText('goes to ann@example.test every Monday').waitFor();
 assert.deepEqual(await page.evaluate(()=>calls.at(-1)),['kappy_chat_preferences',{team_id:'t',user_id:'ann',weekly_billing_email:true}]);
 await page.evaluate(()=>mountAgain('ann'));await checkLayout();await shot('monday-email');
 await page.getByRole('button',{name:'Stop Monday emails'}).tap();await page.getByText('Get last week').waitFor();assert.equal(await page.evaluate(()=>calls.at(-1)[1].weekly_billing_email),false);

 // Choosing the financial manager and how long to wait for an approval.
 await opener('Weekly emails').tap();await checkLayout();await page.getByLabel("Financial manager's email").fill('fay@example.test');await page.getByLabel('Send on').selectOption('3');
 await page.getByLabel("Guardian's email").fill('gil@example.test');await page.getByLabel('Email every caregiver').check();await page.getByRole('button',{name:'Save',exact:true}).tap();await page.getByText('Weekly emails saved').waitFor();await checkLayout();if(process.env.SHOTS){await page.evaluate(()=>document.querySelectorAll('#hours [role=status]').forEach(n=>n.textContent=''));await page.locator('details.kappy-opener',{hasText:'Weekly emails'}).screenshot({path:process.env.SHOTS+'/finance.png'})}
 assert.deepEqual(await page.evaluate(()=>calls.at(-1)),['kappy_billing_settings',{team_id:'t',finance_email:'fay@example.test',guardian_email:'gil@example.test',caregiver_updates:true,wait_days:3}]);

 // A Sunday night shift is split at midnight, and Sunday's expenses belong to the week that is ending.
 const night={...busy,kappy_billing_statements:[],kappy_shift_amendments:[],kappy_work_entries:[],kappy_calendar_entries:[shift('n','ben','2026-12-28T01:00:00.000Z','2026-12-28T13:00:00.000Z')],kappy_expenses:[{id:'g',worker_id:'ben',spent_on:'2026-12-27',category:'groceries',description:'Eggs',amount:5}]};
 await mount('ann',night);assert.match(await text(),/Only the hours in this week are counted\s+4\.00\s+\$100\.00[\s\S]*Total\s+\$105\.00/);await checkLayout();
 await page.getByLabel('Week ending Sunday').fill('2027-01-03');await page.getByText('Mon, Dec 28 to Sun, Jan 3').first().waitFor();
 await page.waitForFunction(()=>/8\.00\s+\$200\.00/.test(document.querySelector('#hours').innerText));
 assert.ok(await page.getByRole('button',{name:'Approve weekly statement'}).isDisabled(),'a week cannot be approved before it ends');

 // Recording a check: nobody is chosen for you, and people who left can still be paid.
 await mount('ann',busy);await page.evaluate(()=>{db.kappy_members.find(m=>m.user_id==='cara').active=false});
 await page.evaluate(()=>mountAgain('ann'));await opener('Record a check').tap();const payee=page.locator('#hours select',{hasText:'Choose a person'});
 assert.deepEqual(await payee.locator('option').allInnerTexts(),['Choose a person','You','Ben','Cara (left the team)']);assert.equal(await payee.inputValue(),'');
 await payee.selectOption('ben');await page.getByLabel('Amount ($)').last().fill('325');await page.getByLabel('Check number').fill('105');await page.getByLabel('Where left').fill('Handed over');await checkLayout();await page.getByRole('button',{name:'Save check'}).tap();
 await page.waitForFunction(()=>calls.some(c=>c[0]==='kappy_payments'));
 assert.deepEqual(await page.evaluate(()=>calls.at(-1)),['kappy_payments',{team_id:'t',week_start:'2026-12-28',recorded_by:'ann',worker_id:'ben',amount:325,check_number:'105',written_on:'2026-12-28',delivery_note:'Handed over'}]);

 // The database only returns a caregiver's own rows.
 const only=Object.fromEntries(Object.entries(busy).map(([k,v])=>[k,k==='kappy_calendar_entries'?v:v.filter(r=>(r.worker_id||r.user_id)==='ben')]));
 await mount('ben',only);await checkLayout();await shot('caregiver');
 const own=await text();assert.doesNotMatch(own,/Set hourly rates|Approve weekly|every Monday|Weekly emails|Cara/,'a caregiver sees only their own records');
 await page.getByRole('button',{name:'Confirm check received'}).waitFor();
 // Reporting different hours uses date and time pickers in the phone's own time.
 await mount('ben',{kappy_calendar_entries:[shift('a','ben','2026-12-21T13:00:00.000Z','2026-12-22T01:00:00.000Z')]});await opener('Report different hours').tap();await checkLayout();await shot('hours');
 assert.equal(await page.getByLabel('I started').inputValue(),'2026-12-21T08:00');assert.equal(await page.getByLabel('I finished').inputValue(),'2026-12-21T20:00');
 const send=page.getByRole('button',{name:'Send for approval'});await page.getByLabel('What changed?').fill('Stayed late');
 await page.getByLabel('I finished').fill('2026-12-21T07:00');await send.tap();await page.getByText('must be after the start').waitFor();
 await page.getByLabel('I finished').fill('2026-12-30T07:00');await send.tap();await page.getByText('once you have finished').waitFor();assert.equal(await page.evaluate(()=>calls.length),0);
 await page.getByLabel('I finished').fill('2026-12-21T21:30');await send.tap();await page.getByText('Sent for approval').waitFor();
 assert.deepEqual(await page.evaluate(()=>calls),[['kappy_shift_amendments',{shift_id:'a',team_id:'t',worker_id:'ben',actual_start:'2026-12-21T13:00:00.000Z',actual_end:'2026-12-22T02:30:00.000Z',reason:'Stayed late'}]]);
 // Clock times show next to the shift and fill in the form, but only a sent and approved change affects pay.
 const clocked={kappy_calendar_entries:[shift('a','ben','2026-12-21T13:00:00.000Z','2026-12-22T01:00:00.000Z')],kappy_clock_entries:[{id:'k',team_id:'t',user_id:'ben',started_at:'2026-12-21T13:05:00.000Z',ended_at:'2026-12-22T01:30:00.000Z',created_at:'2026-12-21T13:05:00.000Z'}],kappy_billing_rates:[{user_id:'ben',rate:25}]};
 await mount('ben',clocked);await page.getByText('Clocked: Mon, Dec 21, 8:05 AM to 8:30 PM').waitFor();await opener('Report different hours').tap();assert.equal(await page.getByLabel('I finished').inputValue(),'2026-12-21T20:30');assert.equal(await page.getByLabel('What changed?').inputValue(),'Clock times');await checkLayout();
 await opener('See and fix clock times').tap();await page.getByText('12.42 hours').waitFor();await checkLayout();await shot('clock-times-ben');
 await mount('ann',clocked);assert.match(await text(),/12\.00\s+\$300\.00/,'pay follows the schedule');
 await mount('ann',{...clocked,kappy_shift_amendments:[{shift_id:'a',worker_id:'ben',team_id:'t',status:'pending',actual_start:'2026-12-21T13:05:00.000Z',actual_end:'2026-12-22T01:30:00.000Z',reason:'Clock times',shift:{starts_at:'2026-12-21T13:00:00.000Z',ends_at:'2026-12-22T01:00:00.000Z'}}]});
 await page.getByText('Clocked: Mon, Dec 21, 8:05 AM to 8:30 PM (12.42 hours)').waitFor();await checkLayout();await shot('clock-approve');
 assert.deepEqual(errors,[]);
 console.log('PASS: My Hours has large spaced buttons, readable dates, no cut-off table, and saves the same records as before');
}finally{await browser.close();server.close()}
