import {isoDay,shiftTimes} from './calendar-days.js?v=0.9.34-beta';
const RANK={available:0,free:1,request:2,unavailable:3,working:4};
const NOTE={available:'said available',free:'nothing else scheduled',request:'has an approved request',unavailable:'marked unavailable',working:'already working'};
// The whole local days a request covers.
export function requestDays(request){
 const first=isoDay(new Date(request.starts_at)),last=isoDay(new Date(Date.parse(request.ends_at)-1)),to=new Date(last+'T00:00:00');
 to.setDate(to.getDate()+1);
 return {first,last,from:new Date(first+'T00:00:00').toISOString(),to:to.toISOString()};
}
// Everyone who could take a shift, best fit first, with what the calendar says about them.
export function coverOptions(shift,entries,people,requesterId){
 const during=entries.filter(e=>Date.parse(e.starts_at)<Date.parse(shift.ends_at)&&Date.parse(e.ends_at)>Date.parse(shift.starts_at));
 return people.filter(p=>p.user_id!==requesterId&&p.role!=='family').map(p=>{
  const has=kind=>during.some(e=>e.kind===kind&&(kind==='shift'?e.assigned_to:e.created_by)===p.user_id);
  const state=has('shift')?'working':has('unavailable')?'unavailable':has('request')?'request':has('available')?'available':'free';
  return {id:p.user_id,name:p.display_name,state,note:NOTE[state]};
 }).sort((a,b)=>RANK[a.state]-RANK[b.state]||a.name.localeCompare(b.name));
}
// Pending requests for the Care Steward. Approving one also changes the shifts it affects.
export async function mountScheduleRequests(client,host,teamId,onChange=()=>{}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
 const q=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const button=(label,action)=>{const b=el('button',label);b.type='button';b.onclick=action;return b};
 const day=key=>new Date(key+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
 const box=el('section');host.append(box);
 const note=el('p');note.setAttribute('role','status');
 const load=async()=>{
  try{
   const [people,requests]=await Promise.all([
    q(client.rpc('kappy_member_directory',{p_team:teamId})),
    q(client.from('kappy_calendar_entries').select('id,title,starts_at,ends_at,created_by').eq('team_id',teamId).eq('kind','request').eq('status','pending').order('starts_at'))
   ]);
   const nearby=await Promise.all(requests.map(r=>{const {from,to}=requestDays(r);const pad=(t,h)=>new Date(Date.parse(t)+h*36e5).toISOString();
    // A shift can run past the requested days, so look a day further each way for clashes.
    return q(client.from('kappy_calendar_entries').select('id,kind,status,assigned_to,created_by,starts_at,ends_at').eq('team_id',teamId).lt('starts_at',pad(to,24)).gt('ends_at',pad(from,-24)).order('starts_at'))}));
   box.replaceChildren(el('h4','Pending schedule requests ('+requests.length+')'),note);
   requests.forEach((r,i)=>box.append(card(r,nearby[i].filter(e=>!['shift','request'].includes(e.kind)||e.status==='approved'),people)));
  }catch(e){box.replaceChildren(el('h4','Pending schedule requests'),note,button('Try again',load));note.textContent='Requests did not load: '+e.message}
 };
 function card(r,entries,people){
  const {first,last,from,to}=requestDays(r),name=people.find(p=>p.user_id===r.created_by)?.display_name||'Former member';
  const row=el('div');row.className='kappy-request';
  row.append(el('strong',name+' · '+day(first)+(last===first?'':' to '+day(last))),el('p',r.title||'Request'));
  const shifts=entries.filter(e=>e.kind==='shift'&&e.assigned_to===r.created_by&&Date.parse(e.starts_at)>Date.now()&&Date.parse(e.starts_at)<Date.parse(to)&&Date.parse(e.ends_at)>Date.parse(from));
  const picks=shifts.map(s=>{
   const pick=el('select');const add=(value,label,off)=>{const o=el('option',label);o.value=value;o.disabled=!!off;pick.append(o)};
   add('','Choose who works it');
   for(const o of coverOptions(s,entries,people,r.created_by))add(o.id,o.name+' · '+o.note,o.state==='working');
   add('open','Leave it open');add(r.created_by,'Keep '+name);
   const label=el('label',day(isoDay(new Date(s.starts_at)))+' · '+shiftTimes(s));label.append(pick);row.append(label);return pick;
  });
  row.append(el('p',shifts.length?'Ask before you assign someone. Kappy tells them after you approve.':'No upcoming shifts on these days, so the schedule stays the same.'));
  const decide=async ok=>{
   for(const b of [approve,decline])b.disabled=true;
   try{
    await q(client.rpc('kappy_decide_request',{p_request:r.id,p_approve:ok,p_from:from,p_to:to,p_changes:ok?shifts.map((s,i)=>({shift:s.id,to:picks[i].value==='open'?null:picks[i].value})):[]}));
    note.textContent=ok?'Approved. The calendar is up to date.':'Declined. The schedule stays the same.';
    await load();onChange();
   }catch(e){note.textContent='Not saved: '+e.message;decline.disabled=false;ready()}
  };
  const approve=button('Approve',()=>decide(true)),decline=button('Decline',()=>decide(false));
  const ready=()=>{approve.disabled=picks.some(p=>!p.value)};for(const p of picks)p.onchange=ready;ready();
  row.append(approve,decline);return row;
 }
 await load();
}
