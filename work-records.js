import {mountCalendarBilling} from './calendar-billing.js?v=0.9.43-beta';
import {mountMonthlyStatements} from './monthly-statements.js?v=0.9.43-beta';
import {mountPayments} from './payments.js?v=0.9.43-beta';
import {el,money,hoursText,plural,dayText,opener,totals} from './hours-view.js?v=0.9.43-beta';
import {mountPayApprovals} from './pay-approvals.js?v=0.9.43-beta';
import {clockTimes} from './clock.js?v=0.9.43-beta';
// Work Records beta. Never trust UI-only permissions: Supabase RLS is authoritative.
export async function mountWorkRecords(client,host,user,teamId){
 host.replaceChildren();
 const section=el('section');section.className='kappy-hours';host.append(section);
 const status=el('p','');status.setAttribute('role','status');section.append(status);
 const query=async p=>{const {data,error}=await p;if(error)throw error;return data};
 const monday=d=>{const x=new Date(d);x.setHours(12,0,0,0);x.setDate(x.getDate()-((x.getDay()+6)%7));return x.toISOString().slice(0,10)};
 const weekStart=monday(new Date()),weekEnd=new Date(weekStart+'T12:00:00');weekEnd.setDate(weekEnd.getDate()+7);
 const end=weekEnd.toISOString().slice(0,10);
 // Each form opens from its own button, so the page stays short.
 const root=host,form=(card,title,types,fields,saveLabel,action)=>{
  const f=el('form'),inputs={};
  const add=(label,input)=>{const wrap=el('label',label);wrap.append(input);f.append(wrap);return input};
  const type=el('select');type.id=types.id;for(const t of types.options){const o=el('option',t[0].toUpperCase()+t.slice(1));o.value=t;type.append(o)}add(types.label,type);
  for(const [key,label,kind,required] of fields){const i=el('input');i.type=kind;i.required=required;if(kind==='number'){i.min='0';i.step=key==='amount'?'0.01':'0.25';i.inputMode='decimal'}if(kind==='date')i.value=new Date().toISOString().slice(0,10);if(kind==='file'){i.accept='image/jpeg,image/png,image/webp';i.id='kappy-receipt-file'}inputs[key]=add(label,i)}
  const problem=el('p');problem.setAttribute('role','status');
  const b=el('button',saveLabel);b.type='submit';b.className='kappy-primary';f.append(problem,b);
  f.addEventListener('submit',async e=>{e.preventDefault();b.disabled=true;problem.textContent='';try{await action(Object.fromEntries(Object.entries(inputs).filter(([,i])=>i.type!=='file').map(([k,i])=>[k,i.value])));await mountWorkRecords(client,root,user,teamId)}catch(err){problem.textContent=err.message.replace('An administrator','The Care Steward')}finally{b.disabled=false}});
  card.append(opener(title,f));
 };
 try{
 const [memberships,entries,expenses,directory,roster]=await Promise.all([
 query(client.from('kappy_members').select('user_id,role,active').eq('team_id',teamId)),
 query(client.from('kappy_work_entries').select('worker_id,category,hours,hourly_rate,work_date,status').eq('team_id',teamId).gte('work_date',weekStart).lt('work_date',end)),
 query(client.from('kappy_expenses').select('id,worker_id,category,amount,spent_on,description,receipt_path').eq('team_id',teamId).gte('spent_on',weekStart).lt('spent_on',end)),
 query(client.rpc('kappy_member_directory',{p_team:teamId})),
 query(client.rpc('kappy_team_roster',{p_team:teamId}))// Only the Care Steward gets rows here. It also names people who left.
 ]);
 const members=memberships.map(m=>({...m,display_name:[...directory,...roster].find(d=>d.user_id===m.user_id)?.display_name}));
 const name=id=>id===user.id?'You':members.find(m=>m.user_id===id)?.display_name||'Former member';
 const work=entries.filter(x=>x.status==='approved'),waiting=entries.filter(x=>x.status==='pending'&&x.worker_id===user.id).length;
 const role=members.find(m=>m.user_id===user.id)?.role;
 const manager=role==='admin'||role==='payroll_manager';
 if(role==='admin')await mountPayApprovals(client,section,teamId,()=>mountWorkRecords(client,host,user,teamId));
 await mountCalendarBilling(client,section,user,teamId,members,role==='admin');
 if(role==='admin'||role==='caregiver')section.append(clockTimes({client,host:section,teamId,userId:user.id,steward:role==='admin',nameOf:name}));
 const card=el('section'),lastDay=new Date(weekStart+'T12:00:00Z');lastDay.setUTCDate(lastDay.getUTCDate()+6);card.className='card';
 card.append(el('h2','Added this week'),el('p',dayText(weekStart)+' to '+dayText(lastDay.toISOString().slice(0,10))));section.append(card);
 const sum=(list,value)=>list.reduce((n,x)=>n+value(x),0),hours=x=>Number(x.hours),pay=x=>Number(x.hours)*Number(x.hourly_rate),cost=x=>Number(x.amount);
 const mine=manager?()=>true:x=>x.worker_id===user.id,shown=work.filter(mine),spent=expenses.filter(mine);
 const care=sum(shown.filter(x=>x.category==='coverage'),hours),extra=sum(shown.filter(x=>x.category!=='coverage'),hours),labor=sum(shown,pay),reimb=sum(spent,cost);
 card.append(totals([...(care?[['Care hours',hoursText(care)]]:[]),['Extra work',hoursText(extra)],['Pay',money(labor)],['Expenses',money(reimb)],['Total',money(labor+reimb)]]));
 if(waiting)card.append(el('p',plural(waiting,'entry','entries')+' of yours waiting for approval, not counted yet.'));
 if(care>168){const note=el('p','Care hours add up to more than a full week. Check for overlapping shifts.');note.className='kappy-warning';card.append(note)}
 const people=[...new Set([...shown,...spent].map(x=>x.worker_id))];
 if(manager&&people.some(id=>id!==user.id))card.append(opener('See each person',totals(people.map(id=>{const w=shown.filter(x=>x.worker_id===id);return [name(id)+', '+hoursText(sum(w,hours)),money(sum(w,pay)+sum(spent.filter(x=>x.worker_id===id),cost))]}))));
 card.append(el('p','Calendar shifts are counted in the weekly statement, not here.'));
 if(role!=='payroll_manager'){
 form(card,'Add extra work',{id:'kappy-work-type',label:'Type of work',options:['groceries','errand','other']},[['work_date','Date','date',true],['hours','Hours','number',true],['notes','Notes (optional)','text',false]],'Save extra work',async v=>query(client.from('kappy_work_entries').insert({...v,hours:Number(v.hours),category:document.getElementById('kappy-work-type')?.value||'coverage',team_id:teamId,worker_id:user.id})));
 form(card,'Add an expense',{id:'kappy-expense-type',label:'Type of expense',options:['groceries','supplies','other']},[['spent_on','Date','date',true],['amount','Amount ($)','number',true],['description','What was it for?','text',true],['receipt','Receipt photo (optional, up to 5 MB)','file',false]],'Save expense',async v=>{
 const file=document.getElementById('kappy-receipt-file')?.files?.[0];
 let receipt_path=null;
 if(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5242880)throw Error('Receipt must be a JPEG, PNG or WebP under 5 MB');
  const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type];
  receipt_path=teamId+'/'+user.id+'/'+crypto.randomUUID()+'.'+ext;
  const {error}=await client.storage.from('kappy-receipts').upload(receipt_path,file,{contentType:file.type,upsert:false});
  if(error)throw error;
 }
 try{await query(client.from('kappy_expenses').insert({...v,amount:Number(v.amount),category:document.getElementById('kappy-expense-type')?.value||'groceries',team_id:teamId,worker_id:user.id,receipt_path}))}
 catch(err){if(receipt_path)await client.storage.from('kappy-receipts').remove([receipt_path]);throw err}
});
 }
 await mountPayments(client,section,user,teamId,weekStart,members,manager,()=>mountWorkRecords(client,host,user,teamId));
 await mountMonthlyStatements(client,section,user,teamId,members,manager);
 const archive=el('section');archive.className='card';archive.append(el('h2','Expenses this week'));
 for(const e of expenses){const line=el('div');line.className='kappy-shift-row';line.append(el('strong',money(e.amount)+', '+e.category),el('p',dayText(e.spent_on)+', '+name(e.worker_id)+(e.description?': '+e.description:'')));
 if(e.receipt_path){const btn=el('button','View receipt');btn.type='button';btn.addEventListener('click',async()=>{btn.disabled=true;try{const {data,error}=await client.storage.from('kappy-receipts').createSignedUrl(e.receipt_path,60);if(error)throw error;window.open(data.signedUrl,'_blank','noopener,noreferrer')}catch(err){status.textContent='Receipt unavailable: '+err.message}finally{btn.disabled=false}});line.append(btn)}archive.append(line)}
 if(!expenses.length)archive.append(el('p','No expenses recorded.'));section.append(archive);
 }catch(err){status.textContent='Work records unavailable: '+err.message}
}
