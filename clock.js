// The team's clock: one person is on it at a time, and care entries belong to that person.
// The database keeps the rules and marks entries made off shift; this shows the clock and asks the questions.
import {el,timeText,rangeText,hoursText,pickerValue,opener} from './hours-view.js?v=0.9.41-beta';
import {openCard,cardActions} from './care-details.js?v=0.9.41-beta';
const HOUR=36e5,DAY=24*HOUR,answered=new Map(),COLUMNS='id,user_id,started_at,ended_at,corrected_at,created_at';
const sentence=err=>err?.code==='P0001'?err.message+'.':'Not saved. Check your connection and try again.';
const clockTime=t=>new Date(t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
const since=t=>new Date(t).toDateString()===new Date().toDateString()?clockTime(t):timeText(t);
const read=async promise=>{const {data,error}=await promise;if(error)throw error;return data};
const field=(label,value)=>{const wrap=el('label',label),input=el('input');input.type='datetime-local';input.max=pickerValue(Date.now());input.value=value?pickerValue(value):'';wrap.append(input);return {wrap,input,shown:input.value,saved:value}};
// An untouched time keeps its seconds.
const valueOf=f=>f.input.value===f.shown?f.saved:f.input.value?new Date(f.input.value).toISOString():null;
// Every open screen that shows clock times hears about a change, until it is taken off the page.
const changed=()=>document.dispatchEvent(new Event('kappy-clock'));
function listen(box,load){for(const type of ['kappy-clock','visibilitychange'])document.addEventListener(type,function hear(){if(!box.isConnected)document.removeEventListener(type,hear);else if(!document.hidden)load()})}
// The finished clock times inside a scheduled shift, as one span from first to last.
export function clockedDuring(shift,entries){
  const mine=entries.filter(c=>c.user_id===(shift.assigned_to||shift.worker_id)&&c.ended_at&&Date.parse(c.started_at)<Date.parse(shift.ends_at)&&Date.parse(c.ended_at)>Date.parse(shift.starts_at));
  if(!mine.length)return null;
  const by=key=>mine.map(c=>c[key]).sort((a,b)=>Date.parse(a)-Date.parse(b));return {start:by('started_at')[0],end:by('ended_at').at(-1)};
}
function correct(client,host,entry){
  const start=field('Started',entry.started_at),end=field(entry.ended_at?'Finished':'Finished (leave empty if still working)',entry.ended_at);start.input.required=true;end.input.required=Boolean(entry.ended_at);
  cardActions(openCard(host,'Correct clock times',start.wrap,end.wrap),'Save',async()=>{await read(client.rpc('kappy_correct_clock',{p_id:entry.id,p_start:valueOf(start),p_end:valueOf(end)}));changed()});
}

export function teamClock({client,host,teamId,userId,people}){
  const box=el('section'),words=el('div'),main=el('button'),bar=el('p'),nameOf=id=>people.find(p=>p.user_id===id)?.display_name||'Someone else';
  const canClock=['admin','caregiver'].includes(people.find(p=>p.user_id===userId)?.role),key=userId+':'+teamId;
  box.className='kappy-clock';box.setAttribute('aria-label','Clock');words.className='kappy-clock-words';main.type='button';main.className='kappy-clock-button';bar.className='kappy-clock-status';bar.setAttribute('role','status');box.append(words,main,bar);
  const now=()=>read(client.from('kappy_clock_entries').select(COLUMNS).eq('team_id',teamId).is('ended_at',null).maybeSingle());
  const quiet=(text,work)=>{const b=el('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await work()}catch(err){say(sentence(err))}finally{b.disabled=false}};return b};
  const say=(text,...buttons)=>bar.replaceChildren(el('span',text),...buttons);
  async function clockIn(at=null){const entry=await read(client.rpc('kappy_clock_in',{p_team:teamId,p_at:at}));changed();return entry}
  const undo=entry=>quiet('Undo',async()=>{await read(client.rpc('kappy_undo_clock_in',{p_id:entry.id}));say('Clock-in taken back');changed()});
  const change=entry=>quiet('Change time',async()=>correct(client,host,entry));
  const report=entry=>say('Clocked in at '+clockTime(entry.started_at),undo(entry),change(entry));
  async function start(){
    const on=await now();
    if(!on||on.user_id===userId)return report(await clockIn());
    // Ending someone else's shift is never done by a single tap.
    const when=field('I started',new Date().toISOString());when.input.required=true;
    cardActions(openCard(host,'Take over from '+nameOf(on.user_id)+'?',el('p','Clocking in ends '+nameOf(on.user_id)+'’s shift at the time below. Kappy lets '+nameOf(on.user_id)+' know.'),when.wrap),'Clock in',async()=>{report(await clockIn(when.input.value===when.shown?null:valueOf(when)))});
  }
  async function stop(){const entry=await read(client.rpc('kappy_clock_out',{p_team:teamId}));say('Clocked out at '+clockTime(entry.ended_at),change(entry));changed()}
  async function load(){
    let on;try{on=await now()}catch{words.replaceChildren(el('strong','The clock did not load'));main.hidden=false;main.textContent='Try again';main.onclick=load;return}
    const mine=on?.user_id===userId;
    words.replaceChildren(el('strong',!on?'Nobody is clocked in':mine?'You’re on the clock':nameOf(on.user_id)+' is on the clock'),...(on?[el('span','Since '+since(on.started_at))]:[]));
    box.classList.toggle('kappy-on-clock',mine);main.hidden=!canClock;main.textContent=mine?'Clock out':'Clock in';
    main.onclick=async()=>{main.disabled=true;try{await (mine?stop():start())}catch(err){say(sentence(err));load()}finally{main.disabled=false}};
    if(mine&&Date.now()-Date.parse(on.started_at)>14*HOUR)say('Did you forget to clock out?',change(on));
  }
  // True when it is fine to save. at is when the care happened, if that is known. A care record is never refused:
  // when the question can't be asked, saving goes ahead and the database still marks it.
  async function mayRecord(at=null){
    if(Date.now()<(answered.get(key)||0))return true;
    let on=null,known=true;
    try{if(await read(client.rpc('kappy_on_shift',{p_team:teamId,p_at:at}))!==false)return true}catch{return true}
    try{on=await now()}catch{known=false}
    return new Promise(done=>{
      let yes=false;const offer=canClock&&known,opened=openCard(host,'You’re not clocked in',el('p','This is not saved yet.'+(offer&&on?' Clocking in ends '+nameOf(on.user_id)+'’s shift.':'')));
      opened.card.classList.add('kappy-off-shift-card');opened.card.addEventListener('close',()=>done(yes));
      const anyway=()=>{yes=true;answered.set(key,Date.now()+HOUR)};
      const note=el('p','“Record anyway” saves it marked “Off shift”. Kappy then won’t ask you again for an hour.');note.className='kappy-off-shift-note';
      if(offer){
        const other=el('button','Record anyway');other.type='button';other.className='kappy-cancel';other.onclick=()=>{anyway();opened.card.close()};
        cardActions(opened,'Clock in and save',async()=>{report(await clockIn());yes=true});opened.form.append(other,note);
      }else{opened.form.append(note);cardActions(opened,'Record anyway',anyway)}
    });
  }
  listen(box,load);
  return {box,load,mayRecord};
}

// The list in My Hours: tap a time to correct it, the red X removes it. The database returns everyone's times to the Care Steward only.
export function clockTimes({client,host,teamId,userId,steward,nameOf}){
  const list=el('div'),box=opener('See and fix clock times',list);let size=20;
  async function load(){
    if(!box.open)return;
    try{
      let query=client.from('kappy_clock_entries').select(COLUMNS).eq('team_id',teamId);if(!steward)query=query.eq('user_id',userId);
      const rows=await read(query.order('started_at',{ascending:false}).limit(size));
      list.replaceChildren(...rows.map(c=>{
        const line=el('div'),fix=steward||Date.now()-Date.parse(c.created_at)<7*DAY,words=el(fix?'button':'div'),problem=el('p'),span=c.ended_at?rangeText(c.started_at,c.ended_at):timeText(c.started_at)+', still on the clock';
        line.className='kappy-entry';words.className='kappy-entry-words';problem.className='kappy-entry-problem';problem.setAttribute('role','status');
        words.append(el('strong',steward?nameOf(c.user_id):span),el('span',[steward?span:'',c.ended_at?hoursText((Date.parse(c.ended_at)-Date.parse(c.started_at))/HOUR):''].filter(Boolean).join(' · ')+(c.corrected_at?' (corrected)':'')));line.append(words);
        if(fix){
          const x=el('button','✕');x.type=words.type='button';x.className='kappy-x';x.setAttribute('aria-label','Remove '+span);words.setAttribute('aria-label','Correct '+(steward?nameOf(c.user_id)+', ':'')+span);words.onclick=()=>correct(client,host,c);
          x.onclick=async()=>{if(!confirm('Remove these clock times? This cannot be undone in the app.'))return;x.disabled=true;try{await read(client.rpc('kappy_remove_clock',{p_id:c.id}));changed()}catch(err){problem.textContent=sentence(err);x.disabled=false}};line.append(x);
        }
        line.append(problem);return line;
      }),...(rows.length?[]:[el('p','No clock times yet.')]));
      if(rows.length===size){const more=el('button','Show earlier');more.type='button';more.className='kappy-show-more';more.onclick=()=>{size+=20;load()};list.append(more)}
    }catch{const retry=el('button','The list did not load. Try again');retry.type='button';retry.className='kappy-show-more';retry.onclick=load;list.replaceChildren(retry)}
  }
  box.addEventListener('toggle',load);listen(box,load);return box;
}
