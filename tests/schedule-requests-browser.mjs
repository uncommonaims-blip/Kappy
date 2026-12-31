// The Care Steward approves a request on a phone-sized screen, with made-up people and an in-memory database.
import {chromium,devices} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url),types={'/styles.css':'text/css','/team-notifications.js':'text/javascript','/schedule-requests.js':'text/javascript','/shift-offers.js':'text/javascript','/call-outs.js':'text/javascript','/calendar-days.js':'text/javascript'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://x').pathname;
 if(path==='/'){res.setHeader('content-type','text/html');return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles.css"><div id="kappy-app"><section id="live-workspace"></section></div>')}
 if(!types[path]){res.statusCode=404;return res.end()}
 res.setHeader('content-type',types[path]);res.end(await readFile(new URL('.'+path,root)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch();
try{
 const page=await browser.newPage({...devices['Pixel 7'],timezoneId:'America/New_York'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.clock.setFixedTime(new Date('2026-12-28T15:00:00Z'));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const mount=(role,me='ann',keep=false)=>page.evaluate(async({role,me,keep})=>{
  const people=[['ann','Ann',role],['ben','Ben','caregiver'],['cara','Cara','caregiver'],['dev','Dev','caregiver']].map(([user_id,display_name,role])=>({team_id:'t',user_id,display_name,role}));
  const row=(id,kind,who,starts_at,ends_at,more={})=>({id,team_id:'t',kind,status:kind==='shift'?'approved':kind==='request'?'pending':'recorded',title:'',created_by:who,assigned_to:kind==='shift'?who:null,starts_at,ends_at,...more});
  const db=window.db=keep?window.db:{kappy_members:people,kappy_notifications:[],kappy_shift_offers:[],kappy_call_outs:[],kappy_cover_searches:[],kappy_calendar_entries:[
   row('r1','request','ben','2026-12-29T05:00:00Z','2026-12-30T04:59:59Z',{title:'Day off'}),row('r2','request','cara','2027-01-05T05:00:00Z','2027-01-06T04:59:59Z'),
   row('s1','shift','ben','2026-12-29T13:00:00Z','2026-12-30T01:00:00Z'),row('s2','shift','dev','2026-12-29T13:00:00Z','2026-12-30T01:00:00Z'),
   row('gone','shift','ben','2026-12-30T01:00:00Z','2026-12-30T13:00:00Z',{status:'declined'}),
   row('o1','shift','ben','2027-01-02T13:00:00Z','2027-01-03T01:00:00Z',{assigned_to:null}),row('far','shift','ben','2027-02-02T13:00:00Z','2027-02-03T01:00:00Z',{assigned_to:null})]};
  const from=table=>{let rows=db[table];const q={};for(const m of ['select','order','limit'])q[m]=()=>q;
   q.eq=(k,v)=>{rows=rows.filter(r=>r[k]===v);return q};q.lt=(k,v)=>{rows=rows.filter(r=>Date.parse(r[k])<Date.parse(v));return q};q.gt=(k,v)=>{rows=rows.filter(r=>Date.parse(r[k])>Date.parse(v));return q};
   q.then=(ok,bad)=>Promise.resolve({data:rows}).then(ok,bad);return q};
  window.me=me;window.sent=[];window.changed=0;
  const rpc=async(name,args)=>{if(name==='kappy_member_directory')return {data:people};if(name==='kappy_over_limits')return {data:(db.over||[]).filter(o=>args.p_shifts.includes(o.shift_id))};sent.push([name,args]);if(window.fail)return {error:Error('That person is already working then')};
   const shift=id=>db.kappy_calendar_entries.find(r=>r.id===id);
   if(name==='kappy_offer_shift'){for(const user_id of args.p_people)db.kappy_shift_offers.push({team_id:'t',shift_id:args.p_shift,user_id,answer:'waiting',shift:shift(args.p_shift)});return {data:args.p_people.length}}
   if(name==='kappy_call_out'){const s=shift(args.p_shift);s.assigned_to=null;db.kappy_call_outs.push({team_id:'t',shift_id:s.id,user_id:window.me,note:args.p_note,undone_at:null,shift:s});db.kappy_cover_searches.push({team_id:'t',shift_id:s.id,stage:'backups',next_at:'2026-12-28T15:30:00Z'});db.kappy_shift_offers.push({team_id:'t',shift_id:s.id,user_id:'cara',answer:'waiting',shift:s});return {data:null}}
   if(name==='kappy_undo_call_out'){shift(args.p_shift).assigned_to=window.me;db.kappy_call_outs[0].undone_at='now';db.kappy_cover_searches=[];db.kappy_shift_offers=[];return {data:null}}
   if(name==='kappy_find_cover'){db.kappy_cover_searches.push({team_id:'t',shift_id:args.p_shift,stage:'alerted',next_at:'2026-12-28T15:30:00Z'});return {data:null}}
   if(name==='kappy_answer_offer'){db.kappy_shift_offers.find(o=>o.shift_id===args.p_shift&&o.user_id===window.me).answer=args.p_yes?'yes':'no';return {data:null}}
   if(name==='kappy_assign_open_shift'){shift(args.p_shift).assigned_to=args.p_person;return {data:null}}
   shift(args.p_request).status=args.p_approve?'approved':'declined';for(const c of args.p_changes)db.kappy_calendar_entries.find(r=>r.id===c.shift).assigned_to=c.to;return {data:null}};
  const {mountTeamNotifications}=await import('/team-notifications.js');
  const host=document.getElementById('live-workspace');host.replaceChildren();await mountTeamNotifications({from,rpc},host,{id:me},'t',()=>{changed++});
 },{role,me,keep});
 await mount('caregiver');assert.equal(await page.locator('.kappy-request').count(),0,'only the Care Steward sees approvals');
 await mount('admin');
 const ben=page.locator('.kappy-request',{hasText:'Day off'}),approve=ben.getByRole('button',{name:'Approve'}),status=page.getByRole('status').filter({hasText:/\w/});
 assert.match(await ben.innerText(),/Ben · Tue, Dec 29/);
 assert.equal(await ben.locator('select').count(),1,'a cancelled shift is not listed');
 assert.deepEqual(await ben.locator('option').allInnerTexts(),['Choose who works it','Ann · nothing else scheduled','Cara · nothing else scheduled','Dev · already working','Leave it open','Keep Ben']);
 assert.ok(await ben.locator('option',{hasText:'Dev'}).evaluate(o=>o.disabled));
 assert.ok(await approve.isDisabled(),'cannot approve before choosing');
 await ben.locator('select').selectOption('cara');
 if(process.env.SHOT)await page.screenshot({path:process.env.SHOT,fullPage:true});
 await page.evaluate(()=>{window.fail=true});await approve.click();
 await status.filter({hasText:'Not saved: That person is already working then'}).waitFor();
 assert.equal(await page.evaluate(()=>changed),0);assert.ok(await approve.isEnabled(),'can try again');
 await page.evaluate(()=>{window.fail=false;window.sent=[]});await approve.click();
 await status.filter({hasText:'Approved'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>sent),[['kappy_decide_request',{p_request:'r1',p_approve:true,p_from:'2026-12-29T05:00:00.000Z',p_to:'2026-12-30T05:00:00.000Z',p_changes:[{shift:'s1',to:'cara'}]}]]);
 assert.equal(await page.evaluate(()=>changed),1,'the calendar reloads');
 assert.equal(await ben.count(),0,'the request leaves the list');
 const cara=page.locator('.kappy-request',{hasText:'No upcoming'});assert.match(await cara.innerText(),/No upcoming shifts/);
 await cara.getByRole('button',{name:'Decline'}).click();await status.filter({hasText:'Declined'}).waitFor();
 assert.equal(await cara.count(),0);
 // An open shift: ask, answer as Cara, then assign with one tap.
 const open=page.locator('.kappy-request',{hasText:'Choose who works it'});assert.equal(await open.count(),1,'only open shifts in the next 2 weeks');
 const assign=open.getByRole('button',{name:'Assign'});assert.ok(await assign.isDisabled());
 await open.getByRole('button',{name:'Find someone'}).click();await status.filter({hasText:'Kappy is asking now.'}).waitFor();
 assert.match(await open.innerText(),/Nobody has said yes/);
 await open.getByRole('button',{name:'Ask Ben, Cara, Dev now'}).click();await status.filter({hasText:'Asked 3 people.'}).waitFor();
 assert.match(await open.innerText(),/Waiting for Ben, Cara, Dev/);assert.equal(await open.getByRole('button',{name:/^Ask/}).count(),0,'nobody is asked twice');
 await mount('caregiver','cara',true);
 const offer=page.locator('.kappy-request',{hasText:'Saturday'});assert.match(await offer.innerText(),/Saturday, Jan 2 · 8:00\sAM – 8:00\sPM/);
 if(process.env.SHOT)await page.screenshot({path:process.env.SHOT.replace('.png','-offer.png')});
 await offer.getByRole('button',{name:'Yes, I can'}).click();await status.filter({hasText:'Your answer was sent.'}).waitFor();
 assert.match(await offer.innerText(),/You said yes/);assert.deepEqual(await offer.getByRole('button').allInnerTexts(),['Change to no']);
 await mount('admin','ann',true);
 assert.equal(await open.locator('select').inputValue(),'cara','the person who said yes is already chosen');
 if(process.env.SHOT)await page.screenshot({path:process.env.SHOT.replace('.png','-yes.png')});
 await assign.click();await status.filter({hasText:'Assigned'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>sent),[['kappy_assign_open_shift',{p_shift:'o1',p_person:'cara'}]]);
 assert.equal(await open.count(),0);
 // Ben calls out: which shift, a confirm, and a way back.
 const shot=async name=>{if(process.env.SHOT)await page.screenshot({path:process.env.SHOT.replace('.png',name),fullPage:true})};
 await page.evaluate(()=>{db.kappy_members.find(m=>m.user_id==='cara').backup=true;db.kappy_calendar_entries.push({...db.kappy_calendar_entries.find(e=>e.id==='s2'),id:'s3',assigned_to:'ben'},{...db.kappy_calendar_entries.find(e=>e.id==='s2'),id:'s4',assigned_to:'ben',starts_at:'2026-12-31T13:00:00Z',ends_at:'2027-01-01T01:00:00Z'})});
 await mount('caregiver','ben',true);const cant=page.getByRole('button',{name:"I can't make a shift"});
 await cant.click();await page.getByRole('button',{name:/Thursday, Dec 31/}).click();await page.getByLabel(/Reason/).fill('Fever');await shot('-call-out.png');
 await page.evaluate(()=>{window.fail=true});await page.getByRole('button',{name:"Yes, I can't make it"}).click();await status.filter({hasText:'Not saved'}).waitFor();
 await page.evaluate(()=>{window.fail=false;window.sent=[]});await page.getByRole('button',{name:"Yes, I can't make it"}).click();
 await status.filter({hasText:'Kappy is looking for someone else'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>sent),[['kappy_call_out',{p_shift:'s4',p_note:'Fever'}]]);assert.equal(await page.evaluate(()=>changed),1,'the calendar reloads');
 await page.evaluate(()=>{db.over=[{shift_id:'s4',user_id:'dev',reason:'hours'}]});
 await mount('admin','ann',true);const text=await open.innerText();
 assert.match(text,/Ben can't make it: Fever/);assert.match(text,/asking the backups first. Everyone else gets asked at 10:30\sAM/);assert.match(text,/Waiting for Cara/);
 assert.deepEqual(await open.locator('option').allInnerTexts(),['Choose who works it','Cara · backup, nothing else scheduled, asked','Ann · nothing else scheduled','Dev · over their weekly hours',"Ben · can't make it"]);
 assert.equal(await open.getByRole('button',{name:/^Ask/}).count(),0,'nobody over a limit is asked');
 await shot('-search.png');
 await mount('caregiver','ben',true);await page.getByRole('button',{name:'I can make it after all'}).click();await status.filter({hasText:'yours again'}).waitFor();
 assert.equal(await page.evaluate(()=>db.kappy_calendar_entries.find(e=>e.id==='s4').assigned_to),'ben');
 assert.deepEqual(errors,[]);
 console.log('PASS: approving a request sends the chosen caregiver with it, declining changes nothing, and a yes to an offer is ready to assign, and a call-out opens the shift and can be taken back');
}finally{await browser.close();server.close()}
