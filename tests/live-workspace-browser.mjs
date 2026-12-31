// Opens the signed-in workspace on a phone-sized screen with made-up people and an in-memory database.
import {chromium,devices} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
const files={'/styles.css':'text/css','/assets/kappy-sprt(1).png':'image/png'};
for(const f of ['supabase/functions/_shared/weekly-statement','live-workspace','calendar-days','schedule-requests','shift-offers','call-outs','work-limits','ai-pilot','communication-guardian','team-notifications','hours-view','work-records','calendar-billing','monthly-statements','payments','pay-approvals','team-deletion','care-items','care-details','care-week','care-fixes','meal-photos','clock'])files['/'+f+'.js']='text/javascript';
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
  // Until the clock's own test, everyone counts as on shift.
  const offShift=at=>Boolean(window.clockOn)&&!(db.kappy_clock_entries||[]).some(c=>c.user_id==='me'&&(!c.ended_at||(at>=c.started_at&&at<=c.ended_at)));
  const from=table=>{
   let rows=[...(db[table]||[])],one=false;const q={};
   for(const m of ['select','order','limit','filter','match','in','neq'])q[m]=()=>q;
   q.eq=(k,v)=>{rows=rows.filter(r=>!(k in r)||r[k]===v);return q};
   q.is=(k,v)=>{if(table==='kappy_clock_entries')rows=rows.filter(r=>(r[k]??null)===v);return q};
   q.lt=(k,v)=>{rows=rows.filter(r=>r[k]<v);return q};q.gt=(k,v)=>{rows=rows.filter(r=>r[k]>v);return q};
   q.range=(a,b)=>{rows=rows.slice(a,b+1);return q};q.maybeSingle=()=>{one=true;return q};
   q.gte=(k,v)=>{rows=rows.filter(r=>r[k]>=v);return q};q.single=q.maybeSingle;
   q.insert=row=>{const saved={id:crypto.randomUUID(),created_at:new Date().toISOString(),...(['kappy_activity_events','kappy_wellbeing'].includes(table)?{off_shift:offShift(row.occurred_at)}:{}),...row};(db[table]??=[]).push(saved);rows=[saved];return q};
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
   const table={activity:'kappy_activity_events',checkin:'kappy_wellbeing'},log=db.log??=[];
   const correct=(kind,patch)=>{const r=db[table[kind]].find(r=>r.id===args.p_id);log.unshift({change_id:log.length+1,kind,action:'corrected',actor:'me',changed_at:new Date().toISOString(),before:{...r},restore_until:null});Object.assign(r,patch,{corrected_at:new Date().toISOString()});return {data:null}};
   if(name==='kappy_correct_activity')return window.refuse?{error:{code:'P0001',message:'You cannot change this entry'}}:correct('activity',{occurred_at:args.p_at,amount:args.p_amount,details:args.p_details});
   if(name==='kappy_correct_checkin')return correct('checkin',{observed_on:args.p_on,mood:args.p_mood,steps:args.p_steps});
   if(name==='kappy_remove_care_entry'){const t=table[args.p_kind],before=db[t].find(r=>r.id===args.p_id);db[t]=db[t].filter(r=>r!==before);log.unshift({change_id:log.length+1,kind:args.p_kind,action:'removed',actor:'me',changed_at:new Date().toISOString(),before,restore_until:'2027-01-11T15:00:00Z'});return {data:log[0].change_id}}
   if(name==='kappy_restore_care_entry'){const c=log.find(c=>c.change_id===args.p_change);db[table[c.kind]].push(c.before);db.log=log.filter(x=>x!==c);return {data:null}}
   if(name==='kappy_set_meal_photo'){if(window.refuse)return {error:{code:'P0001',message:'This meal is no longer here'}};db.kappy_activity_events.find(r=>r.id===args.p_id)['photo_'+args.p_when]=args.p_path;return {data:null}}
   if(name==='kappy_on_shift'){(window.asked??=[]).push(args.p_at);return window.shiftDown?{error:Error('offline')}:{data:!offShift(args.p_at)}}
   // Stands in for the clock's own rules, which the database tests check.
   if(name.includes('clock')){const all=db.kappy_clock_entries??=[],now=new Date().toISOString(),open=all.find(c=>!c.ended_at),one=all.find(c=>c.id===args.p_id);
    if(name==='kappy_clock_in'){const started_at=args.p_at||now;if(open)open.ended_at=started_at;const c={id:crypto.randomUUID(),team_id:'t',user_id:'me',started_at,ended_at:null,created_at:now};all.push(c);return {data:{...c}}}
    if(name==='kappy_clock_out'){open.ended_at=now;return {data:{...open}}}
    if(name==='kappy_correct_clock')Object.assign(one,{started_at:args.p_start,ended_at:args.p_end,corrected_at:now});else all.splice(all.indexOf(one),1);return {data:null}}
   if(name==='kappy_care_changes')return {data:log};
   return {data:people.map(([user_id,display_name])=>({user_id,display_name,role:db.role||'caregiver'}))};
  };
  // Stands in for the private photo store.
  const store=window.store={},storage={from:()=>({
   upload:async(path,blob)=>{if(window.failUpload)return {error:Error('offline')};store[path]=blob;return {data:{path}}},
   createSignedUrl:async path=>store[path]?{data:{signedUrl:URL.createObjectURL(store[path])}}:{error:Error('missing')},
   remove:async paths=>{for(const p of paths)delete store[p];return {data:[]}}
  })};
  mountLiveWorkspace({from,rpc,storage},document.getElementById('live-workspace'),{id:'me',user_metadata:{kappy_display_name:'Test Me'}});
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

 // Undo takes back the last tap, and Restore brings it back.
 const bar=page.locator('.kappy-activity-panel>.kappy-activity-status'),list=page.locator('.kappy-opener',{hasText:'See and fix entries'}),entry=t=>list.locator('.kappy-entry',{hasText:t});
 await page.getByRole('button',{name:'🍽️ Ate a meal',exact:true}).tap();await bar.getByText(/Ate a meal recorded at/).waitFor();assert.equal(await count(),5);await shot('after-tap-undo');
 await bar.getByRole('button',{name:'Undo'}).tap();await bar.getByText('Ate a meal removed').waitFor();assert.equal(await count(),4);
 await bar.getByRole('button',{name:'Restore'}).tap();await bar.getByText('Ate a meal restored').waitFor();assert.equal(await count(),5);

 // One list holds taps and check-ins. "Not great" is saved as a word the database accepts.
 await page.getByRole('button',{name:'😟 Not great'}).tap();await page.getByText('Add details (optional)').tap();await page.getByLabel('Steps (optional)').fill('1200');
 await page.getByRole('button',{name:'Save check-in'}).tap();await page.getByText('Check-in saved').waitFor();
 assert.equal(await page.evaluate(()=>db.kappy_wellbeing[0].mood),'low');
 // Caregivers cannot change other people's entries, or their own after 7 days.
 await page.evaluate(()=>{for(const [id,author_id,created_at] of [['theirs','day','2026-12-28T14:00:00Z'],['week-old','me','2026-12-20T14:00:00Z']])db.kappy_activity_events.push({id,team_id:'t',author_id,activity_key:'custom_x',activity_label:id,occurred_at:'2026-12-20T14:00:00Z',created_at})});
 assert.equal(await list.locator('.kappy-entry').count(),0,'the list starts closed');await list.getByText('See and fix entries').tap();
 await list.getByRole('heading',{name:'Today, Dec 28'}).waitFor();assert.match(await entry('Check-in').innerText(),/Not great · 1,200 steps/);assert.match(await entry('Had water').innerText(),/10:00\sAM · 2 cups/);
 for(const t of ['theirs','week-old'])assert.equal(await entry(t).getByRole('button').count(),0,t+' cannot be changed');
 for(const b of [entry('BM').getByRole('button',{name:/^Edit/}),entry('BM').getByRole('button',{name:/^Remove/})]){const r=await b.boundingBox();assert.ok(r.height>=44&&r.width>=44,'easy to tap')}

 // The red X removes at once; the row stays put with Restore.
 await entry('BM').getByRole('button',{name:/^Remove BM/}).tap();await entry('BM').getByText('Removed by you. Restore until Jan 11').waitFor();assert.equal(await count(),6);
 await list.scrollIntoViewIfNeeded();await page.evaluate(()=>document.querySelector('.kappy-activity-panel>.kappy-opener').scrollIntoView());await shot('entries-list');
 await entry('BM').getByRole('button',{name:/^Restore BM/}).tap();await entry('BM').getByRole('button',{name:/^Remove BM/}).waitFor();assert.equal(await count(),7);

 // Tapping an entry corrects it. It starts from what was saved, and an untouched time stays exactly as it was.
 const find=key=>page.evaluate(k=>db.kappy_activity_events.find(r=>r.activity_key===k),key),was=await find('water');
 await entry('Had water').getByRole('button',{name:/^Edit/}).tap();
 assert.equal(await card.getByRole('button',{name:'2 cups'}).getAttribute('aria-pressed'),'true','the saved amount is filled in');
 await card.getByRole('button',{name:'½ cup'}).tap();await shot('correct-water');await card.getByRole('button',{name:'Save',exact:true}).tap();await entry('Had water').getByText('0.5 cups (corrected)').waitFor();
 assert.deepEqual([(await find('water')).amount,(await find('water')).occurred_at],[.5,was.occurred_at]);
 await entry('Had water').getByRole('button',{name:/^Edit/}).tap();await card.getByText('Before you corrected it: Dec 28, 10:00 AM · 2 cups').waitFor();await card.getByRole('button',{name:'Cancel'}).tap();
 await entry('BM').getByRole('button',{name:/^Edit/}).tap();assert.equal(await card.getByRole('button',{name:'Normal'}).getAttribute('aria-pressed'),'true');
 await card.getByLabel('Note (optional)').fill('After lunch');await card.getByLabel('When').fill('2026-12-28T09:15');await card.getByRole('button',{name:'Save',exact:true}).tap();await entry('BM').getByText(/9:15\sAM · Normal · After lunch/).waitFor();
 assert.equal((await find('bm')).occurred_at,'2026-12-28T14:15:00.000Z');
 await page.evaluate(()=>{window.refuse=true});await entry('BM').getByRole('button',{name:/^Edit/}).tap();await card.getByRole('button',{name:'Loose'}).tap();await card.getByRole('button',{name:'Save',exact:true}).tap();
 await card.getByText('You cannot change this entry.').waitFor();await page.evaluate(()=>{window.refuse=false});await card.getByRole('button',{name:'Cancel'}).tap();
 await entry('Check-in').getByRole('button',{name:/^Edit/}).tap();await card.getByRole('button',{name:'😊 Good'}).tap();await card.getByLabel('Steps (optional)').fill('1500');await shot('correct-checkin');
 await card.getByRole('button',{name:'Save',exact:true}).tap();await entry('Check-in').getByText('Good · 1,500 steps (corrected)').waitFor();
 await page.evaluate(()=>{db.kappy_activity_events.push(...Array.from({length:35},(_,i)=>({id:'e'+i,team_id:'t',author_id:'me',activity_key:'walk',activity_label:'Went for a walk',occurred_at:'2026-12-01T12:00:00Z',created_at:'2026-12-01T12:00:00Z'})))});
 await tab('home');await tab('wellbeing');await list.getByText('See and fix entries').tap();await list.getByText('See and fix entries').tap();await list.getByRole('button',{name:'Show earlier'}).tap();
 await page.waitForFunction(()=>document.querySelectorAll('.kappy-entry').length>30);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'nothing runs off the side');
 await page.evaluate(()=>{db.kappy_activity_events=[]});await list.getByText('See and fix entries').tap();

 // Meal photos: one before eating, one after. The tap alone still records the meal.
 const plate=async left=>{const art=await browser.newPage();await art.setViewportSize({width:1600,height:1200});await art.setContent(`<body style="margin:0"><svg width="1600" height="1200" viewBox="0 0 800 600"><rect width="800" height="600" fill="#b98a5e"/><g stroke="#a87a50" stroke-width="3"><path d="M0 120H800M0 300H800M0 480H800"/></g><rect x="60" y="150" width="16" height="320" rx="8" fill="#d8dcdf"/><rect x="722" y="150" width="18" height="320" rx="9" fill="#d8dcdf"/><circle cx="400" cy="300" r="250" fill="#fff"/><circle cx="400" cy="300" r="190" fill="#f3f1ea"/>${left?'<ellipse cx="315" cy="235" rx="60" ry="32" fill="#c9873f"/><path d="M430 345q50-30 90 5q10 40-40 45q-50 0-50-50" fill="#f6e3a1"/><g fill="#4d9a3f"><circle cx="330" cy="385" r="15"/><circle cx="360" cy="398" r="14"/></g>':'<ellipse cx="330" cy="235" rx="115" ry="68" fill="#c9873f"/><ellipse cx="320" cy="222" rx="82" ry="38" fill="#dba25c"/><path d="M400 320q60-60 130 0q30 80-50 100q-90 0-80-100" fill="#f6e3a1"/><g fill="#4d9a3f"><circle cx="280" cy="365" r="18"/><circle cx="318" cy="352" r="18"/><circle cx="300" cy="398" r="18"/><circle cx="340" cy="390" r="18"/><circle cx="362" cy="358" r="16"/><circle cx="350" cy="425" r="16"/></g>'}</svg>`);const buffer=await art.screenshot();await art.close();return {name:'plate.png',mimeType:'image/png',buffer}};
 const full=await plate(false),eaten=await plate(true),photograph=async(button,file)=>{const [camera]=await Promise.all([page.waitForEvent('filechooser'),button.tap()]);assert.equal(await camera.element().getAttribute('capture'),'environment','the camera opens');await camera.setFiles(file)};
 const open=page.locator('.kappy-open-meal'),meal=()=>page.evaluate(()=>db.kappy_activity_events.find(r=>r.activity_key==='meal'));
 await page.getByRole('button',{name:'🍽️ Ate a meal',exact:true}).tap();await bar.getByText(/Ate a meal recorded at/).waitFor();assert.equal(await count(),1,'the meal is recorded without a photo');assert.equal(await open.count(),0);
 await shot('meal-tapped');
 await page.evaluate(()=>{window.failUpload=true});await photograph(bar.getByRole('button',{name:'📷 Photo before eating'}),full);await bar.getByText('Photo not saved. The meal is still recorded.').waitFor();assert.equal(await count(),1);
 await page.evaluate(()=>{window.failUpload=false});await photograph(bar.getByRole('button',{name:'📷 Photo before eating'}),full);await bar.getByText('Photo saved with the meal').waitFor();
 const kept=await page.evaluate(async()=>{const [path,blob]=Object.entries(store)[0],p=await createImageBitmap(blob);return {path,type:blob.type,size:blob.size,width:p.width,height:p.height}});
 assert.match(kept.path,/^t\/me\/[0-9a-f-]{36}\.jpg$/);assert.deepEqual([kept.type,kept.width,kept.height],['image/jpeg',1024,768],'the picture is shrunk');assert.ok(kept.size<300000);
 await open.getByText(/Meal at 10:00\sAM/).waitFor();await page.evaluate(()=>scrollTo(0,0));await shot('meal-open');
 await page.evaluate(()=>{window.refuse=true});await photograph(open.getByRole('button'),eaten);await open.getByText('This meal is no longer here.').waitFor();assert.equal(await page.evaluate(()=>Object.keys(store).length),1,'a refused upload is cleaned up');await page.evaluate(()=>{window.refuse=false});
 await photograph(open.getByRole('button',{name:'📷 After eating'}),eaten);await open.waitFor({state:'detached'});assert.ok((await meal()).photo_after);
 await list.getByText('See and fix entries').tap();const both=entry('Ate a meal').getByRole('button',{name:/^See the photos/});await both.waitFor();
 await page.waitForFunction(()=>[...document.querySelectorAll('.kappy-photo-strip img')].every(i=>i.naturalWidth));await page.evaluate(()=>document.querySelector('.kappy-activity-panel>.kappy-opener').scrollIntoView());await shot('meal-entry');
 await both.tap();await card.getByText('After eating').waitFor();assert.equal(await card.locator('img').count(),2);await shot('meal-large');await card.getByRole('button',{name:'Close'}).tap();
 await entry('Ate a meal').getByRole('button',{name:/^Remove/}).tap();await entry('Ate a meal').getByRole('button',{name:/^Restore/}).tap();await both.waitFor();
 // From the details card: nothing is sent until Save, and a photo that fails does not record the meal twice.
 await press('🍽️ Ate a meal');await card.getByRole('button',{name:'Half'}).tap();await photograph(card.getByRole('button',{name:'Take photo: Before eating'}),full);await card.getByRole('button',{name:'Retake photo: Before eating'}).waitFor();await shot('meal-details');
 assert.equal(await count(),1);await page.evaluate(()=>{window.failUpload=true});await card.getByRole('button',{name:'Save',exact:true}).tap();await card.getByText(/^Not saved/).waitFor();
 await page.evaluate(()=>{window.failUpload=false});await card.getByRole('button',{name:'Save',exact:true}).tap();await card.waitFor({state:'detached'});assert.equal(await count(),2,'one meal, not two');assert.ok((await last()).photo_before);
 await entry('Half').getByRole('button',{name:/^Edit/}).tap();await card.getByRole('button',{name:'Remove photo: Before eating'}).tap();await card.getByRole('button',{name:'Save',exact:true}).tap();await card.waitFor({state:'detached'});assert.equal((await last()).photo_before,null);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'nothing runs off the side');
 await page.evaluate(()=>{db.kappy_activity_events=[]});await list.getByText('See and fix entries').tap();

 // The clock. One tap clocks in when nobody is on it; taking over from someone asks first.
 const iso=t=>'2026-12-28T'+t+':00.000Z',clock=page.locator('.kappy-clock'),clocks=()=>page.evaluate(()=>db.kappy_clock_entries),offClock=()=>page.evaluate(()=>{window.clockOn=true;db.kappy_clock_entries=[]});
 await offClock();await tab('home');await clock.getByText('Nobody is clocked in').waitFor();
 await clock.getByRole('button',{name:'Clock in'}).tap();await clock.getByText('You’re on the clock').waitFor();await clock.getByText(/Clocked in at 10:00\sAM/).waitFor();await shot('clock-on');
 await clock.getByRole('button',{name:'Undo'}).tap();await clock.getByText('Nobody is clocked in').waitFor();assert.equal((await clocks()).length,0);
 await page.evaluate(started_at=>{db.kappy_clock_entries=[{id:'c1',team_id:'t',user_id:'day',started_at,ended_at:null,created_at:started_at}]},iso('13:00'));
 await tab('home');await clock.getByText('Test Day is on the clock').waitFor();await clock.getByText(/Since 8:00\sAM/).waitFor();
 await clock.getByRole('button',{name:'Clock in'}).tap();await card.getByText('Clocking in ends Test Day’s shift').waitFor();await shot('clock-take-over');assert.equal((await clocks()).length,1,'nothing changes before the answer');
 await card.getByRole('button',{name:'Cancel'}).tap();assert.equal((await clocks())[0].ended_at,null);
 await clock.getByRole('button',{name:'Clock in'}).tap();await card.getByLabel('I started').fill('2026-12-28T09:30');await card.getByRole('button',{name:'Clock in'}).tap();await clock.getByText(/Since 9:30\sAM/).waitFor();
 assert.deepEqual((await clocks()).map(c=>[c.user_id,c.started_at,c.ended_at]),[['day',iso('13:00'),iso('14:30')],['me',iso('14:30'),null]]);
 await clock.getByRole('button',{name:'Change time'}).tap();await card.getByLabel('Started').fill('2026-12-28T09:45');await card.getByRole('button',{name:'Save',exact:true}).tap();await clock.getByText(/Since 9:45\sAM/).waitFor();
 await clock.getByRole('button',{name:'Clock out'}).tap();await clock.getByText(/Clocked out at 10:00\sAM/).waitFor();await clock.getByText('Nobody is clocked in').waitFor();
 await page.evaluate(()=>{db.kappy_clock_entries=[{id:'c2',team_id:'t',user_id:'me',started_at:'2026-12-27T13:00:00.000Z',ended_at:null,created_at:'2026-12-27T13:00:00.000Z'}]});await tab('home');await clock.getByText('Did you forget to clock out?').waitFor();
 await tab('payroll');const times=page.locator('.kappy-opener',{hasText:'See and fix clock times'});await times.getByText('See and fix clock times').tap();await times.getByText('still on the clock').waitFor();
 await times.getByRole('button',{name:/^Correct/}).tap();await card.getByLabel(/^Finished/).fill('2026-12-27T20:00');await card.getByRole('button',{name:'Save',exact:true}).tap();await times.getByText('12 hours (corrected)').waitFor();await times.scrollIntoViewIfNeeded();await shot('clock-times');
 page.once('dialog',d=>d.accept());await times.getByRole('button',{name:/^Remove/}).tap();await times.getByText('No clock times yet.').waitFor();

 // Not clocked in: Kappy asks before saving. Clocking in saves it unmarked; "Record anyway" marks it, and the question waits an hour.
 await page.evaluate(()=>{db.kappy_wellbeing=[]});await offClock();await tab('wellbeing');const water=page.getByRole('button',{name:'💧 Had water',exact:true}),anyway=card.getByRole('button',{name:'Record anyway'});
 await water.tap();await card.getByRole('heading',{name:'You’re not clocked in'}).waitFor();assert.equal(await count(),0,'nothing is saved before the answer');await shot('off-shift-ask');
 await card.getByRole('button',{name:'Cancel'}).tap();await bar.getByText('Had water not recorded').waitFor();assert.equal(await count(),0);
 await page.evaluate(started_at=>{db.kappy_clock_entries=[{id:'c3',team_id:'t',user_id:'day',started_at,ended_at:null}]},iso('13:00'));await water.tap();await card.getByText('Clocking in ends Test Day’s shift.').waitFor();
 await card.getByRole('button',{name:'Clock in and save'}).tap();await bar.getByText(/Had water recorded at/).waitFor();assert.deepEqual([await count(),(await last()).off_shift,(await clocks())[0].ended_at],[1,false,iso('15:00')]);
 await offClock();await page.evaluate(()=>{db.kappy_activity_events=[]});
 await press('💧 Had water');await card.getByRole('button',{name:'1 cup',exact:true}).tap();await card.getByRole('button',{name:'Save',exact:true}).tap();await anyway.waitFor();
 assert.ok((await page.evaluate(()=>asked.at(-1))).startsWith('2026-12-28T15:00'),'the time of the care is checked too');
 await card.last().getByRole('button',{name:'Cancel'}).tap();await card.getByText('Not saved yet.',{exact:true}).waitFor();assert.equal(await count(),0,'the details stay open and unsaved');
 await card.getByRole('button',{name:'Save',exact:true}).tap();await anyway.tap();await bar.getByText(/Had water recorded at 10:00\sAM, off shift/).waitFor();assert.deepEqual([await count(),(await last()).amount],[1,1]);
 await water.tap();await page.waitForFunction(()=>db.kappy_activity_events.length===2);assert.equal(await card.count(),0,'not asked again right away');
 await page.clock.setFixedTime(new Date('2026-12-28T16:01:00Z'));await page.getByRole('button',{name:'😊 Good'}).tap();await page.getByRole('button',{name:'Save check-in'}).tap();await anyway.tap();await page.getByText('Check-in saved, off shift').waitFor();
 await list.getByText('See and fix entries').tap();await entry('Check-in').getByText('Off shift').waitFor();assert.equal(await list.getByText('Off shift').count(),3);await page.evaluate(()=>document.querySelector('.kappy-activity-panel>.kappy-opener').scrollIntoView());await shot('off-shift-entries');
 // Fixing an entry needs no shift, and a failed check never blocks a record.
 await page.clock.setFixedTime(new Date('2026-12-28T17:02:00Z'));await entry('1 cup').getByRole('button',{name:/^Edit/}).tap();await card.getByRole('button',{name:'2 cups'}).tap();await card.getByRole('button',{name:'Save',exact:true}).tap();await entry('2 cups').waitFor();
 await page.evaluate(()=>{window.shiftDown=true});await water.tap();await page.waitForFunction(()=>db.kappy_activity_events.length===3);assert.equal(await card.count(),0);
 await page.evaluate(()=>{window.clockOn=window.shiftDown=false;db.kappy_activity_events=[];db.kappy_wellbeing=[]});await page.clock.setFixedTime(new Date('2026-12-28T15:00:00Z'));await list.getByText('See and fix entries').tap();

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
 // A mistake is fixed where it shows, and the chart follows.
 await naps.locator('.kappy-entry').scrollIntoViewIfNeeded();await shot('week-day-entries');
 await naps.getByRole('button',{name:/^Edit nap, Dec 23, 12:00 PM/}).tap();await card.getByRole('button',{name:'30 min',exact:true}).tap();await card.getByRole('button',{name:'Save',exact:true}).tap();
 await naps.getByText('Wednesday: 30 minutes, in range').waitFor();await naps.getByText('(corrected)').waitFor();
 await naps.getByRole('button',{name:'Remove nap, Dec 23, 12:00 PM'}).tap();await naps.getByText('Wednesday: no record').waitFor();
 await naps.getByRole('button',{name:'Restore nap, Dec 23, 12:00 PM'}).tap();await naps.getByText('Wednesday: 30 minutes, in range').waitFor();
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
