// The list of Tap & Track records and check-ins: tap one to correct it, the red X removes it, Restore brings it back.
// The database decides who may; this only hides what would be refused.
import {el,opener} from './hours-view.js?v=0.9.43-beta';
import {isoDay} from './calendar-days.js?v=0.9.43-beta';
import {itemFor,describeDetails} from './care-items.js?v=0.9.43-beta';
import {openCard,cardActions,openDetails} from './care-details.js?v=0.9.43-beta';
const DAY=86400000,PAGE=30;
// What the check-in buttons say, and the word the database keeps.
export const moods=[['😊','Good','good','sun'],['😐','Okay','okay','minus'],['😟','Not great','low','cloud-rain']];
const moodText=mood=>!mood?'Mood not recorded':moods.find(m=>m[2]===mood)?.[1]||mood[0].toUpperCase()+mood.slice(1);
const shortDay=t=>new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric'}),clock=t=>new Date(t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
const isCheck=e=>'observed_on' in e,nameOf=e=>isCheck(e)?'Check-in':e.activity_label;
export const dayKeyOf=e=>isCheck(e)?e.observed_on:isoDay(new Date(e.occurred_at));
// A check-in has only a date, so on the day it was saved it sits at that time, and otherwise at the end of its day.
const timeOf=e=>isCheck(e)?(isoDay(new Date(e.created_at))===e.observed_on?Date.parse(e.created_at):new Date(e.observed_on+'T23:59:59').getTime()):Date.parse(e.occurred_at);
const whenOf=e=>isCheck(e)?shortDay(e.observed_on+'T12:00:00'):shortDay(e.occurred_at)+', '+clock(e.occurred_at);
const moreOf=e=>isCheck(e)?moodText(e.mood)+(e.steps==null?'':' · '+Number(e.steps).toLocaleString('en-US')+' steps'):describeDetails(e);
const problemOf=err=>err?.code==='P0001'?err.message+'.':'Not saved. Check your connection and try again.';

