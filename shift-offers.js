import {isoDay,shiftTimes} from './calendar-days.js?v=0.9.27-beta';
// Shifts the Care Steward asked this person about, with a yes or no. Saying yes does not assign the shift.
export async function mountShiftOffers(client,host,user,teamId){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
 const q=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const box=el('section'),note=el('p');note.setAttribute('role','status');host.append(box);
 const load=async()=>{
  try{
   const rows=await q(client.from('kappy_shift_offers').select('shift_id,answer,shift:kappy_calendar_entries(starts_at,ends_at,status)').eq('team_id',teamId).eq('user_id',user.id));
   const offers=rows.filter(o=>o.shift?.status==='approved'&&Date.parse(o.shift.starts_at)>Date.now()).sort((a,b)=>Date.parse(a.shift.starts_at)-Date.parse(b.shift.starts_at));
   box.replaceChildren(...(offers.length?[el('h4','Can you take a shift? ('+offers.length+')')]:[]),note,...offers.map(card));
  }catch(e){const retry=el('button','Try again');retry.type='button';retry.onclick=load;box.replaceChildren(note,retry);note.textContent='Shift offers did not load: '+e.message}
 };
 function card(o){
  const row=el('div');row.className='kappy-request';
  row.append(el('strong',new Date(isoDay(new Date(o.shift.starts_at))+'T12:00:00').toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'})+' · '+shiftTimes(o.shift)));
  if(o.answer!=='waiting')row.append(el('p',o.answer==='yes'?'You said yes. The Care Steward decides, and Kappy will tell you.':'You said no.'));
  const answers=[[true,o.answer==='no'?'Change to yes':'Yes, I can'],[false,o.answer==='yes'?'Change to no':'No']].filter(([yes])=>o.answer!==(yes?'yes':'no'));
  const buttons=answers.map(([yes,label])=>{const b=el('button',label);b.type='button';if(yes&&o.answer==='waiting')b.className='kappy-approve';b.onclick=async()=>{
   for(const x of buttons)x.disabled=true;
   try{await q(client.rpc('kappy_answer_offer',{p_shift:o.shift_id,p_yes:yes}));note.textContent='Your answer was sent.';await load()}
   catch(e){note.textContent='Not sent: '+e.message;for(const x of buttons)x.disabled=false}
  };return b});
  row.append(...buttons);return row;
 }
 await load();
}
