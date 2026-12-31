// Correcting, removing and putting back Tap & Track records and check-ins. The database decides who may; this only hides what would be refused.
import {el,opener} from './hours-view.js?v=0.9.38-beta';
import {itemFor,describeDetails} from './care-items.js?v=0.9.38-beta';
import {openCard,cardActions,openDetails,removeButton} from './care-details.js?v=0.9.38-beta';
const DAY=86400000;
// What the check-in buttons say, and the word the database keeps.
export const moods=[['😊','Good','good','sun'],['😐','Okay','okay','minus'],['😟','Not great','low','cloud-rain']];
export const moodText=mood=>!mood?'Mood not recorded':moods.find(m=>m[2]===mood)?.[1]||mood[0].toUpperCase()+mood.slice(1);
const dayOf=iso=>new Date(iso+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'});
const shortDay=t=>new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric'}),clock=t=>new Date(t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
const kindOf=e=>'observed_on' in e?'checkin':'activity';
const nameOf=e=>kindOf(e)==='checkin'?'Check-in':e.activity_label;
const whenOf=(e,withDay=true)=>kindOf(e)==='checkin'?dayOf(e.observed_on):(withDay?shortDay(e.occurred_at)+', ':'')+clock(e.occurred_at);
const moreOf=e=>kindOf(e)==='checkin'?moodText(e.mood)+(e.steps==null?'':' · '+e.steps+' steps'):describeDetails(e);

// say(text,button) shows a short result on the Care Notes screen. changed() reloads what that screen shows.
export function careFixes({client,host,teamId,userId,people,say,changed,recentMedications}){
  const call=async promise=>{const {data,error}=await promise;if(error)throw error;return data};
  const steward=people.some(p=>p.user_id===userId&&p.role==='admin');
  const name=id=>id===userId?'you':people.find(p=>p.user_id===id)?.display_name||'a former member';
  const canFix=e=>steward||(e.author_id===userId&&Date.now()-Date.parse(e.created_at)<7*DAY);
  // The screen that asked reloads too, such as the week.
  const done=async(after,text,button)=>{say(text,button);await Promise.all([changed(),after?.()])};

  async function putBack(change,text,after){await call(client.rpc('kappy_restore_care_entry',{p_change:change}));await done(after,text+' is back')}
  function remove(e,after){
    const what=el('p',[nameOf(e),whenOf(e),moreOf(e)].filter(Boolean).join(' · ')),until=new Date(Date.now()+14*DAY).toLocaleDateString('en-US',{month:'long',day:'numeric'});
    what.className='kappy-ask-line';
    const card=openCard(host,'Remove this entry?',what,el('p','It comes off the lists, the weekly charts and any weekly email not sent yet. '+(steward?'You':'You or the Care Steward')+' can put it back until '+until+'.'));
    cardActions(card,'Remove',async()=>{
      const change=await call(client.rpc('kappy_remove_care_entry',{p_kind:kindOf(e),p_id:e.id}));
      const back=el('button','Put it back');back.type='button';
      back.onclick=async()=>{back.disabled=true;try{await putBack(change,nameOf(e),after)}catch{back.disabled=false;back.textContent='Try again'}};
      await done(after,nameOf(e)+' removed',back);
    }).classList.add('kappy-danger');
  }
  async function edit(e,after){
    const again=()=>remove(e,after),saved=()=>done(after,nameOf(e)+' corrected');
    if(kindOf(e)==='checkin'){
      let mood=e.mood;const row=el('div'),date=el('input'),steps=el('input');row.className='kappy-chips kappy-mood-chips';row.setAttribute('role','group');row.setAttribute('aria-label','Mood');
      for(const [emoji,label,value] of moods){const b=el('button',emoji+' '+label);b.type='button';b.setAttribute('aria-pressed',String(value===mood));b.onclick=()=>{mood=value;for(const x of row.children)x.setAttribute('aria-pressed',String(x===b))};row.append(b)}
      date.type='date';date.required=true;date.value=e.observed_on;date.max=new Date().toLocaleDateString('en-CA');
      steps.type='number';steps.inputMode='numeric';steps.min=0;steps.max=200000;steps.value=e.steps??'';
      const field=(label,input)=>{const l=el('label',label);l.append(input);return l};
      const card=openCard(host,'Correct check-in',row,field('Date',date),field('Steps (optional)',steps));
      cardActions(card,'Save',async()=>{await call(client.rpc('kappy_correct_checkin',{p_id:e.id,p_on:date.value,p_mood:mood,p_steps:steps.value===''?null:Number(steps.value)}));await saved()});
      card.form.append(removeButton(card.card,again));return;
    }
    const recent=e.activity_key==='medication'?await recentMedications():[];
    openDetails(host,{title:'Correct '+e.activity_label,item:itemFor(e.activity_key),record:e,recent,remove:again,save:async r=>{
      await call(client.rpc('kappy_correct_activity',{p_id:e.id,p_at:r.occurred_at,p_amount:r.amount,p_details:r.details}));await saved();
    }});
  }
  // One entry on one line, with Edit when this person may change it. full adds its name and day.
  function row(e,after,full=true){
    const line=el('div'),words=el('p'),more=moreOf(e);line.className='kappy-entry';
    if(full)words.append(el('strong',kindOf(e)==='checkin'?whenOf(e):nameOf(e)),document.createTextNode(kindOf(e)==='checkin'?' · '+more:' · '+whenOf(e)+(more?' · '+more:'')));
    else words.append(el('strong',whenOf(e,false)),document.createTextNode(more?' · '+more:''));
    if(e.corrected_at)words.append(el('small',' (corrected)'));
    line.append(words);
    if(canFix(e)){const b=el('button','Edit');b.type='button';b.setAttribute('aria-label','Edit '+nameOf(e)+', '+whenOf(e));b.onclick=()=>edit(e,after);line.append(b)}
    return line;
  }
  // The record of what was changed: everything for the Care Steward, their own entries for everyone else.
  function changes(){
    const list=el('div'),box=opener('Corrected and removed entries',list);
    async function load(){
      if(!box.open)return;
      try{
        const rows=await call(client.rpc('kappy_care_changes',{p_team:teamId}));list.replaceChildren();
        if(!rows.length)list.append(el('p','Nothing was corrected or removed in the last 14 days.'));
        for(const c of rows){
          const e=c.before,line=el('div'),words=el('p'),more=moreOf(e);line.className='kappy-entry';
          words.append(el('strong',nameOf(e)),document.createTextNode(' · '+whenOf(e)+(more?' · '+more:'')),el('small',(c.action==='removed'?'Removed by ':'Before it was corrected by ')+name(c.actor)+', '+shortDay(c.changed_at)));
          line.append(words);
          if(c.restore_until){const b=el('button','Put back');b.type='button';b.setAttribute('aria-label','Put back '+nameOf(e)+', '+whenOf(e));b.onclick=async()=>{b.disabled=true;try{await putBack(c.change_id,nameOf(e))}catch(err){b.disabled=false;say(err?.code==='P0001'?err.message+'.':'Not put back. Check your connection and try again.')}};line.append(b)}
          list.append(line);
        }
      }catch{list.replaceChildren(el('p','The list did not load. Close it and open it again.'))}
    }
    box.addEventListener('toggle',load);box.reload=load;return box;
  }
  return {row,remove,changes};
}
