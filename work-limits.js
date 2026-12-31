// How much a caregiver can work: weekly hours, weekly days and rest. The caregiver or the Care Steward sets it; empty means no limit.
const FIELDS=[['max_hours','Most hours a week',168,'0.5'],['max_days','Most days a week',7,'1'],['min_rest','Hours of rest between shifts',72,'1']];
export async function showWorkLimits({client,dialog,member,mine,teamId,titleWithInfo}){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
 const q=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const note=el('p'),close=el('button','Close');note.setAttribute('role','status');close.type='button';close.onclick=()=>dialog.close();
 const title=titleWithInfo(mine?'Your work limits':'Work limits: '+member.display_name,'Kappy won\'t ask '+(mine?'you':'them')+' to take a shift that goes past these. The Care Steward still decides who works. Weeks run Monday through Sunday. Only the caregiver and the Care Steward see this.');
 note.textContent='Loading…';dialog.replaceChildren(...title,note,close);
 let saved;
 try{saved=await q(client.from('kappy_work_limits').select('max_hours,max_days,min_rest').eq('team_id',teamId).eq('user_id',member.user_id).maybeSingle())}
 catch(e){note.textContent='Work limits did not load: '+e.message;return}
 const form=el('form'),save=el('button','Save'),inputs={};form.className='kappy-limits';save.type='submit';save.className='kappy-approve';
 for(const [key,text,max,step] of FIELDS){
  const label=el('label',text),input=inputs[key]=el('input');
  Object.assign(input,{type:'number',min:1,max,step,placeholder:'No limit',value:saved?.[key]??''});input.inputMode=step==='1'?'numeric':'decimal';
  label.append(input);form.append(label);
 }
 form.append(save);note.textContent='';dialog.replaceChildren(...title,form,note,close);
 form.onsubmit=async e=>{
  e.preventDefault();save.disabled=true;note.textContent='';
  const value=key=>inputs[key].value===''?null:Number(inputs[key].value);
  try{await q(client.rpc('kappy_set_limits',{p_team:teamId,p_user:member.user_id,p_hours:value('max_hours'),p_days:value('max_days'),p_rest:value('min_rest')}));note.textContent='Saved.'}
  catch(x){note.textContent='Not saved: '+x.message}
  finally{save.disabled=false}
 };
}
