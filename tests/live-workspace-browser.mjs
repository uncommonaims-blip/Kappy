// Opens the signed-in workspace on a phone-sized screen with made-up people and an in-memory database.
import {chromium,devices} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
const files={'/styles.css':'text/css','/assets/kappy-sprt(1).png':'image/png'};
for(const f of ['supabase/functions/_shared/weekly-statement','live-workspace','calendar-days','schedule-requests','ai-pilot','communication-guardian','team-notifications','hours-view','work-records','calendar-billing','monthly-statements','payments','pay-approvals','team-deletion'])files['/'+f+'.js']='text/javascript';
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://x').pathname;
 if(path==='/'){res.setHeader('content-type','text/html');return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles.css"><div id="kappy-app"><section id="live-workspace"></section></div>')}
 if(!files[path]){res.statusCode=404;return res.end()}
 res.setHeader('content-type',files[path]);res.end(await readFile(new URL('.'+path,root)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch();
try{
 const page=await browser.newPage({...devices['Pixel 7'],timezoneId:'America/New_York'});
 page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.clock.setFixedTime(new Date('2026-12-28T15:00:00Z'));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.evaluate(async()=>{
  const shifts=Array.from({length:70},(_,n)=>{const s=Date.UTC(2026,11,20,13)+n*432e5;return {id:'s'+String(n).padStart(2,'0'),team_id:'t',created_by:'admin',assigned_to:n%2?'night':'day',kind:'shift',status:'approved',title:'Care shift',starts_at:new Date(s).toISOString(),ends_at:new Date(s+432e5).toISOString()}});
  const people=[['me','Test Me'],['day','Test Day'],['night','Test Night']];
  const db=window.db={kappy_teams:[{id:'t',name:'Test house'}],kappy_calendar_entries:shifts,kappy_messages:[],kappy_members:people.map(([user_id])=>({team_id:'t',user_id,role:'caregiver'}))};
  const from=table=>{
   let rows=[...(db[table]||[])],one=false;const q={};
   for(const m of ['select','order','limit','is','filter','match','gte','in','neq','update','upsert'])q[m]=()=>q;
   q.eq=(k,v)=>{rows=rows.filter(r=>!(k in r)||r[k]===v);return q};
   q.lt=(k,v)=>{rows=rows.filter(r=>r[k]<v);return q};q.gt=(k,v)=>{rows=rows.filter(r=>r[k]>v);return q};
   q.range=(a,b)=>{rows=rows.slice(a,b+1);return q};q.maybeSingle=()=>{one=true;return q};
   q.insert=row=>{(db[table]??=[]).push({id:crypto.randomUUID(),created_at:new Date().toISOString(),...row});return q};
   q.then=(ok,bad)=>Promise.resolve(window.failCalendar&&table==='kappy_calendar_entries'?{error:Error('offline')}:{count:0,data:one?rows[0]??null:rows}).then(ok,bad);
   return q;
  };
  const {mountLiveWorkspace}=await import('/live-workspace.js');
  const rpc=async(name,args)=>{
   if(name==='kappy_pending_requests')return {data:[{user_id:'new',display_name:'Test New',contact:'new@example.test'}]};
   if(name==='kappy_deleted_teams')return {data:db.deleted||[]};
   if(name==='kappy_delete_team'){const until='2027-01-11T17:00:00Z',[gone]=db.kappy_teams.splice(db.kappy_teams.findIndex(t=>t.id===args.p_team),1);db.deleted=[{team_id:gone.id,name:gone.name,deleted_by_name:'Test Me',deleted_at:'2026-12-28T15:00:00Z',restore_until:until,can_restore:true}];return {data:until}}
   return {data:people.map(([user_id,display_name])=>({user_id,display_name,role:db.role||'caregiver'}))};
  };
  mountLiveWorkspace({from,rpc},document.getElementById('live-workspace'),{id:'me',user_metadata:{kappy_display_name:'Test Me'}});
 });
 await page.getByText('Refresh shared records').waitFor();
 const tab=t=>page.locator(`[data-live-tab="${t}"]`).click();
 const day=d=>page.locator(`[data-live-date="${d}"]`),detail=page.locator('.kappy-calendar-detail');
 const marked=()=>page.locator('.care-day:has(.care-event-dot)').evaluateAll(x=>x.map(y=>y.dataset.liveDate));
 await tab('calendar');await page.locator('.care-event-dot').first().waitFor();
 assert.equal((await marked()).length,12,'every day from the 20th to the 31st has shifts');
 const today=await detail.innerText();
 assert.match(today,/Test Day · 8:00\sAM – 8:00\sPM/);assert.match(today,/Test Night · Mon 8:00\sPM – Tue 8:00\sAM/);
 await page.getByLabel('Next month').click();await page.locator('[data-live-date="2027-01-01"] .care-event-dot').waitFor();
 assert.match(await detail.innerText(),/Test Day/,'today stays correct while another month is open');
 await page.getByLabel('Previous month').click();
 await day('2026-12-15').click();await page.getByRole('button',{name:'Unavailable',exact:true}).click();
 await page.locator('[data-live-date="2026-12-15"] .care-event-dot').waitFor();
 assert.deepEqual((await marked()).filter(d=>d<'2026-12-20'),['2026-12-15'],'one day marks one day');
 await page.evaluate(()=>{window.failCalendar=true});await tab('home');await tab('calendar');
 const retry=page.getByText('Calendar did not load. Try again');await retry.waitFor();
 assert.doesNotMatch(await detail.innerText(),/Nothing scheduled/,'a failed load is not shown as an empty day');
 await page.evaluate(()=>{window.failCalendar=false});await retry.click();await page.locator('.care-event-dot').first().waitFor();
 await tab('messages');await page.locator('[data-room=general]').click();
 const box=page.getByLabel('Type a message');await box.tap();await box.fill('Hello team');
 await page.getByRole('button',{name:'Send'}).tap();
 await page.locator('.kappy-chat-bubble',{hasText:'Hello team'}).waitFor({timeout:3000});
 assert.equal(await page.evaluate(()=>db.kappy_messages.length),1,'one tap sends one message');
 assert.ok(await box.evaluate(el=>el===document.activeElement),'message box keeps focus after sending');

 // Tap & Track opens with the buttons; the explanation waits behind the "i".
 const shot=async name=>{if(process.env.SHOTS){await page.mouse.move(0,0);await page.waitForTimeout(300);await page.screenshot({path:process.env.SHOTS+'/'+name+'.png'})}};
 await box.blur();await tab('wellbeing');
 const about=page.getByRole('button',{name:'About Tap & Track'}),explain=page.getByText('Tap what happened.');
 assert.equal(await explain.isVisible(),false,'the explanation starts hidden');await shot('tap-track');
 await about.tap();assert.equal(await explain.isVisible(),true);assert.equal(await about.getAttribute('aria-expanded'),'true');await shot('tap-track-info');
 await about.tap();assert.equal(await explain.isVisible(),false,'a second tap hides it again');
 const size=await about.boundingBox();assert.ok(size.width>=44&&size.height>=44,'the info button is easy to tap');
 await page.getByRole('button',{name:'Had water'}).tap();await page.getByText(/Had water recorded at/).waitFor();
 assert.equal(await page.evaluate(()=>db.kappy_activity_events.length),1,'one tap records one activity');

 // The deleted-team notice shows once, on the Team screen only; restoring stays there.
 await page.evaluate(()=>{db.role='admin';db.kappy_teams.unshift({id:'old',name:'Old house'});for(const m of [...db.kappy_members]){m.role='admin';db.kappy_members.push({...m,team_id:'old'})}});
 await tab('wellbeing');await page.getByText('Refresh shared records').click();await page.getByLabel('Active team').selectOption('old');
 await page.getByText('Delete team…').waitFor({state:'attached'});await tab('people');
 // The admin role is called Care Steward everywhere on screen.
 assert.match(await page.locator('.kappy-member-row').first().innerText(),/Care Steward/);
 const roles=page.locator('select',{has:page.locator('option[value=admin]')});
 assert.deepEqual(await roles.locator('option').allInnerTexts(),['Caregiver','Family','Care Steward']);assert.equal(await roles.inputValue(),'caregiver');
 await page.locator('.kappy-member-row').first().scrollIntoViewIfNeeded();await shot('members');
 await roles.selectOption('admin');await roles.scrollIntoViewIfNeeded();await shot('approve-role');
 await page.getByRole('button',{name:'Delete team…'}).click();await shot('delete-team');assert.doesNotMatch(await page.locator('body').innerText(),/administrator/i);
await page.getByLabel(/Type the team name/).fill('Old house');await page.getByRole('button',{name:'Delete Old house'}).click();
 const gone=page.locator('.kappy-notice',{hasText:'Old house was deleted.'});await gone.waitFor();
 await tab('wellbeing');assert.equal(await gone.count(),0,'the notice does not follow you to other screens');
 await tab('people');assert.equal(await gone.count(),0);assert.ok(await page.getByRole('button',{name:'Restore Old house'}).isVisible(),'the team can still be restored from the Team screen');
 assert.deepEqual(errors,[]);
 console.log('PASS: calendar shows every shift with names and times on the right days; Send works on the first tap; Tap & Track and the deleted-team notice stay out of the way');
}finally{await browser.close();server.close()}
