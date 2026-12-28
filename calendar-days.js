// Calendar date rules, in the viewer's own time zone. Kept free of page code so they can be tested directly.
export const isoDay=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
export const monthOf=key=>key.slice(0,7);
const dayStart=key=>{const [y,m,d]=key.split('-').map(Number);return new Date(y,m-1,d)};
export function monthRange(month){
  const [y,m]=month.split('-').map(Number);
  return {from:new Date(y,m-1,1).toISOString(),to:new Date(y,m,1).toISOString()};
}
// An entry belongs to every local day it overlaps, so an overnight shift shows on both days.
export function onDay(entry,key){
  const start=dayStart(key),next=new Date(start.getFullYear(),start.getMonth(),start.getDate()+1);
  return new Date(entry.starts_at)<next&&new Date(entry.ends_at)>start;
}
const time=d=>d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
export function shiftTimes(entry){
  const start=new Date(entry.starts_at),end=new Date(entry.ends_at);
  if(isoDay(start)===isoDay(end))return time(start)+' – '+time(end);
  const day=d=>d.toLocaleDateString([],{weekday:'short'});
  return day(start)+' '+time(start)+' – '+day(end)+' '+time(end);
}
export function describeEntry(entry,nameOf){
  if(entry.kind==='shift'){
    const waiting=entry.status==='pending'||entry.status==='declined'?' · '+entry.status:'';
    return (entry.assigned_to?nameOf(entry.assigned_to):'No caregiver assigned')+' · '+shiftTimes(entry)+waiting;
  }
  const who=nameOf(entry.created_by);
  if(entry.kind==='available'||entry.kind==='unavailable')return who+' · '+(entry.kind==='available'?'Available':'Unavailable');
  if(entry.kind==='request')return who+' · Request'+(entry.title&&entry.title!=='Request'?': '+entry.title:'')+' · '+entry.status;
  return (entry.title||'Event')+' · added by '+who;
}
// The database returns a limited number of rows per call, so read every page rather than silently losing entries.
export async function loadMonth(client,teamId,month,pageSize=500){
  const {from,to}=monthRange(month),all=[];
  for(let first=0;;first+=pageSize){
    const {data,error}=await client.from('kappy_calendar_entries').select('id,title,kind,starts_at,ends_at,status,assigned_to,created_by').eq('team_id',teamId).lt('starts_at',to).gt('ends_at',from).order('starts_at').order('id').range(first,first+pageSize-1);
    if(error)throw error;
    all.push(...data);
    if(data.length<pageSize)return all;
  }
}
