import {isoDay,shiftTimes} from './calendar-days.js?v=0.9.41-beta';
const RANK={yes:0,available:1,free:2,limit:3,request:4,unavailable:5,no:6,working:7};
const LIMIT={hours:'over their weekly hours',days:'over their weekly days',rest:'not enough rest'};
const NOTE={yes:'said yes',available:'said available',free:'nothing else scheduled',request:'has an approved request',unavailable:'marked unavailable',no:'said no',working:'already working'};
// The whole local days a request covers.
export function requestDays(request){
 const first=isoDay(new Date(request.starts_at)),last=isoDay(new Date(Date.parse(request.ends_at)-1)),to=new Date(last+'T00:00:00');
 to.setDate(to.getDate()+1);
 return {first,last,from:new Date(first+'T00:00:00').toISOString(),to:to.toISOString()};
}
// Everyone who could take a shift, best fit first, with their answer or what the calendar says about them.
export function coverOptions(shift,entries,people,requesterId,offers=[],callOuts=[],over=[]){
 const during=entries.filter(e=>Date.parse(e.starts_at)<Date.parse(shift.ends_at)&&Date.parse(e.ends_at)>Date.parse(shift.starts_at));
 return people.filter(p=>p.user_id!==requesterId&&p.role!=='family').map(p=>{
  const has=kind=>during.some(e=>e.kind===kind&&(kind==='shift'?e.assigned_to:e.created_by)===p.user_id);
  const answer=offers.find(o=>o.shift_id===shift.id&&o.user_id===p.user_id)?.answer;
  const limit=LIMIT[over.find(o=>o.shift_id===shift.id&&o.user_id===p.user_id)?.reason];
  const out=callOuts.some(c=>c.shift_id===shift.id&&c.user_id===p.user_id);
  const state=has('shift')?'working':out?'no':answer==='yes'||answer==='no'?answer:has('unavailable')?'unavailable':has('request')?'request':limit?'limit':has('available')?'available':'free';
  return {id:p.user_id,name:p.display_name,state,over:!!limit,backup:!!p.backup,asked:!!answer,note:(p.backup?'backup, ':'')+(out&&state==='no'?'can\'t make it':state==='limit'?limit:NOTE[state]+(state==='yes'&&limit?', but '+limit:''))+(answer==='waiting'&&state!=='working'?', asked':'')};
 }).sort((a,b)=>RANK[a.state]-RANK[b.state]||b.backup-a.backup||a.name.localeCompare(b.name));
}
const OPEN_DAYS=14;
// Pending requests and open shifts for the Care Steward. Approving a request also changes the shifts it affects.
export async function mountScheduleRequests(client,host,user,teamId,onChange=()=>{}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
 const q=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const button=(label,action)=>{const b=el('button',label);b.type='button';b.onclick=action;return b};
 const day=key=>new Date(key+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
 const pad=(t,hours)=>new Date(Date.parse(t)+hours*36e5).toISOString();
 // A shift can run past the days in question, so look a day further each way for clashes.
 const around=async(from,to)=>(await q(client.from('kappy_calendar_entries').select('id,kind,status,assigned_to,created_by,starts_at,ends_at').eq('team_id',teamId).lt('starts_at',pad(to,24)).gt('ends_at',pad(from,-24)).order('starts_at')))
  .filter(e=>!['shift','request'].includes(e.kind)||e.status==='approved');
 const box=el('section');host.append(box);
 const note=el('p');note.setAttribute('role','status');
 let people=[],offers=[],callOuts=[],searches=[],over=[];
 const load=async()=>{
  try{
   const now=new Date().toISOString(),soon=pad(now,OPEN_DAYS*24);let requests,upcoming,members;
   [people,members,offers,callOuts,searches,requests,upcoming]=await Promise.all([
    q(client.rpc('kappy_member_directory',{p_team:teamId})),
    q(client.from('kappy_members').select('user_id,backup').eq('team_id',teamId)),
    q(client.from('kappy_shift_offers').select('shift_id,user_id,answer').eq('team_id',teamId)),
    q(client.from('kappy_call_outs').select('shift_id,user_id,note,undone_at').eq('team_id',teamId).order('created_at',{ascending:false}).limit(200)),
    q(client.from('kappy_cover_searches').select('shift_id,stage,next_at').eq('team_id',teamId)),
    q(client.from('kappy_calendar_entries').select('id,title,starts_at,ends_at,created_by').eq('team_id',teamId).eq('kind','request').eq('status','pending').order('starts_at')),
    around(now,soon)
   ]);
   people=people.map(p=>({...p,backup:members.some(m=>m.user_id===p.user_id&&m.backup)}));callOuts=callOuts.filter(c=>!c.undone_at);
   const nearby=await Promise.all(requests.map(r=>{const {from,to}=requestDays(r);return around(from,to)}));
   const open=upcoming.filter(e=>e.kind==='shift'&&!e.assigned_to&&Date.parse(e.starts_at)>Date.now()&&Date.parse(e.starts_at)<Date.parse(soon));
   const ids=[...open,...requests.flatMap((r,i)=>nearby[i].filter(e=>e.kind==='shift'&&e.assigned_to===r.created_by))].map(e=>e.id);
   over=ids.length?await q(client.rpc('kappy_over_limits',{p_team:teamId,p_shifts:ids})):[];
   box.replaceChildren(note);
   // The soonest open shifts come first, because someone has to be found in time.
   if(open.length)box.append(el('h4','Open shifts in the next 2 weeks ('+open.length+')'),...open.map(s=>openCard(s,upcoming)));
   box.append(el('h4','Pending schedule requests ('+requests.length+')'),...requests.map((r,i)=>requestCard(r,nearby[i])));
  }catch(e){box.replaceChildren(el('h4','Pending schedule requests'),note,button('Try again',load));note.textContent='Requests did not load: '+e.message}
 };
 const nameOf=id=>people.find(p=>p.user_id===id)?.display_name||'Former member';
 const clock=t=>{const d=new Date(t);return d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})+(isoDay(d)===isoDay(new Date())?'':' on '+day(isoDay(d)))};
 // One shift: who works it, and buttons that ask the people who could, backups first. An open shift also shows how Kappy's own search is going.
 function shiftPicker(row,s,entries,requesterId,extra,isOpen){
  const options=coverOptions(s,entries,people,requesterId,offers,callOuts,over);
  const pick=el('select');const add=(value,label,off)=>{const o=el('option',label);o.value=value;o.disabled=!!off;pick.append(o)};
  add('','Choose who works it');
  for(const o of options)add(o.id,o.name+' · '+o.note,o.state==='working');
  for(const [value,label] of extra)add(value,label);
  pick.value=options.find(o=>o.state==='yes'&&!o.over)?.id||'';
  const label=el('label',day(isoDay(new Date(s.starts_at)))+' · '+shiftTimes(s));label.append(pick);row.append(label);
  const search=isOpen&&searches.find(c=>c.shift_id===s.id);
  if(isOpen){
   for(const c of callOuts.filter(c=>c.shift_id===s.id))row.append(el('p',nameOf(c.user_id)+' can\'t make it'+(c.note?': '+c.note:'.')));
   if(search&&!options.some(o=>o.state==='yes'))row.append(el('p',{backups:'Kappy is asking the backups first. Everyone else gets asked at '+clock(search.next_at)+'.',everyone:'Kappy has asked everyone who is free. You will hear by '+clock(search.next_at)+' if nobody can.',alerted:'Nobody has said yes. Choose someone, or call for help.'}[search.stage]));
  }
  const waiting=options.filter(o=>o.asked&&!['yes','no','working'].includes(o.state)),ask=options.filter(o=>o.id!==user.id&&!o.asked&&['available','free'].includes(o.state));
  if(waiting.length)row.append(el('p','Waiting for '+waiting.map(o=>o.name).join(', ')));
  const send=(label,action)=>{const b=button(label,async()=>{b.disabled=true;try{note.textContent=await action();await load()}catch(e){note.textContent='Not sent: '+e.message;b.disabled=false}});b.className='kappy-ask';row.append(b)};
  if(isOpen&&!search&&ask.length)send(ask.some(o=>o.backup)?'Find someone, backups first':'Find someone',async()=>{await q(client.rpc('kappy_find_cover',{p_shift:s.id}));return 'Kappy is asking now.'});
  else for(const [who,group] of [['backup ',ask.filter(o=>o.backup)],['',ask.filter(o=>!o.backup)]])if(group.length)send('Ask '+who+group.map(o=>o.name).join(', ')+(search?' now':''),async()=>{const n=await q(client.rpc('kappy_offer_shift',{p_shift:s.id,p_people:group.map(o=>o.id)}));return n===1?'Asked 1 person.':'Asked '+n+' people.'});
  return pick;
 }
 function finish(row,picks,yesLabel,save,declineLabel){
  const run=async ok=>{
   for(const b of buttons)b.disabled=true;
   try{note.textContent=await save(ok);await load();onChange()}
   catch(e){note.textContent='Not saved: '+e.message;for(const b of buttons)b.disabled=false;ready()}
  };
  const yes=button(yesLabel,()=>run(true)),buttons=[yes];yes.className='kappy-approve';
  if(declineLabel)buttons.push(button(declineLabel,()=>run(false)));
  const ready=()=>{yes.disabled=picks.some(p=>!p.value)};for(const p of picks)p.onchange=ready;ready();
  row.append(...buttons);return row;
 }
 function requestCard(r,entries){
  const {first,last,from,to}=requestDays(r),name=nameOf(r.created_by);
  const row=el('div');row.className='kappy-request';
  row.append(el('strong',name+' · '+day(first)+(last===first?'':' to '+day(last))),el('p',r.title||'Request'));
  const shifts=entries.filter(e=>e.kind==='shift'&&e.assigned_to===r.created_by&&Date.parse(e.starts_at)>Date.now()&&Date.parse(e.starts_at)<Date.parse(to)&&Date.parse(e.ends_at)>Date.parse(from));
  const picks=shifts.map(s=>shiftPicker(row,s,entries,r.created_by,[['open','Leave it open'],[r.created_by,'Keep '+name]]));
  if(!shifts.length)row.append(el('p','No upcoming shifts on these days, so the schedule stays the same.'));
  return finish(row,picks,'Approve',async ok=>{
   await q(client.rpc('kappy_decide_request',{p_request:r.id,p_approve:ok,p_from:from,p_to:to,p_changes:ok?shifts.map((s,i)=>({shift:s.id,to:picks[i].value==='open'?null:picks[i].value})):[]}));
   return ok?'Approved. The calendar is up to date.':'Declined. The schedule stays the same.';
  },'Decline');
 }
 function openCard(s,entries){
  const row=el('div');row.className='kappy-request';
  const pick=shiftPicker(row,s,entries,null,[],true);
  return finish(row,[pick],'Assign',async()=>{await q(client.rpc('kappy_assign_open_shift',{p_shift:s.id,p_person:pick.value}));return 'Assigned. The calendar is up to date.'});
 }
 await load();
}
