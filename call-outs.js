import {isoDay,shiftTimes} from './calendar-days.js?v=0.9.36-beta';
const DAYS=14;
// A caregiver's way out of a shift: one button, then which shift, then a confirm. Kappy looks for someone else right away.
export async function mountCallOuts(client,host,user,teamId,onChange=()=>{}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
 const q=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const button=(label,action,cls='')=>{const b=el('button',label);b.type='button';b.className=cls;b.onclick=action;return b};
 const when=s=>new Date(isoDay(new Date(s.starts_at))+'T12:00:00').toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'})+' · '+shiftTimes(s);
 const card=(...items)=>{const row=el('div');row.className='kappy-request';row.append(...items);return row};
 const box=el('section'),note=el('p');note.setAttribute('role','status');host.append(box);
 let shifts=[],outs=[];
 const load=async()=>{
  try{
   const now=new Date().toISOString(),soon=new Date(Date.now()+DAYS*864e5).toISOString();
   const [mine,calls]=await Promise.all([
    q(client.from('kappy_calendar_entries').select('id,starts_at,ends_at').eq('team_id',teamId).eq('kind','shift').eq('status','approved').eq('assigned_to',user.id).gt('starts_at',now).lt('starts_at',soon).order('starts_at')),
    q(client.from('kappy_call_outs').select('shift_id,undone_at,shift:kappy_calendar_entries(starts_at,ends_at,status,assigned_to)').eq('team_id',teamId).eq('user_id',user.id).order('created_at',{ascending:false}).limit(50))
   ]);
   shifts=mine;outs=calls.filter(c=>!c.undone_at&&c.shift?.status==='approved'&&!c.shift.assigned_to&&Date.parse(c.shift.starts_at)>Date.now());
   home();
  }catch(e){box.replaceChildren(note,button('Try again',load));note.textContent='Your shifts did not load: '+e.message}
 };
 const home=()=>box.replaceChildren(note,...outs.map(outCard),...(shifts.length?[card(button('I can\'t make a shift',()=>{note.textContent='';shifts.length===1?confirm(shifts[0]):choose()},'kappy-ask'))]:[]));
 const choose=()=>box.replaceChildren(el('h4','Which shift can\'t you make?'),card(...shifts.map(s=>button(when(s),()=>confirm(s),'kappy-ask')),button('Go back',home,'kappy-ask')));
 function confirm(s){
  const reason=el('input'),label=el('label','Reason (optional, only the Care Steward sees it)');reason.maxLength=200;label.append(reason);
  const back=button('Go back',home),yes=button('Yes, I can\'t make it',()=>save([yes,back],()=>client.rpc('kappy_call_out',{p_shift:s.id,p_note:reason.value.trim()}),'The Care Steward knows, and Kappy is looking for someone else.'),'kappy-approve');
  box.replaceChildren(el('h4','You can\'t make this shift?'),note,card(el('strong',when(s)),label,yes,back));
 }
 function outCard(c){
  const undo=button('I can make it after all',()=>save([undo],()=>client.rpc('kappy_undo_call_out',{p_shift:c.shift_id}),'The shift is yours again.'));
  return card(el('strong',when(c.shift)),el('p','You said you can\'t make it. Kappy is looking for someone else.'),undo);
 }
 async function save(buttons,action,done){
  for(const b of buttons)b.disabled=true;note.textContent='';
  try{await q(action());note.textContent=done;await load();onChange()}
  catch(e){note.textContent='Not saved: '+e.message;for(const b of buttons)b.disabled=false}
 }
 await load();
}
