// "See the week": one simple chart per Tap & Track item, with anything that needs attention first.
import {el} from './hours-view.js?v=0.9.43-beta';
import {dayKeyOf} from './care-fixes.js?v=0.9.43-beta';
import {careItems,weekStart,weekDays,summarize,dayDetail,quantity} from './care-items.js?v=0.9.43-beta';
const NS='http://www.w3.org/2000/svg';
const marks={
  good:{word:'On track',fill:'#1c8a3c',ink:'#fff',shape:'M12 1a11 11 0 1 0 0 22a11 11 0 1 0 0-22z',mark:'M7 12.5l3.5 3.5 6.7-7.4'},
  watch:{word:'Keep an eye on',fill:'#fbb315',ink:'#2a2005',shape:'M10.2 2.6a2.1 2.1 0 0 1 3.6 0l9 16.2a2.1 2.1 0 0 1-1.8 3.2H3a2.1 2.1 0 0 1-1.8-3.2z',mark:'M12 8.8v5.2M12 17.9v.1'},
  bad:{word:'Needs attention',fill:'#d03434',ink:'#fff',shape:'M12 1a11 11 0 1 0 0 22a11 11 0 1 0 0-22z',mark:'M12 6.5v6.7M12 17.3v.1'}
};
function symbol(level,size,labelled){
  const m=marks[level],svg=document.createElementNS(NS,'svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width',size);svg.setAttribute('height',size);
  if(labelled){svg.setAttribute('role','img');svg.setAttribute('aria-label',m.word)}else svg.setAttribute('aria-hidden','true');
  for(const attrs of [{d:m.shape,fill:m.fill},{d:m.mark,fill:'none',stroke:m.ink,'stroke-width':2.6,'stroke-linecap':'round','stroke-linejoin':'round'}]){
    const p=document.createElementNS(NS,'path');for(const [k,v] of Object.entries(attrs))p.setAttribute(k,v);svg.append(p);
  }
  return svg;
}
const PLOT=132,LABEL=32;
const flagOf=day=>day.state==='above'||day.state==='below'?(day.far?'bad':'watch'):null;
const rangeText=(item,r)=>Number(r.low)===Number(r.high)?quantity(item,Number(r.high))+' a day':Number(r.low)+' to '+quantity(item,Number(r.high))+' a day';

function chart(week,footer,onPick){
  const {item,range,days}=week,plot=el('div');plot.className='kappy-week-plot';
  const bars=item.measure==='amount',max=Math.max(range?Number(range.high):0,...days.map(d=>d.value||0),1),px=v=>Math.round(v/max*PLOT);
  if(bars&&range){const band=el('span');band.className='kappy-week-band';band.style.bottom=LABEL+px(Number(range.low))+'px';band.style.height=Math.max(px(Number(range.high))-px(Number(range.low)),4)+'px';plot.append(band)}
  let picked=null;const usual=footer.textContent;
  for(const day of days){
    const b=el('button');b.type='button';b.setAttribute('aria-label',dayDetail(item,day));b.setAttribute('aria-pressed','false');
    const flag=flagOf(day);if(flag)b.append(symbol(flag,22));
    if(day.state==='ahead'){const gap=el('span');gap.className='kappy-week-ahead';b.append(gap)}
    else if(day.state==='none'||(bars&&!day.value)){const ring=el('span',day.taps?'?':'');ring.className='kappy-week-none';b.append(ring)}
    else if(bars){const bar=el('span',px(day.value)>=22?String(Math.round(day.value*100)/100)+(day.partial?'+':''):'');bar.className='kappy-week-bar';bar.style.height=Math.max(px(day.value),6)+'px';bar.style.background=item.color;b.append(bar)}
    else{const dot=el('span',day.value===1?'✓':String(day.value));dot.className='kappy-week-dot';dot.style.background=item.color;b.append(dot)}
    const letter=el('span',day.date.toLocaleDateString('en-US',{weekday:'narrow'}));letter.className='kappy-week-letter';b.append(letter);
    b.onclick=()=>{const again=picked===b;picked?.setAttribute('aria-pressed','false');picked=again?null:b;if(picked)b.setAttribute('aria-pressed','true');footer.textContent=picked?dayDetail(item,day):usual;onPick(picked?day:null)};
    b.dataset.day=day.key;
    plot.append(b);
  }
  return plot;
}

