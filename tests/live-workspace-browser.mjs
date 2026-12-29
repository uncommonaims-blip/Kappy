// Opens the signed-in workspace on a phone-sized screen with made-up people and an in-memory database.
import {chromium,devices} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
const files={'/styles.css':'text/css'};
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
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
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
   q.then=(ok,bad)=>Promise.resolve(window.failCalendar&&table==='kappy_calendar_entries'?{error:Error('offline')}:{data:one?rows[0]??null:rows}).then(ok,bad);
   return q;
  };
  const {mountLiveWorkspace}=await import('/live-workspace.js');
  mountLiveWorkspace({from,rpc:async()=>({data:people.map(([user_id,display_name])=>({user_id,display_name,role:'caregiver'}))})},document.getElementById('live-workspace'),{id:'me',user_metadata:{kappy_display_name:'Test Me'}});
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
 assert.deepEqual(errors,[]);
 console.log('PASS: calendar shows every shift with names and times on the right days; Send works on the first tap');
}finally{await browser.close();server.close()}
