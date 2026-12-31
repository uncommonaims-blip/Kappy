import {mountAiPilot} from './ai-pilot.js';
import {mountCommunicationCoach} from './communication-guardian.js?v=0.9.17';
import {showWorkLimits} from './work-limits.js?v=0.9.42-beta';
import {mountTeamNotifications} from './team-notifications.js?v=0.9.42-beta';
import { mountWorkRecords } from "./work-records.js?v=0.9.42-beta";
import { isoDay, monthOf, onDay, describeEntry, loadMonth } from "./calendar-days.js?v=0.9.42-beta";
import {loadDeletedTeams,deletedTeams,deleteTeam} from './team-deletion.js?v=0.9.42-beta';
import {careItems,itemFor,describeDetails} from './care-items.js?v=0.9.42-beta';
import {tapOrHold,openDetails} from './care-details.js?v=0.9.42-beta';
import {careFixes,moods} from './care-fixes.js?v=0.9.42-beta';
import {mealPhotos} from './meal-photos.js?v=0.9.42-beta';
import {careShift} from './care-shift.js?v=0.9.42-beta';
import {mountFoodMonth} from './food-month.js?v=0.9.42-beta';
import {mountCareWeek} from './care-week.js?v=0.9.42-beta';
// Private beta workspace: all reads and writes use the signed-in Supabase session and RLS.
export function mountLiveWorkspace(client, host, user) {
  host.replaceChildren();
  if (!user) return;
  const root=document.createElement('section');
  root.className='card';
  root.setAttribute('aria-label','Live care team workspace');
  host.append(root);
  let inboxReset=null, calendarReload=null, directName='', chatOpen=false, teamId=null, channel='general', activeTab=host.dataset.initialTab||'home', viewMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1), selectedDay=null;
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
  const message=text=>{const p=el('p',text);p.setAttribute('role','status');return p};
  const notice=text=>{const p=message(text);p.className='kappy-notice';return p};
  // A heading with a small "i" button; the explanation stays hidden until it is tapped.
  const titleWithInfo=(title,text)=>{
    const row=el('div'),button=el('button'),mark=el('span','i'),info=el('p',text);
    row.className='kappy-title-row';button.type='button';button.className='kappy-info';button.setAttribute('aria-label','About '+title);button.setAttribute('aria-expanded','false');mark.setAttribute('aria-hidden','true');button.append(mark);
    info.className='kappy-info-text';info.hidden=true;
    button.onclick=()=>{info.hidden=!info.hidden;button.setAttribute('aria-expanded',String(!info.hidden))};
    row.append(el('h3',title),button);return [row,info];
  };
  async function call(promise){const {data,error}=await promise;if(error)throw error;return data}
  let chatSubscription=null;
  async function refresh(){
    if(chatSubscription){client.removeChannel(chatSubscription);chatSubscription=null}
    root.replaceChildren();
    if(new URLSearchParams(location.search).get('aiPilot')==='1')mountAiPilot(client,root);
    try {
      const token=sessionStorage.getItem('kappy-invite');
      if(token){
        try{const state=await call(client.rpc('kappy_request_join',{p_token:token,p_name:user.user_metadata?.kappy_display_name||'Caregiver'}));sessionStorage.removeItem('kappy-invite');const url=new URL(location.href);url.searchParams.delete('invite');history.replaceState(null,'',url);root.append(notice(state==='pending'?'Membership requested. Waiting for approval.':state==='declined'?'Membership request declined.':'Membership approved.'))}catch(err){root.append(notice('Invitation: '+err.message));}
      }
      const requests=await call(client.from('kappy_join_requests').select('status').eq('user_id',user.id));
      const teams=await call(client.from('kappy_teams').select('id,name').order('created_at'));
      const deleted=await loadDeletedTeams(client);
      if(!teams.length){
        root.append(deletedTeams(client,deleted,refresh));
        if(requests.length||token){root.append(message(requests.some(r=>r.status==='pending')?'Waiting for the Care Steward to approve you.':requests.some(r=>r.status==='declined')?'Membership request declined.':'No approved team access yet.'));const retry=el('button','Check membership status');retry.onclick=refresh;root.append(retry);return;}
        root.append(message('No care team yet. Create one to start sharing records.'));
        const form=el('form');const name=el('input');name.required=true;name.maxLength=100;name.placeholder='Care team name';name.setAttribute('aria-label','Care team name');
        const button=el('button','Create team');button.type='submit';form.append(name,button);root.append(form);
        form.addEventListener('submit',async e=>{e.preventDefault();button.disabled=true;try{await call(client.rpc('kappy_create_team',{p_name:name.value.trim()}));await refresh()}catch(err){root.append(message('Could not create team: '+err.message))}finally{button.disabled=false}});
        return;
      }
      if(!teams.some(t=>t.id===teamId))teamId=teams[0].id;
      const label=el('label','Active team ');const select=el('select');select.setAttribute('aria-label','Active team');
      for(const t of teams){const opt=el('option',t.name);opt.value=t.id;opt.selected=t.id===teamId;select.append(opt)}
      select.addEventListener('change',()=>{teamId=select.value;channel='general';chatOpen=false;directName='';refresh()});label.append(select);label.className='kappy-team-picker';if(teams.length>1)root.append(label);
      const welcome=el('div');welcome.className='care-welcome';welcome.append(el('span','Care for'),el('strong',teams.find(t=>t.id===teamId)?.name||'Your team'));root.append(welcome);
      const nav=el('nav');nav.className='kappy-live-nav';nav.setAttribute('aria-label','Care circle sections');
      const spriteNames={"home":"home","calendar":"calendar","messages":"messages","wellbeing":"care-notes","payroll":"hours","people":"team"};function sprite(id){const node=el('span');node.className='kappy-sprite';node.dataset.icon=spriteNames[id]||id;node.setAttribute('aria-hidden','true');return node}const panes={};const content=el('div');root.append(content,nav);
      for(const [id,name] of [['home','Home'],['calendar','Calendar'],['messages','Messages'],['wellbeing','Care Notes'],['payroll','My Hours'],['people','Team']]){
        const button=el('button');button.type='button';button.dataset.liveTab=id;button.setAttribute('aria-label',name);button.title=name;button.append(sprite(id));
        button.addEventListener('click',()=>openTab(id));nav.append(button);
        const pane=el('section');pane.className='care-pane';pane.dataset.pane=id;const heading=el('h2');heading.className='kappy-page-heading';heading.append(sprite(id),document.createTextNode(name));pane.append(heading);content.append(pane);panes[id]=pane;
      }
      // One-time notices belong to the screen they appeared on, so they go away when you move on.
      function openTab(id){activeTab=id;for(const n of root.querySelectorAll('.kappy-notice'))n.remove();if(id==='messages'){chatOpen=false;directName='';inboxReset?.()}if(id==='calendar')calendarReload?.();activate()}
      function activate(){for(const [id,pane] of Object.entries(panes))pane.hidden=id!==activeTab;for(const b of nav.querySelectorAll('button')){const selected=b.dataset.liveTab===activeTab;b.setAttribute('aria-current',selected?'page':'false');b.classList.toggle('active',selected)}window.scrollTo?.(0,0)}
      if(host.dataset.initialTab){activeTab=host.dataset.initialTab;delete host.dataset.initialTab}activate();
      // Four clear entry points, with the existing live screens one tap away.
      const home=panes.home;
      const intro=el('section');intro.className='kappy-home-intro';
      intro.append(el('h2','What would you like to do?'));
      home.append(intro);
      const choices=el('div');choices.className='kappy-home-choices';
      for(const [id,icon,label,hint] of [
        ['calendar','📅','Calendar',"See who's working"],
        ['messages','💬','Messages','Talk to the team'],
        ['wellbeing','❤️','Care Notes','Record a check-in'],
        ['payroll','🕒','My Hours','Record work and expenses']
      ]){
        const b=el('button');b.type='button';b.className='kappy-home-choice';
        const symbol=sprite(id);
        const name=el('strong',label);const sub=el('small',hint);
        b.append(symbol,name,sub);b.addEventListener('click',()=>openTab(id));choices.append(b);
      }
      home.append(choices);
      const help=el('p','Need to see the team? Tap Team below.');help.className='kappy-home-help';home.append(help);
      const participants=await call(client.rpc('kappy_member_directory',{p_team:teamId}));
      // Single-surface calendar: tap for details, hold to choose a range, then tap an action.
      const calendarPane=panes.calendar;
      const monthCard=el('section');monthCard.className='care-month-card kappy-compact-calendar';
      calendarPane.append(monthCard);
      let rangeStart=null,rangeEnd=null,rangeArmed=false,expandedDay=null,holdTimer=null,holdTriggered=false;
      const calendarStatus=el('p');calendarStatus.className='kappy-calendar-status';calendarStatus.setAttribute('role','status');
      const detail=el('div');detail.className='care-day-detail kappy-calendar-detail';
      const actions=el('div');actions.className='kappy-calendar-actions';
      const pretty=key=>new Date(key+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
      const nameOf=id=>id===user.id?'You':participants.find(m=>m.user_id===id)?.display_name||'Former member';
      // Months load on demand. A month maps to its entries, 'loading' or 'failed', so a gap is never shown as an empty day.
      let months=new Map();
      function needMonth(month){
        if(months.has(month))return;
        const cache=months;cache.set(month,'loading');
        loadMonth(client,teamId,month).then(rows=>cache.set(month,rows),()=>cache.set(month,'failed')).then(()=>{if(cache===months)drawMonth()});
      }
      const entriesFor=key=>{const rows=months.get(monthOf(key));return Array.isArray(rows)?rows.filter(x=>onDay(x,key)):[]};
      calendarReload=()=>{months=new Map();drawMonth()};
      function chooseDay(key){
        if(rangeArmed&&rangeStart){
          rangeEnd=key<rangeStart?rangeStart:key;
          if(key<rangeStart)rangeStart=key;
          rangeArmed=false;selectedDay=key;expandedDay=null;
        }else if(selectedDay===key){expandedDay=expandedDay===key?null:key}
        else{selectedDay=key;rangeStart=null;rangeEnd=null;expandedDay=null}
        drawMonth();
      }
      function armRange(key){selectedDay=key;rangeStart=key;rangeEnd=null;rangeArmed=true;expandedDay=null;drawMonth()}
      function drawMonth(){
        monthCard.replaceChildren();
        const shown=monthOf(isoDay(viewMonth)),selected=selectedDay||isoDay(new Date());
        needMonth(shown);needMonth(monthOf(selected));
        const heading=el('div');heading.className='care-month-heading';
        const prev=el('button','‹'),next=el('button','›');prev.type=next.type='button';
        prev.setAttribute('aria-label','Previous month');next.setAttribute('aria-label','Next month');
        const monthTitle=el('h3',viewMonth.toLocaleDateString(undefined,{month:'long',year:'numeric'}));
        prev.onclick=()=>{viewMonth=new Date(viewMonth.getFullYear(),viewMonth.getMonth()-1,1);drawMonth()};
        next.onclick=()=>{viewMonth=new Date(viewMonth.getFullYear(),viewMonth.getMonth()+1,1);drawMonth()};
        heading.append(prev,monthTitle,next);monthCard.append(heading);
        const grid=el('div');grid.className='care-month-grid';
        for(const d of ['S','M','T','W','T','F','S']){const label=el('span',d);label.className='care-weekday';grid.append(label)}
        const offset=viewMonth.getDay(),days=new Date(viewMonth.getFullYear(),viewMonth.getMonth()+1,0).getDate();
        for(let i=0;i<offset;i++)grid.append(el('span'));
        for(let day=1;day<=days;day++){
          const key=isoDay(new Date(viewMonth.getFullYear(),viewMonth.getMonth(),day));
          const btn=el('button',String(day));btn.type='button';btn.className='care-day';btn.dataset.liveDate=key;
          btn.setAttribute('aria-label',pretty(key)+'; long press to start date range');
          if(key===selectedDay)btn.classList.add('selected');
          if(key===isoDay(new Date()))btn.classList.add('today');
          if(rangeStart&&rangeEnd&&key>=rangeStart&&key<=rangeEnd)btn.classList.add('kappy-range-day');
          if(key===rangeStart)btn.classList.add('kappy-range-start');
          if(key===rangeEnd)btn.classList.add('kappy-range-end');
          if(rangeArmed&&key===rangeStart)btn.classList.add('kappy-range-armed');
          if(entriesFor(key).length){const dot=el('span');dot.className='care-event-dot';btn.append(dot)}
          btn.addEventListener('pointerdown',e=>{if(e.button!==0&&e.pointerType==='mouse')return;holdTriggered=false;clearTimeout(holdTimer);holdTimer=setTimeout(()=>{holdTriggered=true;armRange(key)},550)});
          for(const event of ['pointerup','pointercancel','pointerleave'])btn.addEventListener(event,()=>clearTimeout(holdTimer));
          btn.addEventListener('contextmenu',e=>{e.preventDefault();clearTimeout(holdTimer);holdTriggered=true;armRange(key)});
          btn.addEventListener('click',()=>{if(holdTriggered){holdTriggered=false;return}chooseDay(key)});
          grid.append(btn);
        }
        monthCard.append(grid);
        detail.replaceChildren();
        const state=months.get(monthOf(selected)),matches=entriesFor(selected);
        const shifts=matches.filter(x=>x.kind==='shift'),others=matches.filter(x=>x.kind!=='shift');
        const count=state==='loading'?'Loading…':state==='failed'?'Could not load':matches.length?matches.length+' item'+(matches.length===1?'':'s'):'Nothing scheduled';
        const summary=el('div');summary.className='kappy-calendar-summary';
        summary.append(el('span',pretty(selected)+' · '+count));
        if(others.length){const more=el('button',expandedDay===selected?'Less':'Info');more.type='button';more.setAttribute('aria-label','Show details for '+pretty(selected));more.onclick=()=>{expandedDay=expandedDay===selected?null:selected;drawMonth()};summary.append(more)}
        detail.append(summary);
        for(const item of shifts)detail.append(el('p',describeEntry(item,nameOf)));
        if(expandedDay===selected)for(const item of others)detail.append(el('p',describeEntry(item,nameOf)));
        if([months.get(shown),state].includes('failed')){const retry=el('button','Calendar did not load. Try again');retry.type='button';retry.onclick=calendarReload;detail.append(retry)}
        monthCard.append(detail);
        calendarStatus.textContent=rangeArmed?'Range started: '+pretty(rangeStart)+'. Tap an end date.':rangeStart&&rangeEnd?'Selected '+pretty(rangeStart)+' through '+pretty(rangeEnd):'Tap a day to select it. Hold a day to select a date range.';
        monthCard.append(calendarStatus,actions);
      }
      let saving=false;
      for(const [kind,label] of [['available','Available'],['unavailable','Unavailable'],['request','Request']]){
        const button=el('button',label);button.type='button';button.className='kappy-calendar-action';
        button.onclick=async()=>{
          if(saving)return;
          const start=rangeStart||selectedDay,end=rangeEnd||start;
          if(!start){calendarStatus.textContent='Choose a date first.';return}
          saving=true;for(const b of actions.querySelectorAll('button'))b.disabled=true;
          calendarStatus.textContent='Saving '+label.toLowerCase()+'…';
          try{
            await call(client.from('kappy_calendar_entries').insert({team_id:teamId,created_by:user.id,kind,starts_at:new Date(start+'T00:00:00').toISOString(),ends_at:new Date(end+'T23:59:59').toISOString(),title:label,status:kind==='request'?'pending':'recorded'}));
            rangeStart=null;rangeEnd=null;rangeArmed=false;
            await refresh();
          }catch(err){calendarStatus.textContent='Could not save: '+err.message}
          finally{saving=false;for(const b of actions.querySelectorAll('button'))b.disabled=false}
        };
        actions.append(button);
      }
      const eventDetails=el('details');eventDetails.className='care-action-details kappy-event-details';
      const eventForm=el('form');const eventDate=el('input');eventDate.type='date';eventDate.required=true;eventDate.value=selectedDay||isoDay(new Date());
      const eventTitle=el('input');eventTitle.required=true;eventTitle.maxLength=100;eventTitle.placeholder='Event title';eventTitle.setAttribute('aria-label','Event title');
      const eventSave=el('button','Save event');eventSave.type='submit';eventForm.append(eventDate,eventTitle,eventSave);
      eventDetails.append(el('summary','+ Other event'),eventForm);calendarPane.append(eventDetails);
      eventForm.addEventListener('submit',async e=>{e.preventDefault();eventSave.disabled=true;try{await call(client.from('kappy_calendar_entries').insert({team_id:teamId,created_by:user.id,kind:'event',starts_at:new Date(eventDate.value+'T12:00:00').toISOString(),ends_at:new Date(eventDate.value+'T13:00:00').toISOString(),title:eventTitle.value.trim()}));await refresh()}catch(err){calendarStatus.textContent='Event not saved: '+err.message}finally{eventSave.disabled=false}});
      drawMonth();
      // Live text-message style team chat. Only team channels are supported in this beta.
      const messages=el('section');messages.className='kappy-chat';panes.messages.append(messages);
      const chatHeader=el('div');chatHeader.className='kappy-chat-header';
      const chatTitle=el('h3','Team chat');
      const chatConnection=el('span','Connecting…');chatConnection.className='kappy-chat-connection';chatConnection.setAttribute('role','status');
      const chatBack=el('button');chatBack.type='button';chatBack.setAttribute('aria-label','Back to conversations');chatBack.append(sprite('back'));chatHeader.append(chatBack,chatTitle,chatConnection);messages.append(chatHeader);
      const ch=el('select');ch.setAttribute('aria-label','Chat topic');
      for(const [value,label] of [['general','💬 General'],['nutrition','🍽️ Nutrition'],['sleep','🌙 Sleep']]){const o=el('option',label);o.value=value;o.selected=value===channel;ch.append(o)}
      const privateRooms=await call(client.from('kappy_conversations').select('id,title').eq('team_id',teamId));
      for(const room of privateRooms){const o=el('option','🔒 '+room.title);o.value='private:'+room.id;o.selected=o.value===channel;ch.append(o)}
      if(!Array.from(ch.options).some(o=>o.value===channel))channel='general';
      ch.value=channel;
      const picker=el('details');picker.className='kappy-chat-picker';const pickerTitle=el('summary','Conversations');picker.append(pickerTitle);const roomList=el('div');roomList.className='kappy-room-list';picker.append(roomList);ch.hidden=true;messages.append(picker,ch);for(const o of ch.options){const b=el('button',o.textContent);b.type='button';b.dataset.room=o.value;b.onclick=()=>{directName='';chatOpen=true;ch.value=o.value;ch.onchange()};roomList.append(b)}const settings=el('details');settings.className='kappy-chat-settings';const settingsTitle=el('summary','⋯');settingsTitle.setAttribute('aria-label','Conversation settings');settings.append(settingsTitle);chatHeader.append(settings);
      const prefs=el('details');prefs.append(el('summary','My message notifications'));
      const saved=await call(client.from('kappy_chat_preferences').select('shared_enabled,private_enabled,email_enabled,weekly_update_email').eq('team_id',teamId).eq('user_id',user.id).maybeSingle());
      const switches={};for(const [key,title] of [['shared_enabled','Shared team channels'],['private_enabled','Private conversations'],['email_enabled','Email me about shifts'],['weekly_update_email','Email me the care team\'s week']]){const label=el('label');const input=el('input');input.type='checkbox';input.checked=saved?.[key]??true;switches[key]=input;label.append(input,document.createTextNode(title));prefs.append(label)}
      const ps=el('p');ps.setAttribute('role','status');const pb=el('button','Save preferences');pb.type='button';pb.onclick=async()=>{pb.disabled=true;try{await call(client.from('kappy_chat_preferences').upsert({team_id:teamId,user_id:user.id,shared_enabled:switches.shared_enabled.checked,private_enabled:switches.private_enabled.checked,email_enabled:switches.email_enabled.checked,weekly_update_email:switches.weekly_update_email.checked}));ps.textContent='Preferences saved'}catch(e){ps.textContent=e.message}finally{pb.disabled=false}};prefs.append(pb,ps);settings.append(prefs);
      const create=el('details');create.append(el('summary','New private conversation'));
      const cf=el('form'), ct=el('input');ct.placeholder='Conversation name';ct.required=true;ct.maxLength=100;cf.append(ct);
      for(const member of participants.filter(m=>m.user_id!==user.id)){const label=el('label');const check=el('input');check.type='checkbox';check.value=member.user_id;label.append(check,document.createTextNode(member.display_name+' · '+member.role));cf.append(label)}
      const cb=el('button','Create conversation');cb.type='submit';const cs=el('p');cs.setAttribute('role','status');cf.append(cb,cs);create.append(cf);settings.append(create);
      cf.onsubmit=async e=>{e.preventDefault();cb.disabled=true;try{const ids=Array.from(cf.querySelectorAll('input:checked'),x=>x.value);if(!ids.length)throw Error('Select at least one participant');const id=await call(client.rpc('kappy_create_conversation',{p_team:teamId,p_title:ct.value.trim(),p_users:ids}));channel='private:'+id;directName='';chatOpen=true;await refresh()}catch(err){cs.textContent=err.message}finally{cb.disabled=false}};
      const privateId=topic=>topic.startsWith('private:')?topic.slice(8):null;
      const conversation=el('div');conversation.className='kappy-chat-conversation';conversation.setAttribute('role','log');conversation.setAttribute('aria-label','Team conversation');conversation.setAttribute('aria-live','polite');messages.append(conversation);
      const chatError=el('p');chatError.className='kappy-chat-error';chatError.setAttribute('role','status');messages.append(chatError);
      const mf=el('form');mf.className='kappy-chat-compose';
      const body=el('textarea');body.required=true;body.maxLength=5000;body.rows=2;body.placeholder='Message the care team…';body.setAttribute('aria-label','Type a message');
      const send=el('button','Send ➤');send.type='submit';
      // Keep focus in the message box: losing it closes the keyboard and moves this button before the tap lands.
      send.addEventListener('mousedown',e=>e.preventDefault());
      mf.append(body,send);messages.append(mf);const coach=mountCommunicationCoach(mf,body);settings.append(coach);
// Keep the composer inside the actual visible viewport on mobile keyboards.
      let keyboardBase=window.visualViewport?.height||window.innerHeight;
      function syncKeyboard(){const vv=window.visualViewport;const height=vv?.height||window.innerHeight;const focused=document.activeElement===body;const editing=focused&&(keyboardBase-height>100||window.matchMedia('(max-width:680px)').matches);root.classList.toggle('kappy-chat-typing',editing);if(editing){root.style.setProperty('--chat-keyboard-bottom',Math.max(0,window.innerHeight-height-(vv?.offsetTop||0))+'px');root.style.setProperty('--chat-visible-height',height+'px');conversation.scrollTop=conversation.scrollHeight}else if(!focused)keyboardBase=height}
      const viewport=window.visualViewport||window;const keyboardAbort=new AbortController();viewport.addEventListener('resize',syncKeyboard,{signal:keyboardAbort.signal});viewport.addEventListener('scroll',syncKeyboard,{signal:keyboardAbort.signal});body.addEventListener('focus',syncKeyboard);body.addEventListener('blur',()=>{root.classList.remove('kappy-chat-typing')});const keyboardCleanup=new MutationObserver(()=>{if(!body.isConnected){keyboardAbort.abort();keyboardCleanup.disconnect();root.classList.remove('kappy-chat-typing')}});keyboardCleanup.observe(root,{childList:true,subtree:true});

      const seenMessages=new Set();
      const renderChat=(records)=>{
        conversation.replaceChildren();seenMessages.clear();
        if(!records.length){const empty=el('p','Start the conversation.');empty.className='kappy-chat-empty';conversation.append(empty)}
        for(const record of records){
          if(seenMessages.has(record.id))continue;seenMessages.add(record.id);
          const bubble=el('div');bubble.className='kappy-chat-bubble '+(record.author_id===user.id?'mine':'theirs');
          const meta=el('small',(record.author_id===user.id?'You':(participants.find(m=>m.user_id===record.author_id)?.display_name||'Caregiver'))+' · '+new Date(record.created_at).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}));
          bubble.append(meta,el('p',record.body));conversation.append(bubble);
        }
        conversation.scrollTop=conversation.scrollHeight;
      };
      let chatRequest=0;
      const loadChat=async()=>{
        const request=++chatRequest;const topic=channel;
        try{
          const records=await call(client.from('kappy_messages').select('id,author_id,body,created_at').eq('team_id',teamId).match(privateId(topic)?{conversation_id:privateId(topic)}:{channel:topic}).filter('conversation_id',privateId(topic)?'eq':'is',privateId(topic)||null).order('created_at',{ascending:false}).limit(100));
          if(request!==chatRequest||topic!==channel)return;
          renderChat(records.reverse());chatError.textContent='';
        }catch(err){if(request===chatRequest)chatError.textContent='Messages could not load. Please try again.'}
      };
      function syncRoom(){const name=directName||ch.selectedOptions[0]?.textContent||'General';messages.classList.toggle('chat-open',chatOpen);picker.open=!chatOpen;chatTitle.textContent=chatOpen?name:'Conversations';chatBack.hidden=!chatOpen;conversation.hidden=!chatOpen;mf.hidden=!chatOpen;chatConnection.hidden=!chatOpen;pickerTitle.textContent='Conversations';for(const b of roomList.children)b.setAttribute('aria-current',b.dataset.room===channel?'true':'false');body.placeholder=directName?'Message '+directName+'…':privateId(channel)?'Write a message…':'Message '+name.replace(/^\S+\s/,'')+'…'}ch.onchange=()=>{channel=ch.value;syncRoom();conversation.replaceChildren();loadChat()};chatBack.onclick=()=>{chatOpen=false;directName='';settings.open=false;syncRoom()};inboxReset=syncRoom;syncRoom();
      mf.addEventListener('submit',async e=>{
        e.preventDefault();const text=body.value.trim();if(!text)return;
        const topic=channel;send.disabled=true;chatError.textContent='';
        try{
          await call(client.from('kappy_messages').insert({team_id:teamId,author_id:user.id,channel:privateId(topic)?'general':topic,conversation_id:privateId(topic),body:text}));
          body.value='';await loadChat();body.focus();
        }catch(err){chatError.textContent='Message not sent. Please check your connection and retry.'}
        finally{send.disabled=false}
      });
      body.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(typeof mf.requestSubmit==='function')mf.requestSubmit()}});
      await loadChat();
      if(typeof client.channel==='function'){
        chatSubscription=client.channel('kappy-chat-'+teamId+'-'+user.id)
          .on('postgres_changes',{event:'INSERT',schema:'public',table:'kappy_messages',filter:'team_id=eq.'+teamId},payload=>{
            if(payload.new&&(privateId(channel)?payload.new.conversation_id===privateId(channel):!payload.new.conversation_id&&payload.new.channel===channel))loadChat();
          })
          .subscribe(status=>{chatConnection.textContent=status==='SUBSCRIBED'?'● Live':status==='CHANNEL_ERROR'||status==='TIMED_OUT'?'Offline · reopen chat to retry':'Connecting…'});
      }else{chatConnection.textContent='Refresh to see new messages'}
      // Tap & Track: fast, timestamped activities, with per-caregiver display preferences.
      const activityPanel=el('section');activityPanel.className='kappy-activity-panel';
      activityPanel.append(...titleWithInfo('Tap & Track','Tap what happened. Kappy records the time automatically. To add details, such as how much water or which medication, press and hold the button, or tap “Add details” after a tap. For a meal, you can take a photo before eating and another after, so the team can see how much was eaten. Only the care team can see them. If no shift of yours is on the calendar right now, Kappy asks first and marks the entry “Off shift”. To fix a mistake, tap Undo, or open “See and fix entries”. There, tap an entry to correct it, or tap the red X to remove it. A removed entry can be restored for 14 days.'));
      const activityGrid=el('div');activityGrid.className='kappy-activity-grid';
      const activityStatus=el('p');activityStatus.setAttribute('role','status');activityStatus.className='kappy-activity-status';
      const activityKey='kappy-custom-activities:'+user.id+':'+teamId;
      let customActivities=[];try{const parsed=JSON.parse(localStorage.getItem(activityKey)||'[]');if(Array.isArray(parsed))customActivities=parsed.filter(x=>x&&typeof x.label==='string'&&typeof x.key==='string').slice(0,12)}catch{}
      let activityBusy=false;
      const addActivity=el('button','＋ Add a button');addActivity.type='button';addActivity.className='kappy-activity-add';
      const customForm=el('form');customForm.className='kappy-custom-activity';customForm.hidden=true;
      const customName=el('input');customName.placeholder='Activity name';customName.maxLength=70;customName.required=true;customName.setAttribute('aria-label','New activity name');
      const customSave=el('button','Add activity');customSave.type='submit';customForm.append(customName,customSave);
      addActivity.onclick=()=>{customForm.hidden=!customForm.hidden;if(!customForm.hidden)customName.focus()};
      customForm.onsubmit=e=>{e.preventDefault();const label=customName.value.trim();if(!label)return;if(customActivities.length>=12){activityStatus.textContent='Maximum 12 custom buttons';return}const key='custom_'+Math.random().toString(36).slice(2,10);customActivities.push({key,label,emoji:'⭐',symbol:'☆'});try{localStorage.setItem(activityKey,JSON.stringify(customActivities))}catch{}customName.value='';customForm.hidden=true;drawActivities()};
      const activityPrefKey='kappy-checkin-icons:'+user.id;
      const currentActivityStyle=()=>{try{return localStorage.getItem(activityPrefKey)==='classic'?'classic':'emoji'}catch{return 'emoji'}};
      function drawActivities(){
        activityGrid.replaceChildren();
        for(const item of [...careItems,...customActivities]){
          const button=el('button');button.type='button';button.className='kappy-activity-button';
          const symbol=el('span',currentActivityStyle()==='classic'?item.symbol:item.emoji);symbol.className=currentActivityStyle()==='classic'?'kappy-classic-symbol':'kappy-emoji-symbol';
          button.append(symbol,el('strong',item.label));
          tapOrHold(button,()=>recordTap(item,button),()=>detailsFor(item));
          activityGrid.append(button);
        }
      }
      const activityTable=()=>client.from('kappy_activity_events');
      const timeOf=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
      const saveActivity=(item,extra)=>call(activityTable().insert({team_id:teamId,author_id:user.id,activity_key:item.key,activity_label:item.label,...extra}).select('id,author_id,activity_key,activity_label,occurred_at,created_at,amount,details,off_shift').single());
      async function recordTap(item,button){
        if(activityBusy)return;
        activityBusy=true;button.disabled=true;const now=new Date().toISOString();
        try{
          if(!await mayRecord()){activityStatus.textContent=item.label+' not recorded';return}
          activityStatus.textContent='Saving '+item.label+'…';const row=await saveActivity(item,{occurred_at:now});
          const add=el('button','Add details');add.type='button';add.onclick=()=>detailsFor(item,row);
          const say=sayIn(activityStatus),undo=()=>fixes.undoButton(say,row,reloadCare);
          const camera=item.key==='meal'?[photos.quickButton(row,'before','📷 Photo before eating',async()=>{say('Photo saved with the meal',undo(),add);await reloadCare()},text=>say(text,...camera,undo(),add))]:[];
          say(item.label+' recorded at '+timeOf(now)+offShift(row),...camera,undo(),add);
          await reloadCare();
        }catch{activityStatus.textContent='Not saved. Check your connection and try again.'}
        finally{activityBusy=false;button.disabled=false}
      }
      // Without a tap this makes a new record; with one it adds to the tap that was just saved.
      async function detailsFor(item,tap){
        const recent=item.key==='medication'?await recentMedications():[];
        const pictures=item.key==='meal'?photos.field(tap):null;let saved=null;
        openDetails(root,{title:item.label,item:itemFor(item.key),photos:pictures,saved:Boolean(tap),recent,save:async record=>{
          // When only a photo fails, trying again must not record the meal twice.
          if(!saved){
            if(!tap){if(!await mayRecord(record.occurred_at))return 'Not saved yet.';saved=await saveActivity(item,record)}
            else{if(record.amount!==null||record.details){const rows=await call(activityTable().update(record).eq('id',tap.id).select('id'));if(!rows.length)throw Error('Too late to change')}saved=tap}
          }
          await pictures?.save(saved);
          activityStatus.textContent=tap?'Details added to '+item.label:item.label+' recorded at '+timeOf(record.occurred_at)+offShift(saved);
          await reloadCare();
        }});
      }
      async function recentMedications(){
        try{
          const rows=await call(activityTable().select('details').eq('team_id',teamId).eq('activity_key','medication').order('occurred_at',{ascending:false}).limit(40));
          return [...new Set(rows.flatMap(r=>(r.details||'').split('\n')).filter(Boolean))].slice(0,6);
        }catch{return []}
      }
      const mayRecord=careShift({client,host:root,teamId,userId:user.id}),offShift=row=>row.off_shift?', off shift':'';
      const photos=mealPhotos({client,host:root,teamId,userId:user.id}),meals=photos.openMeals(()=>{activityStatus.textContent='Photo saved with the meal';return reloadCare()});
      const fixes=careFixes({client,host:root,teamId,userId:user.id,people:participants,recentMedications,photos}),entries=fixes.entryList(meals.load);
      const reloadCare=()=>Promise.all([entries.load(),meals.load()]);
      const sayIn=bar=>(text,...buttons)=>bar.replaceChildren(el('span',text),...buttons);
      const seeWeek=el('button','See the week');seeWeek.type='button';seeWeek.className='kappy-see-week';
      const weekPanel=el('section');weekPanel.className='kappy-week';weekPanel.hidden=true;
      // The week takes over the screen, so there is only one thing to read at a time.
      const showWeek=open=>{for(const part of panes.wellbeing.children)if(part!==weekPanel)part.hidden=open;weekPanel.hidden=!open;window.scrollTo?.(0,0)};
      seeWeek.onclick=()=>{showWeek(true);mountCareWeek({client,host:weekPanel,teamId,userId:user.id,titleWithInfo,fixes,canSetRanges:participants.some(m=>m.user_id===user.id&&['admin','family'].includes(m.role)),onBack:()=>{showWeek(false);reloadCare()}})};
      const seeFood=el('button','Food by month');seeFood.type='button';seeFood.className='kappy-see-food';
      seeFood.onclick=()=>{showWeek(true);mountFoodMonth({client,host:weekPanel,teamId,steward:participants.some(m=>m.user_id===user.id&&m.role==='admin'),titleWithInfo,onBack:()=>{showWeek(false);reloadCare()}})};
      meals.load();activityPanel.append(meals.box,activityGrid,activityStatus,seeWeek,seeFood,entries.box,addActivity,customForm);
      panes.wellbeing.prepend(activityPanel);panes.wellbeing.append(weekPanel);
      drawActivities();
      const wf=el('form');wf.className='kappy-checkin-form';
      const preferenceKey='kappy-checkin-icons:'+user.id;
      let iconStyle='emoji';try{iconStyle=localStorage.getItem(preferenceKey)==='classic'?'classic':'emoji'}catch{}
      const displaySettings=el('div');displaySettings.className='kappy-icon-settings';
      const displayLabel=el('span','Icon style');const styleButtons=el('div');styleButtons.className='kappy-icon-style-options';styleButtons.setAttribute('role','group');styleButtons.setAttribute('aria-label','Check-in icon style');
      const moodOptions=el('div');moodOptions.className='kappy-mood-options';moodOptions.setAttribute('role','group');moodOptions.setAttribute('aria-label','Choose how Sylvie is feeling');
      let chosenMood='';
      const renderMood=()=>{
        moodOptions.replaceChildren();
        for(const [emoji,label,value,symbol] of moods){
          const option=el('button');option.type='button';option.className='kappy-mood-option';option.setAttribute('aria-pressed',String(chosenMood===value));option.classList.toggle('selected',chosenMood===value);
          const graphic=el('span',iconStyle==='emoji'?emoji:({sun:'☀',minus:'−','cloud-rain':'☁'}[symbol]));graphic.className=iconStyle==='emoji'?'kappy-emoji-symbol':'kappy-classic-symbol';
          option.append(graphic,el('strong',label));
          option.addEventListener('click',()=>{chosenMood=value;renderMood()});
          moodOptions.append(option);
        }
      };
      for(const [value,label] of [['emoji','😊 Emoji'],['classic','Kappy Classic']]){
        const button=el('button',label);button.type='button';button.className='kappy-style-choice';
        button.setAttribute('aria-pressed',String(iconStyle===value));
        button.addEventListener('click',()=>{iconStyle=value;try{localStorage.setItem(preferenceKey,value)}catch{};for(const b of styleButtons.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button));renderMood();drawActivities()});
        styleButtons.append(button);
      }
      displaySettings.append(displayLabel,styleButtons);wf.append(displaySettings);
      const prompt=el('h3','How is Sylvie feeling?');wf.append(prompt);
      renderMood();
      wf.append(moodOptions);
      const dateLabel=el('label','Date');const observed=el('input');observed.type='date';observed.required=true;observed.value=new Date().toLocaleDateString('en-CA');dateLabel.append(observed);
      const stepsLabel=el('label','Steps (optional)');const steps=el('input');steps.type='number';steps.min=0;steps.max=200000;steps.placeholder='Leave blank if unknown';stepsLabel.append(steps);
      const more=el('details');more.className='kappy-checkin-more';more.append(el('summary','Add details (optional)'),dateLabel,stepsLabel);wf.append(more);
      const save=el('button','Save check-in');save.type='submit';save.className='kappy-checkin-save';const checkStatus=el('p');checkStatus.setAttribute('role','status');checkStatus.className='kappy-activity-status';wf.append(save,checkStatus);
      weekPanel.before(wf);
      wf.addEventListener('submit',async e=>{e.preventDefault();if(!chosenMood){const first=moodOptions.querySelector('button');first.focus();return}save.disabled=true;const say=sayIn(checkStatus);try{if(!await mayRecord()){say('Check-in not saved');return}const row=await call(client.from('kappy_wellbeing').insert({team_id:teamId,author_id:user.id,observed_on:observed.value,mood:chosenMood,steps:steps.value===''?null:Number(steps.value)}).select('id,author_id,observed_on,steps,mood,created_at,off_shift').single());chosenMood='';steps.value='';renderMood();say('Check-in saved'+offShift(row),fixes.undoButton(say,row,entries.load));await entries.load()}catch{say('Not saved. Check your connection and try again.')}finally{save.disabled=false}});
      await mountTeamNotifications(client,panes.calendar,user,teamId,()=>calendarReload());
      const team=el('section');team.append(el('h3','Care circle members'));const memberData=await call(client.rpc('kappy_member_directory',{p_team:teamId}));const backups=new Set((await call(client.from('kappy_members').select('user_id,backup').eq('team_id',teamId))).filter(m=>m.backup).map(m=>m.user_id));const roleName=r=>({admin:'Care Steward',payroll_manager:'Payroll Coordinator',family:'Family',caregiver:'Caregiver'}[r]||r);
      const isAdmin=memberData.some(m=>m.user_id===user.id&&m.role==='admin');
      const roleText=m=>roleName(m.role)+(backups.has(m.user_id)?' · Backup':'');
      const profile=el('dialog');profile.className='kappy-member-profile';team.append(profile);
      const dmStatus=el('p');dmStatus.setAttribute('role','status');
      async function openDM(m,b){b.disabled=true;dmStatus.textContent='Opening private conversation…';try{const id=await call(client.rpc('kappy_create_conversation',{p_team:teamId,p_title:[user.user_metadata?.kappy_display_name||'Caregiver',m.display_name].sort().join(' / ').slice(0,100),p_users:[m.user_id]}));channel='private:'+id;directName=m.display_name;chatOpen=true;activeTab='messages';if(profile.open)profile.close();await refresh()}catch(e){dmStatus.textContent='Could not open private conversation: '+e.message;if(profile.open)profile.append(dmStatus)}finally{b.disabled=false}}
      function showProfile(m){profile.replaceChildren();const h=el('h3',m.display_name);profile.append(h,el('p',roleText(m)));const close=el('button','Close');close.type='button';close.onclick=()=>profile.close();if(m.user_id!==user.id){const dm=el('button','Private message');dm.type='button';dm.onclick=()=>openDM(m,dm);profile.append(dm)}if(isAdmin&&m.role!=='family'){const on=backups.has(m.user_id),b=el('button',on?'Make a regular':'Make a backup');b.type='button';b.onclick=()=>setBackup(m,!on,b);profile.append(...titleWithInfo(on?'Backup':'Regular','When someone can\'t make a shift, Kappy asks the backups first and then everyone else who is free.'),b)}if(m.role!=='family'&&(isAdmin||m.user_id===user.id)){const b=el('button','Work limits');b.type='button';b.onclick=()=>showWorkLimits({client,dialog:profile,member:m,mine:m.user_id===user.id,teamId,titleWithInfo});profile.append(b)}if(isAdmin&&m.user_id!==user.id){const remove=el('button','Remove from team');remove.type='button';remove.onclick=()=>removeMember(m,remove);profile.append(remove)}profile.append(close);profile.showModal()}
      async function setBackup(m,yes,b){b.disabled=true;try{await call(client.rpc('kappy_set_backup',{p_team:teamId,p_user:m.user_id,p_backup:yes}));profile.close();await refresh()}catch(e){dmStatus.textContent='Not saved: '+e.message;profile.append(dmStatus);b.disabled=false}}
      async function removeMember(m,b){
        if(!confirm('Remove '+m.display_name+' from the team? They lose access right away and their upcoming shifts become open. Their past hours and pay records are kept.'))return;
        b.disabled=true;
        try{
          const open=await call(client.rpc('kappy_remove_member',{p_team:teamId,p_user:m.user_id}));
          profile.close();await refresh();
          root.prepend(message(m.display_name+' was removed.'+(open?' '+open+(open===1?' upcoming shift needs':' upcoming shifts need')+' someone. Assign them in My Hours.':'')));
        }catch(e){dmStatus.textContent='Could not remove '+m.display_name+': '+e.message;profile.append(dmStatus);b.disabled=false}
      }
      for(const m of memberData){const row=el('div');row.className='kappy-member-row';const name=el('button');name.type='button';name.className='kappy-member-name';name.append(el('strong',m.display_name+(m.user_id===user.id?' (You)':'')),el('small',roleText(m)));name.onclick=()=>showProfile(m);row.append(name);const p=el('button');p.type='button';p.setAttribute('aria-label','View profile: '+m.display_name);p.append(sprite('account'));p.onclick=()=>showProfile(m);row.append(p);if(m.user_id!==user.id){const dm=el('button');dm.type='button';dm.setAttribute('aria-label','Private message: '+m.display_name);dm.append(sprite('messages'));dm.onclick=()=>openDM(m,dm);row.append(dm)}team.append(row)}team.append(dmStatus);panes.people.append(team);
      if(isAdmin){
        const invitations=el('section');invitations.append(el('h3','Invite team members'));
        const link=el('input');link.readOnly=true;link.setAttribute('aria-label','Invitation link');
        const info=el('p');info.setAttribute('role','status');
        const generate=async rotate=>{try{const token=await call(client.rpc('kappy_team_link',{p_team:teamId,p_rotate:rotate}));const url=new URL(location.origin+location.pathname);url.searchParams.set('invite',token);link.value=url.href;const {expires_at}=await call(client.from('kappy_team_links').select('expires_at').eq('team_id',teamId).maybeSingle());info.textContent='Share this link with your care team. It works until '+new Date(expires_at).toLocaleDateString(undefined,{month:'long',day:'numeric'})+'.'}catch(e){info.textContent=e.message}};
        const share=el('button','Get invitation link');share.onclick=()=>generate(false);
        const copy=el('button','Copy link');copy.onclick=async()=>{if(!link.value)return;try{await navigator.clipboard.writeText(link.value);info.textContent='Link copied'}catch{link.select();info.textContent='Select and copy the link manually.'}};
        const rotate=el('button','Replace link');rotate.onclick=()=>{if(confirm('Invalidate the old invitation link?'))generate(true)};
        invitations.append(share,link,copy,rotate,info,el('h3','Pending membership requests'));
        const pending=await call(client.rpc('kappy_pending_requests',{p_team:teamId}));
        if(!pending.length)invitations.append(el('p','No pending requests'));
        for(const request of pending){const item=el('div');item.append(el('strong',request.display_name),el('p','Signed in as '+request.contact));const role=el('select');for(const r of ['caregiver','family','admin']){const o=el('option',roleName(r));o.value=r;role.append(o)}item.append(role);for(const [approve,label] of [[true,'Approve'],[false,'Decline']]){const b=el('button',label);b.onclick=async()=>{try{await call(client.rpc('kappy_review_join',{p_team:teamId,p_user:request.user_id,p_approve:approve,p_role:role.value}));await refresh()}catch(e){info.textContent=e.message}};item.append(b)}invitations.append(item)}
        panes.people.append(invitations);
      }
      panes.people.append(deletedTeams(client,deleted,refresh));
      if(isAdmin&&deleted)panes.people.append(deleteTeam(client,teams.find(t=>t.id===teamId),memberData.filter(m=>m.user_id!==user.id),async until=>{const name=teams.find(t=>t.id===teamId).name;teamId=null;channel='general';chatOpen=false;directName='';await refresh();root.prepend(notice(name+' was deleted. You can restore it at the bottom of this screen until '+until+'.'))}));
      const workHost=el('div');panes.payroll.append(workHost);await mountWorkRecords(client,workHost,user,teamId);
      const reload=el('button','Refresh shared records');reload.type='button';reload.addEventListener('click',refresh);root.append(reload);
    } catch(err){root.append(message('Shared workspace unavailable: '+err.message))}
  }
  refresh();
}