export function mountCareWeek({client,host,teamId,userId,canSetRanges,titleWithInfo,fixes,onBack}){
  let offset=0,request=0,ranges=[],open=null;
  const read=async promise=>{const {data,error}=await promise;if(error)throw error;return data};
  const back=el('button','‹ Tap & Track');back.type='button';back.className='kappy-week-back';back.onclick=onBack;
  const [title,info]=titleWithInfo('This week','Green check: in range on most days. Yellow triangle: in range about half the days, or too few records to tell. Red circle: out of range on most days. A dashed circle means nobody recorded anything, so Kappy doesn’t know. Agree on each range with the doctor. Tap any day to see its entries and fix a mistake.');
  const heading=title.querySelector('h3'),dates=el('p'),nav=el('div'),body=el('div');
  nav.className='kappy-week-nav';dates.className='kappy-week-dates';
  const arrow=(text,label,step)=>{const b=el('button',text);b.type='button';b.setAttribute('aria-label',label);b.onclick=()=>{offset+=step;open=null;load()};return b};
  const previous=arrow('‹','Previous week',-1),next=arrow('›','Next week',1),middle=el('div');middle.append(title,dates);nav.append(previous,middle,next);
  host.replaceChildren(back,nav,info,body);

  function rangeForm(item,range){
    const wrap=el('details');wrap.className='kappy-range';wrap.append(el('summary',range?'Change range':'Set a range'));
    const form=el('form'),status=el('p');status.setAttribute('role','status');
    const number=(label,value)=>{const l=el('label',label),i=el('input');i.type='number';i.inputMode='decimal';i.min=0;i.max=1440;i.step='any';i.required=true;i.value=value??'';l.append(i);form.append(l);return i};
    const low=number('Lowest, '+item.many+' a day',range?.low),high=number('Highest, '+item.many+' a day',range?.high);
    const ok=el('button','Save range');ok.type='submit';form.append(ok);
    const store=async work=>{status.textContent='Saving…';try{await read(work());await load()}catch{status.textContent='Not saved. Check your connection and try again.'}};
    if(range){const drop=el('button','Remove range');drop.type='button';drop.className='kappy-cancel';drop.onclick=()=>store(()=>client.from('kappy_care_ranges').delete().eq('team_id',teamId).eq('activity_key',item.key));form.append(drop)}
    form.append(status);
    form.onsubmit=e=>{e.preventDefault();const a=Number(low.value),b=Number(high.value);if(a>b||b<=0){status.textContent='The highest must be more than zero and at least the lowest.';return}
      store(()=>client.from('kappy_care_ranges').upsert({team_id:teamId,activity_key:item.key,low:a,high:b,updated_by:userId,updated_at:new Date().toISOString()},{onConflict:'team_id,activity_key'}))};
    wrap.append(form);return wrap;
  }
  function draw(events,start,log){
    const order={bad:0,watch:1,good:2},weeks=careItems.map(item=>summarize(item,events,ranges.find(r=>r.activity_key===item.key),start)).sort((a,b)=>(order[a.level]??3)-(order[b.level]??3));
    body.replaceChildren();
    const top=el('div');top.className='kappy-week-top';
    for(const level of ['bad','watch','good']){
      const group=weeks.filter(w=>w.level===level);if(!group.length)continue;
      const row=el('button'),words=el('span');row.type='button';words.append(el('small',marks[level].word),el('strong',group.map(w=>w.item.name).join(', ')));row.append(symbol(level,36),words);
      row.onclick=()=>cards.get(group[0].item.key).scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});top.append(row);
    }
    if(!top.children.length)top.append(el('p',ranges.length?'Nothing to judge yet this week.':canSetRanges?'Set a range on a chart below to see checks, triangles and circles.':'The family or the Care Steward can set ranges to show checks, triangles and circles.'));
    const cards=new Map();body.append(top);
    for(const week of weeks){
      const {item,range}=week,card=el('section');card.className='kappy-week-card';card.setAttribute('aria-label',item.name);cards.set(item.key,card);
      const head=el('div'),icon=el('span',item.emoji),words=el('div');head.className='kappy-week-head';icon.className='kappy-week-icon';icon.style.background=item.tint;icon.setAttribute('aria-hidden','true');
      words.append(el('h4',item.name),el('p',week.reason));head.append(icon,words);if(week.level)head.append(symbol(week.level,40,true));
      const footer=el('p',range?'Range: '+rangeText(item,range):'No range set');footer.className='kappy-week-foot';footer.setAttribute('aria-live','polite');
      // Tapping a day lists what was recorded, so a mistake can be fixed where it shows.
      const entries=el('div');entries.className='kappy-entries';
      const plot=chart(week,footer,day=>{open=day&&{item:item.key,day:day.key};entries.replaceChildren(...(day?[...events,...log.removed.filter(e=>e.occurred_at)].filter(e=>e.activity_key===item.key&&dayKeyOf(e)===day.key).sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)).map(e=>fixes.row(e,{before:log.before,after:load})):[]))});
      card.append(head,plot,footer,entries);if(open?.item===item.key)plot.querySelector('[data-day="'+open.day+'"]')?.click();
      if(canSetRanges)card.append(rangeForm(item,range));
      body.append(card);
    }
  }
  async function load(){
    const mine=++request,start=weekStart(new Date(),offset),days=weekDays(start),end=new Date(start.getFullYear(),start.getMonth(),start.getDate()+7);
    const short=d=>d.toLocaleDateString('en-US',{month:'short',day:'numeric'});
    heading.textContent=offset===0?'This week':offset===-1?'Last week':'Week of '+short(start);dates.textContent=short(days[0])+' to '+short(days[6]);next.disabled=offset>=0;
    if(!body.children.length)body.append(el('p','Loading…'));
    try{
      const [events,set,log]=await Promise.all([
        read(client.from('kappy_activity_events').select('id,author_id,activity_key,activity_label,occurred_at,created_at,amount,details,corrected_at,off_shift,photo_before,photo_after').eq('team_id',teamId).gte('occurred_at',start.toISOString()).lt('occurred_at',end.toISOString()).in('activity_key',careItems.map(x=>x.key)).order('occurred_at',{ascending:false}).limit(1000)),
        read(client.from('kappy_care_ranges').select('activity_key,low,high').eq('team_id',teamId)),
        fixes.changes()
      ]);
      if(mine!==request)return;ranges=set;draw(events,start,log);
    }catch{
      if(mine!==request)return;const retry=el('button','The week did not load. Try again');retry.type='button';retry.onclick=load;body.replaceChildren(retry);
    }
  }
  return load();
}
