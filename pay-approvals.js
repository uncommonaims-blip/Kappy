import {el,money,hoursText,dayText,rangeText} from './hours-view.js?v=0.9.43-beta';
import {clockedDuring} from './clock.js?v=0.9.43-beta';
// Lists hour changes and extra work that caregivers entered, for the Care Steward to approve or decline.
export async function mountPayApprovals(client,section,teamId,refresh){
 const q=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const box=el('section');box.className='card';section.append(box);
 const status=el('p');status.setAttribute('role','status');
 const [roster,amendments,work]=await Promise.all([
  q(client.rpc('kappy_team_roster',{p_team:teamId})),
  q(client.from('kappy_shift_amendments').select('shift_id,worker_id,actual_start,actual_end,reason,shift:kappy_calendar_entries(starts_at,ends_at)').eq('team_id',teamId).eq('status','pending').order('actual_start')),
  q(client.from('kappy_work_entries').select('id,worker_id,work_date,category,hours,hourly_rate,notes').eq('team_id',teamId).eq('status','pending').order('work_date'))
 ]);
 if(!amendments.length&&!work.length){box.append(el('p','No pay changes are waiting for you.'));return}
 box.append(el('h2','Pay changes to approve ('+(amendments.length+work.length)+')'),status);
 const from=amendments.map(a=>a.shift.starts_at).sort()[0],clock=from?await q(client.from('kappy_clock_entries').select('user_id,started_at,ended_at').eq('team_id',teamId).gt('ended_at',from)):[];
 const clockedText=a=>{const c=clockedDuring({...a.shift,worker_id:a.worker_id},clock);return c?rangeText(c.start,c.end)+' ('+hoursText(hours(c.start,c.end))+')':'no clock times'};
 const name=id=>roster.find(m=>m.user_id===id)?.display_name||'Former member';
 const hours=(a,b)=>((Date.parse(b)-Date.parse(a))/3600000).toFixed(2);
 const item=(who,lines,review)=>{
  const row=el('div');row.className='kappy-pay-approval';row.append(el('strong',who));for(const line of lines)row.append(el('p',line));
  const buttons=[[true,'Approve'],[false,'Decline']].map(([ok,label])=>{const b=el('button',label);b.type='button';if(ok)b.className='kappy-primary';b.onclick=async()=>{for(const x of buttons)x.disabled=true;try{await q(review(ok));await refresh()}catch(e){status.textContent=e.message;for(const x of buttons)x.disabled=false}};return b});
  const actions=el('div');actions.className='kappy-pair';actions.append(...buttons);row.append(actions);box.append(row);
 };
 for(const a of amendments)item(name(a.worker_id),[
  'Scheduled: '+rangeText(a.shift.starts_at,a.shift.ends_at)+' ('+hoursText(hours(a.shift.starts_at,a.shift.ends_at))+')',
  'Clocked: '+clockedText(a),
  'Reported: '+rangeText(a.actual_start,a.actual_end)+' ('+hoursText(hours(a.actual_start,a.actual_end))+')',
  'Reason: '+a.reason
 ],ok=>client.rpc('kappy_review_amendment',{p_shift:a.shift_id,p_start:a.actual_start,p_end:a.actual_end,p_approve:ok}));
 for(const w of work)item(name(w.worker_id),[
  dayText(w.work_date)+', '+w.category,
  hoursText(w.hours)+' at '+money(w.hourly_rate)+' = '+money(Number(w.hours)*Number(w.hourly_rate)),
  ...(w.notes?['Notes: '+w.notes]:[])
 ],ok=>client.rpc('kappy_review_work_entry',{p_id:w.id,p_approve:ok}));
}
