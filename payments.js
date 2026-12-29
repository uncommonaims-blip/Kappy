import {el,money,dayText,timeText,opener} from './hours-view.js?v=0.9.34-beta';
const personName=m=>!m?'Former member':(m.display_name||'Former member')+(m.active===false?' (left the team)':'');
export async function mountPayments(client,section,user,teamId,weekStart,members,manager,refresh){
 const box=el('section');box.className='card';box.append(el('h2','Checks this week'));section.append(box);
 const {data:payments,error}=await client.from('kappy_payments').select('id,worker_id,amount,check_number,written_on,delivery_note,received_at').eq('team_id',teamId).eq('week_start',weekStart);
 const name=id=>id===user.id?'You':personName(members.find(m=>m.user_id===id));
 if(error){box.append(el('p','Payments unavailable: '+error.message));return}
 for(const p of payments){const row=el('div');row.className='kappy-shift-row';row.append(el('strong',name(p.worker_id)+', '+money(p.amount)),el('p','Check #'+p.check_number+', written '+dayText(p.written_on)),el('p',p.delivery_note),el('p',p.received_at?'Received '+timeText(p.received_at):'Not confirmed as received yet'));box.append(row);
 if(p.worker_id===user.id&&!p.received_at){const b=el('button','Confirm check received');b.onclick=async()=>{if(!confirm('Confirm physical receipt of check #'+p.check_number+'?'))return;b.disabled=true;const {error}=await client.from('kappy_payments').update({received_at:new Date().toISOString()}).eq('id',p.id).is('received_at',null);if(error){box.append(el('p',error.message));b.disabled=false}else refresh()};row.append(b)}}
 if(!payments.length)box.append(el('p','No checks recorded.'));
 if(!manager)return;
 const form=el('form');const inputs={};
 for(const [key,label,type] of [['worker_id','Caregiver','select'],['amount','Amount ($)','number'],['check_number','Check number','text'],['written_on','Date written','date'],['delivery_note','Where left or who received it','text']]){const wrap=el('label',label+' '),i=el(type==='select'?'select':'input');if(type==='select'){const blank=el('option','Choose a person');blank.value='';i.append(blank);for(const m of members.filter(m=>m.role!=='family').sort((a,b)=>(b.active!==false)-(a.active!==false))){const o=el('option',name(m.user_id));o.value=m.user_id;i.append(o)}}else{i.type=type;if(type==='date')i.value=new Date().toISOString().slice(0,10);if(type==='number'){i.min='0.01';i.step='0.01'}}i.required=true;wrap.append(i);form.append(wrap);inputs[key]=i}
 const save=el('button','Save check');save.type='submit';save.className='kappy-primary';form.append(save);form.onsubmit=async e=>{e.preventDefault();save.disabled=true;const record={team_id:teamId,week_start:weekStart,recorded_by:user.id,...Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value]))};record.amount=Number(record.amount);const {error}=await client.from('kappy_payments').insert(record);if(error){box.append(el('p',error.message));save.disabled=false}else refresh()};box.append(opener('Record a check',form));
}
