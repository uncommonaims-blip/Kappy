// Opens the signed-in workspace on a phone-sized screen with made-up people and an in-memory database.
import {chromium,devices} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
const files={'/styles.css':'text/css','/assets/kappy-sprt(1).png':'image/png'};
for(const f of ['supabase/functions/_shared/weekly-statement','live-workspace','calendar-days','schedule-requests','shift-offers','call-outs','work-limits','ai-pilot','communication-guardian','team-notifications','hours-view','work-records','calendar-billing','monthly-statements','payments','pay-approvals','team-deletion','care-items','care-details','care-week'])files['/'+f+'.js']='text/javascript';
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
   for(const m of ['select','order','limit','is','filter','match','in','neq'])q[m]=()=>q;
   q.eq=(k,v)=>{rows=rows.filter(r=>!(k in r)||r[k]===v);return q};
   q.lt=(k,v)=>{rows=rows.filter(r=>r[k]<v);return q};q.gt=(k,v)=>{rows=rows.filter(r=>r[k]>v);return q};
   q.range=(a,b)=>{rows=rows.slice(a,b+1);return q};q.maybeSingle=()=>{one=true;return q};
   q.gte=(k,v)=>{rows=rows.filter(r=>r[k]>=v);return q};q.single=q.maybeSingle;
   q.insert=row=>{const saved={id:crypto.randomUUID(),created_at:new Date().toISOString(),...row};(db[table]??=[]).push(saved);rows=[saved];return q};
   let change=null;q.update=patch=>{change=()=>rows.forEach(r=>Object.assign(r,patch));return q};q.delete=()=>{change=()=>{db[table]=db[table].filter(r=>!rows.includes(r))};return q};
   q.upsert=row=>{db[table]=(db[table]||[]).filter(r=>!(r.team_id===row.team_id&&r.activity_key===row.activity_key));db[table].push(row);rows=[row];return q};
   q.then=(ok,bad)=>{change?.();return Promise.resolve(window.failCalendar&&table==='kappy_calendar_entries'?{error:Error('offline')}:{count:0,data:one?rows[0]??null:rows}).then(ok,bad)};
   return q;
  };
  const {mountLiveWorkspace}=await import('/live-workspace.js');
  const rpc=async(name,args)=>{
   if(name==='kappy_pending_requests')return {data:[{user_id:'new',display_name:'Test New',contact:'new@example.test'}]};
   if(name==='kappy_set_limits'){sent.push(args);db.kappy_work_limits=[{team_id:'t',user_id:args.p_user,max_hours:args.p_hours,max_days:args.p_days,min_rest:args.p_rest}];return {data:null}}
   if(name==='kappy_set_backup'){db.kappy_members.find(m=>m.user_id===args.p_user).backup=args.p_backup;return {data:null}}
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
 await page.getByRole('button',{name:'💧 Had water',exact:true}).tap();await page.getByText(/Had water recorded at/).waitFor();
 assert.equal(await page.evaluate(()=>db.kappy_activity_events.length),1,'one tap records one activity');

 // Details: after a tap, or by pressing and holding a button. A hold never records a second plain tap.
 const last=()=>page.evaluate(()=>db.kappy_activity_events.at(-1)),count=()=>page.evaluate(()=>db.kappy_activity_events.length);
 const card=page.locator('.kappy-details');await shot('after-tap');
 await page.getByRole('button',{name:'Add details'}).tap();await shot('water-details');
 await card.getByRole('button',{name:'2 cups'}).tap();await card.getByRole('button',{name:'Save',exact:true}).tap();
 await page.getByText('Details added to Had water').waitFor();assert.equal(await count(),1);assert.equal((await last()).amount,2);
 const press=async name=>{const b=page.getByRole('button',{name,exact:true});await b.scrollIntoViewIfNeeded();const r=await b.boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await card.waitFor();await page.mouse.up()};
 await press('💊 Medication');assert.equal(await count(),1,'holding saves nothing by itself');
 await card.getByLabel('Medication and dose').fill('Sample tablet, 10 mg\nSample drops, 2 drops');await shot('medication-details');
 await card.getByRole('button',{name:'Save',exact:true}).tap();await page.getByText(/Medication recorded at/).waitFor();
 assert.equal(await count(),2);assert.equal((await last()).details,'Sample tablet, 10 mg\nSample drops, 2 drops');
 await press('💊 Medication');await card.getByRole('button',{name:'Sample drops, 2 drops'}).tap();
 assert.equal(await card.getByLabel('Medication and dose').inputValue(),'Sample drops, 2 drops','a recent medication fills in with one tap');
 await card.getByRole('button',{name:'Cancel'}).tap();assert.equal(await count(),2);
 await page.getByRole('button',{name:'💊 Medication',exact:true}).tap();await page.waitForFunction(()=>db.kappy_activity_events.length===3);assert.equal((await last()).activity_key,'medication','one tap records the time');
 await press('💩 BM');await shot('bm-details');await card.getByRole('button',{name:'Normal'}).tap();await card.getByRole('button',{name:'Save',exact:true}).tap();
 await page.waitForFunction(()=>db.kappy_activity_events.at(-1).details==='Normal');

 // The week: nothing is judged until a range is set, and problems come first.
 await page.evaluate(()=>{const add=(activity_key,day,amount)=>db.kappy_activity_events.push({id:crypto.randomUUID(),team_id:'t',author_id:'me',activity_key,activity_label:activity_key,occurred_at:`2026-12-${day}T17:00:00.000Z`,amount});
  [40,75,110,50,100,120,135].forEach((n,i)=>add('nap',21+i,n));[6,7,5,null,6,4,7].forEach((n,i)=>n&&add('water',21+i,n));[20,25,18,30,10,35,28].forEach((n,i)=>add('walk',21+i,n));
  for(let d=21;d<28;d++){for(let n=0;n<(d===23?2:3);n++)add('meal',d,null);if(d!==24)add('outside',d,null);add('medication',d,null);if(d%2)add('bm',d,null)}});
 await page.getByRole('button',{name:'See the week'}).tap();await page.getByRole('heading',{name:'This week'}).waitFor();
 assert.equal(await about.isVisible(),false,'the week has the screen to itself');
 await page.getByRole('button',{name:'Previous week'}).tap();await page.getByRole('heading',{name:'Last week'}).waitFor();await page.getByText('Dec 21 to Dec 27').waitFor();
 await page.locator('.kappy-week-bar').first().waitFor();assert.equal(await page.locator('.kappy-week-card svg').count(),0,'no symbols without ranges');
 assert.equal(await page.getByText('Set a range').count(),0,'caregivers cannot set ranges');
 await page.evaluate(()=>{db.role='admin'});await page.getByRole('button',{name:'‹ Tap & Track'}).tap();await page.getByText('Refresh shared records').click();await about.waitFor();
 await page.getByRole('button',{name:'See the week'}).tap();await page.getByRole('button',{name:'Previous week'}).tap();await page.getByRole('heading',{name:'Last week'}).waitFor();await page.locator('.kappy-week-bar').first().waitFor();await shot('week-no-ranges');
 const naps=page.getByRole('region',{name:'Naps'});await naps.getByText('Set a range').tap();
 await naps.getByLabel('Lowest, minutes a day').fill('20');await naps.getByLabel('Highest, minutes a day').fill('60');await naps.getByRole('button',{name:'Save range'}).tap();
 await naps.getByText('Range: 20 to 60 minutes a day').waitFor();await naps.getByText('Above range on 5 days').waitFor();
 await page.evaluate(()=>{for(const [activity_key,low,high] of [['water',6,8],['walk',15,40],['meal',3,3],['outside',1,3],['medication',1,1]])db.kappy_care_ranges.push({team_id:'t',activity_key,low,high})});
 await page.getByRole('button',{name:'Next week'}).tap();await page.getByRole('heading',{name:'This week'}).waitFor();await page.getByRole('button',{name:'Previous week'}).tap();await page.getByRole('button',{name:/Needs attention/}).waitFor();
 assert.match(await page.locator('.kappy-week-card').first().innerText(),/Naps/);await page.waitForFunction(()=>/On track/.test(document.querySelector('.kappy-week-top').innerText));
 assert.match(await page.locator('.kappy-week-top').innerText(),/Keep an eye on\s+Water/);
 await naps.getByRole('button',{name:/^Wednesday/}).tap();await naps.getByText('Wednesday: 110 minutes, far above range').waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'nothing runs off the side');
 if(process.env.SHOTS){await page.mouse.move(0,0);await naps.getByRole('button',{name:/^Wednesday/}).tap();const bar=await page.addStyleTag({content:'html #live-workspace .kappy-live-nav.kappy-live-nav{display:none!important}*{-webkit-tap-highlight-color:transparent}'});await page.waitForTimeout(400);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:process.env.SHOTS+'/week.png',fullPage:true});await bar.evaluate(n=>n.remove())}
 await page.getByRole('button',{name:'‹ Tap & Track'}).tap();assert.equal(await about.isVisible(),true);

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
 // The Care Steward marks who is a backup.
 await page.getByRole('button',{name:'View profile: Test Day'}).click();await page.getByRole('button',{name:'Make a backup'}).click();
 await page.locator('.kappy-member-row',{hasText:'Test Day'}).filter({hasText:'Backup'}).waitFor();
 await tab('people');await page.getByRole('button',{name:'View profile: Test Day'}).click();if(process.env.SHOT)await page.screenshot({path:process.env.SHOT});
 await page.getByRole('button',{name:'Make a regular'}).click();
 // Work limits: set, saved as typed, and an empty box means no limit.
 const openLimits=async()=>{await tab('people');await page.getByRole('button',{name:'View profile: Test Night'}).click();await page.getByRole('button',{name:'Work limits'}).click()};
 await page.evaluate(()=>{window.sent=[]});await openLimits();await page.getByLabel('Most hours a week').fill('40');await page.getByLabel('Hours of rest between shifts').fill('8');
 if(process.env.SHOT)await page.screenshot({path:process.env.SHOT.replace('.png','-limits.png')});
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByText('Saved.',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>sent),[{p_team:'t',p_user:'night',p_hours:40,p_days:null,p_rest:8}]);
 await page.getByRole('button',{name:'Close',exact:true}).click();await openLimits();assert.equal(await page.getByLabel('Most hours a week').inputValue(),'40');await page.getByRole('button',{name:'Close',exact:true}).click();
await page.locator('.kappy-member-row',{hasText:'Backup'}).waitFor({state:'detached'});
 assert.deepEqual(errors,[]);
 console.log('PASS: calendar shows every shift with names and times on the right days; Send works on the first tap; Tap & Track and the deleted-team notice stay out of the way');
}finally{await browser.close();server.close()}