export function careFixes({client,host,teamId,userId,people,recentMedications,photos}){
  const call=async promise=>{const {data,error}=await promise;if(error)throw error;return data};
  const steward=people.some(p=>p.user_id===userId&&p.role==='admin');
  const nameFor=id=>id===userId?'you':people.find(p=>p.user_id===id)?.display_name||'a former member';
  const canFix=e=>steward||(e.author_id===userId&&Date.now()-Date.parse(e.created_at)<7*DAY);
  const removeEntry=e=>call(client.rpc('kappy_remove_care_entry',{p_kind:isCheck(e)?'checkin':'activity',p_id:e.id}));
  const restoreEntry=change=>call(client.rpc('kappy_restore_care_entry',{p_change:change}));
  // Every change this person may see, with removed entries as {...entry,removed:change}.
  async function changes(){
    const all=await call(client.rpc('kappy_care_changes',{p_team:teamId}));
    return {removed:all.filter(c=>c.action==='removed').map(c=>({...c.before,removed:c})),before:id=>all.find(c=>c.action==='corrected'&&c.before.id===id)};
  }
  // Takes back what was just saved, from the message that said so.
  function undoButton(say,entry,after){
    const button=(text,work)=>{const b=el('button',text);b.type='button';b.className='kappy-quiet';b.onclick=async()=>{b.disabled=true;try{await work()}catch(err){say(problemOf(err),button(text,work))}};return b};
    const undo=()=>button('Undo',async()=>{
      const change=await removeEntry(entry);
      say(nameOf(entry)+' removed',button('Restore',async()=>{await restoreEntry(change);say(nameOf(entry)+' restored',undo());await after()}));await after();
    });
    return undo();
  }
  async function edit(e,before,after){
    const was=before&&el('p','Before '+nameFor(before.actor)+' corrected it: '+[whenOf(before.before),moreOf(before.before)].filter(Boolean).join(' · '));
    if(was)was.className='kappy-was';
    if(isCheck(e)){
      let mood=e.mood;const row=el('div'),date=el('input'),steps=el('input');row.className='kappy-chips kappy-mood-chips';row.setAttribute('role','group');row.setAttribute('aria-label','Mood');
      for(const [emoji,label,value] of moods){const b=el('button',emoji+' '+label);b.type='button';b.setAttribute('aria-pressed',String(value===mood));b.onclick=()=>{mood=value;for(const x of row.children)x.setAttribute('aria-pressed',String(x===b))};row.append(b)}
      date.type='date';date.required=true;date.value=e.observed_on;date.max=new Date().toLocaleDateString('en-CA');
      steps.type='number';steps.inputMode='numeric';steps.min=0;steps.max=200000;steps.value=e.steps??'';
      const field=(label,input)=>{const l=el('label',label);l.append(input);return l};
      const card=openCard(host,'Correct check-in',row,field('Date',date),field('Steps (optional)',steps),...(was?[was]:[]));
      cardActions(card,'Save',async()=>{await call(client.rpc('kappy_correct_checkin',{p_id:e.id,p_on:date.value,p_mood:mood,p_steps:steps.value===''?null:Number(steps.value)}));await after()});return;
    }
    const recent=e.activity_key==='medication'?await recentMedications():[];
    const pictures=e.activity_key==='meal'?photos.field(e):null;
    openDetails(host,{title:'Correct '+e.activity_label,photos:pictures,item:itemFor(e.activity_key),record:e,recent,note:was,save:async r=>{
      await call(client.rpc('kappy_correct_activity',{p_id:e.id,p_at:r.occurred_at,p_amount:r.amount,p_details:r.details}));await pictures?.save(e);await after();
    }});
  }
  // One entry: its name, time and value, which open the details when tapped, and a red X. A removed one stays in place with Restore.
  function row(e,{before,after}){
    const line=el('div'),fix=!e.removed&&canFix(e),words=el(fix?'button':'div'),title=el('strong',nameOf(e)),problem=el('p');
    line.className='kappy-entry';line.dataset.entry=e.id;words.className='kappy-entry-words';problem.className='kappy-entry-problem';problem.setAttribute('role','status');
    const info=[isCheck(e)?'':clock(e.occurred_at),moreOf(e)].filter(Boolean).join(' · ');
    words.append(title,el('span',info+(e.corrected_at&&!e.removed?' (corrected)':'')));if(e.off_shift){const mark=el('small','Off shift');mark.className='kappy-off-shift';words.append(mark)}line.append(words);
    const act=(text,label,className,work)=>{
      const b=el('button',text);b.type='button';b.className=className;b.setAttribute('aria-label',label+' '+nameOf(e)+', '+whenOf(e));
      b.onclick=async()=>{b.disabled=true;problem.textContent='';try{await work();await after()}catch(err){problem.textContent=problemOf(err);b.disabled=false}};line.append(b);
    };
    if(e.removed){
      line.classList.add('kappy-removed');words.append(el('small','Removed by '+nameFor(e.removed.actor)+(e.removed.restore_until?'. Restore until '+shortDay(e.removed.restore_until):'')));
      if(e.removed.restore_until)act('Restore','Restore','kappy-restore',()=>restoreEntry(e.removed.change_id));
    }else if(fix){
      words.type='button';words.setAttribute('aria-label','Edit '+nameOf(e)+', '+whenOf(e)+(moreOf(e)?', '+moreOf(e):''));words.onclick=()=>edit(e,before?.(e.id),after);
      act('✕','Remove','kappy-x',()=>removeEntry(e));
    }
    const strip=!e.removed&&photos.strip(e);if(strip)line.append(strip);
    line.append(problem);return line;
  }
  // The drop-down: everything recorded, newest first, under a heading for each day.
  function entryList(changed){
    const list=el('div'),box=opener('See and fix entries',list);
    let size=PAGE,request=0,acted=null;
    async function load(){
      if(!box.open)return;const mine=++request;
      if(!list.children.length)list.append(el('p','Loading…'));
      try{
        const [taps,checks,log]=await Promise.all([
          call(client.from('kappy_activity_events').select('id,author_id,activity_key,activity_label,occurred_at,created_at,amount,details,corrected_at,off_shift,photo_before,photo_after').eq('team_id',teamId).order('occurred_at',{ascending:false}).limit(size)),
          call(client.from('kappy_wellbeing').select('id,author_id,observed_on,steps,mood,created_at,corrected_at,off_shift').eq('team_id',teamId).order('observed_on',{ascending:false}).order('created_at',{ascending:false}).limit(size)),
          changes()
        ]);
        if(mine!==request)return;
        const newest=(a,b)=>dayKeyOf(b).localeCompare(dayKeyOf(a))||timeOf(b)-timeOf(a);
        const all=[...taps,...checks,...log.removed].sort(newest),shown=all.slice(0,size),today=isoDay(new Date()),yesterday=isoDay(new Date(Date.now()-DAY));
        const rows=[];let day='';
        for(const e of shown){
          const key=dayKeyOf(e);
          if(key!==day){day=key;const date=new Date(key+'T12:00:00');rows.push(el('h4',(key===today?'Today, ':key===yesterday?'Yesterday, ':date.toLocaleDateString('en-US',{weekday:'long'})+', ')+shortDay(date)))}
          rows.push(row(e,{before:log.before,after:()=>{acted=e.id;changed?.();return load()}}));
        }
        if(!rows.length)rows.push(el('p','Nothing recorded yet.'));
        if(all.length>size||taps.length===size||checks.length===size){const more=el('button','Show earlier');more.type='button';more.className='kappy-show-more';more.onclick=()=>{more.disabled=true;size+=PAGE;load()};rows.push(more)}
        list.replaceChildren(...rows);
        // Keep the keyboard and screen reader on the entry that was just changed.
        if(acted){list.querySelector('[data-entry="'+acted+'"] :is(.kappy-x,.kappy-restore)')?.focus({preventScroll:true});acted=null}
      }catch{if(mine===request){const retry=el('button','The list did not load. Try again');retry.type='button';retry.className='kappy-show-more';retry.onclick=load;list.replaceChildren(retry)}}
    }
    box.addEventListener('toggle',load);return {box,load};
  }
  return {row,changes,undoButton,entryList};
}
