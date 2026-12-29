// Deleting a team hides it for everyone; the Care Steward can restore it for 14 days.
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
const day=t=>new Date(t).toLocaleDateString(undefined,{month:'long',day:'numeric'});

// Returns null when the database does not support team deletion yet, so the rest of the app keeps working.
export async function loadDeletedTeams(client){const {data,error}=await client.rpc('kappy_deleted_teams');return error?null:data}

export function deletedTeams(client,teams,refresh){
 const box=el('section');if(!teams?.length)return box;
 const status=el('p');status.setAttribute('role','status');box.append(el('h3','Recently deleted teams'));
 for(const t of teams){
  const row=el('div');row.className='kappy-deleted-team';
  row.append(el('strong',t.name),el('p','Deleted by '+t.deleted_by_name.replace('An administrator','the Care Steward')+' on '+day(t.deleted_at)+'. '+(t.can_restore?'You can':'The Care Steward can')+' restore it until '+day(t.restore_until)+'.'));
  if(t.can_restore){const b=el('button','Restore '+t.name);b.type='button';b.onclick=async()=>{b.disabled=true;const {error}=await client.rpc('kappy_restore_team',{p_team:t.team_id});if(error){status.textContent='Could not restore: '+error.message;b.disabled=false}else await refresh()};row.append(b)}
  box.append(row);
 }
 box.append(status);return box;
}

export function deleteTeam(client,team,members,onDeleted){
 const box=el('section');box.append(el('h3','Delete this team'));
 const open=el('button','Delete team…');open.type='button';
 const dialog=el('dialog');dialog.className='kappy-member-profile';box.append(open,dialog);
 open.onclick=async()=>{
  open.disabled=true;
  const {count}=await client.from('kappy_calendar_entries').select('id',{count:'exact',head:true}).eq('team_id',team.id).eq('kind','shift').eq('status','approved').gt('ends_at',new Date().toISOString());
  open.disabled=false;
  const others=members.length,names=others>3?others+' other people':new Intl.ListFormat('en').format(members.map(m=>m.display_name)),form=el('form'),input=el('input'),label=el('label','Type the team name, '+team.name+', to confirm'),go=el('button','Delete '+team.name),cancel=el('button','Cancel'),status=el('p');
  status.setAttribute('role','status');input.required=true;input.autocomplete='off';label.append(input);go.type='submit';go.className='kappy-danger';go.disabled=true;cancel.type='button';cancel.onclick=()=>dialog.close();
  input.oninput=()=>{go.disabled=input.value.trim().toLowerCase()!==team.name.trim().toLowerCase()};
  form.append(el('h3','Delete '+team.name+'?'),
   el('p',(others?'You and '+names+' lose':'You are the only person on this team. You lose')+' access right away to its calendar, messages, care notes, hours and pay records.'),
   ...(count?[el('p','It still has '+count+(count===1?' current or upcoming shift.':' current or upcoming shifts.'))]:[]),
   el('p','The Care Steward can restore it, with everything in it, for 14 days. After that it stays closed, but its records are kept until permanent deletion is set up. Some records may have to be kept longer by law.'),
   label,go,cancel,status);
  form.onsubmit=async e=>{e.preventDefault();go.disabled=true;const {data,error}=await client.rpc('kappy_delete_team',{p_team:team.id,p_name:input.value});if(error){status.textContent='Not deleted: '+error.message;go.disabled=false;return}dialog.close();await onDeleted(day(data))};
  dialog.replaceChildren(form);dialog.showModal();
 };
 return box;
}
