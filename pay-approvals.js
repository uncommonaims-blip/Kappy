// Lists hour changes and extra work that caregivers entered, for an administrator to approve or decline.
export async function mountPayApprovals(client,section,teamId,refresh){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
 const q=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const box=el('section');box.className='card';section.append(box);
 const status=el('p');status.setAttribute('role','status');
 const [roster,amendments,work]=await Promise.all([
  q(client.rpc('kappy_team_roster',{p_team:teamId})),
  q(client.from('kappy_shift_amendments').select('shift_id,worker_id,actual_start,actual_end,reason,shift:kappy_calendar_entries(starts_at,ends_at)').eq('team_id',teamId).eq('status','pending').order('actual_start')),
  q(client.from('kappy_work_entries').select('id,worker_id,work_date,category,hours,hourly_rate,notes').eq('team_id',teamId).eq('status','pending').order('work_date'))
 ]);
 box.append(el('h2','Pay changes to approve ('+(amendments.length+work.length)+')'),status);
 if(!amendments.length&&!work.length){box.append(el('p','Nothing is waiting.'));return}
 const name=id=>roster.find(m=>m.user_id===id)?.display_name||'Former member';
 const time=t=>new Date(t).toLocaleString([],{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
 const hours=(a,b)=>((Date.parse(b)-Date.parse(a))/3600000).toFixed(2);
 const item=(who,lines,review)=>{
  const row=el('div');row.className='kappy-pay-approval';row.append(el('strong',who));for(const line of lines)row.append(el('p',line));
  const buttons=[[true,'Approve'],[false,'Decline']].map(([ok,label])=>{const b=el('button',label);b.type='button';b.onclick=async()=>{for(const x of buttons)x.disabled=true;try{await q(review(ok));await refresh()}catch(e){status.textContent=e.message;for(const x of buttons)x.disabled=false}};return b});
  row.append(...buttons);box.append(row);
 };
 for(const a of amendments)item(name(a.worker_id),[
  'Scheduled: '+time(a.shift.starts_at)+' – '+time(a.shift.ends_at)+' ('+hours(a.shift.starts_at,a.shift.ends_at)+' h)',
  'Reported: '+time(a.actual_start)+' – '+time(a.actual_end)+' ('+hours(a.actual_start,a.actual_end)+' h)',
  'Reason: '+a.reason
 ],ok=>client.rpc('kappy_review_amendment',{p_shift:a.shift_id,p_start:a.actual_start,p_end:a.actual_end,p_approve:ok}));
 for(const w of work)item(name(w.worker_id),[
  w.work_date+' · '+w.category+' · '+Number(w.hours).toFixed(2)+' h at $'+Number(w.hourly_rate).toFixed(2)+' = $'+(Number(w.hours)*Number(w.hourly_rate)).toFixed(2),
  ...(w.notes?['Notes: '+w.notes]:[])
 ],ok=>client.rpc('kappy_review_work_entry',{p_id:w.id,p_approve:ok}));
}
