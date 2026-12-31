// "Food by month": what was recorded about meals and water, as one page per month. It only counts; it never judges nutrition.
import {el} from './hours-view.js?v=0.9.42-beta';
import {openCard,cardActions} from './care-details.js?v=0.9.42-beta';
const amounts=['All','Most','Half','A little','Not noted'],many=(n,one)=>n+' '+one+(n===1?'':'s'),tidy=n=>String(Math.round(n*10)/10);
const pad=n=>String(n).padStart(2,'0');

export function mountFoodMonth({client,host,teamId,steward,titleWithInfo,onBack}){
  const now=new Date();let year=now.getFullYear(),month=now.getMonth(),request=0;
  const back=el('button','‹ Tap & Track'),body=el('div'),nav=el('div'),middle=el('div'),state=el('p');back.type='button';back.className='kappy-week-back';back.onclick=onBack;
  const [title,info]=titleWithInfo('Food by month','This counts what caregivers recorded: meals, how much was eaten, cups of water and notes. It cannot say how many calories, how much protein or how large a portion was, because nobody records that. A day without a record may only mean nobody tapped the button. A month is saved on the 8th of the next month, once the time to fix entries is over.');
  const heading=title.querySelector('h3'),arrow=(text,label,step)=>{const b=el('button',text);b.type='button';b.setAttribute('aria-label',label);b.onclick=()=>{const d=new Date(year,month+step,1);year=d.getFullYear();month=d.getMonth();load()};return b};
  const previous=arrow('‹','Previous month',-1),next=arrow('›','Next month',1);state.className='kappy-week-dates';nav.className='kappy-week-nav';middle.append(title,state);nav.append(previous,middle,next);
  host.replaceChildren(back,nav,info,body);
  const card=(name,...parts)=>{const c=el('section');c.className='kappy-week-card';c.setAttribute('aria-label',name);c.append(el('h4',name),...parts);return c};

  function draw(r){
    const last=new Date(year,month+1,0).getDate(),current=year===now.getFullYear()&&month===now.getMonth(),so=current?now.getDate():last;
    const day=new Map(r.days.map(d=>[d.d,d])),fed=r.days.filter(d=>d.meals),drank=r.days.filter(d=>d.drinks),cups=drank.reduce((n,d)=>n+Number(d.cups),0),unknown=drank.some(d=>d.unknown);
    const line=(big,small)=>{const p=el('p');p.className='kappy-food-line';p.append(el('strong',big),el('span',small));return p};
    const parts=[card('In short',
      line(many(r.meals,'meal'),r.meals?'recorded on '+fed.length+' of '+many(so,'day')+', about '+tidy(r.meals/fed.length)+' a day':'recorded'),
      line((unknown?'At least ':'')+many(Number(tidy(cups)),'cup')+' of water',drank.length?'recorded on '+drank.length+' of '+many(so,'day')+', '+(unknown?'at least ':'about ')+tidy(cups/drank.length)+' a day':'recorded'))];
    if(r.meals){
      const rows=el('dl'),most=Math.max(...Object.values(r.eaten));rows.className='kappy-food-bars';
      for(const a of amounts){const n=r.eaten[a]||0,value=el('dd'),bar=el('span');bar.style.width=n/most*100+'%';bar.hidden=!n;if(a==='Not noted')bar.className='kappy-food-unknown';value.append(bar,el('b',String(n)));rows.append(el('dt',a),value)}
      parts.push(card('How much was eaten',rows));
    }
    const grid=el('div'),detail=el('p','Tap a day to see it.');grid.className='kappy-food-days';detail.className='kappy-week-foot';detail.setAttribute('aria-live','polite');
    for(const letter of ['S','M','T','W','T','F','S']){const h=el('span',letter);h.setAttribute('aria-hidden','true');grid.append(h)}
    for(let d=1;d<=last;d++){
      const x=day.get(d),b=el('button'),name=new Date(year,month,d).toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric'});b.type='button';if(d===1)b.style.gridColumnStart=new Date(year,month,1).getDay()+1;
      const said=name+': '+(d>so?'still to come':x?[x.meals?many(x.meals,'meal'):'no meals recorded',x.drinks?(x.unknown?'at least ':'')+many(Number(tidy(Number(x.cups))),'cup')+' of water':'no water recorded'].join(', '):'no record');
      b.append(el('small',String(d)),el('strong',d>so?'':x?.meals?String(x.meals):'–'));b.setAttribute('aria-label',said);b.setAttribute('aria-pressed','false');b.disabled=d>so;if(x?.meals)b.className='kappy-food-fed';
      b.onclick=()=>{for(const o of grid.querySelectorAll('button'))o.setAttribute('aria-pressed',String(o===b));detail.textContent=said};grid.append(b);
    }
    parts.push(card('Meals each day',grid,detail));
    if(r.notes.length){
      const list=el('details'),ul=el('ul');list.className='kappy-range';list.append(el('summary','See '+many(r.notes.length,'note')),ul);
      for(const n of r.notes)ul.append(el('li',new Date(n.at).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' · '+[n.eaten,n.note].filter(Boolean).join(' · ')));
      parts.push(card('Meal notes',list));
    }
    if(steward){
      const b=el('button',r.clearing?'Keep all photos':'Clear old photos…');b.type='button';b.className='kappy-see-food';
      b.onclick=()=>{
        const set=on=>async()=>{const {error}=await client.rpc('kappy_set_photo_clearing',{p_team:teamId,p_on:on});if(error)throw error;await load()};
        const opened=r.clearing?openCard(host,'Keep all photos?',el('p','Kappy stops clearing meal photos. Photos that are already gone do not come back.')):openCard(host,'Clear old photos?',el('p','Each night, Kappy deletes meal photos that are over a month old, once that month’s report is saved. Deleted photos cannot be brought back. The written meal entries and the reports stay.'));
        cardActions(opened,r.clearing?'Keep all photos':'Start clearing',set(!r.clearing));
      };
      parts.push(card('Meal photos',el('p',r.clearing?'Cleared after about a month, once the report is saved.':'All photos are kept.'),b));
    }
    body.replaceChildren(...parts);
  }
  async function load(){
    const mine=++request;heading.textContent=new Date(year,month,1).toLocaleDateString('en-US',{month:'long',year:'numeric'});next.disabled=year===now.getFullYear()&&month===now.getMonth();state.textContent='Loading…';
    try{
      const {data,error}=await client.rpc('kappy_food_month',{p_team:teamId,p_month:year+'-'+pad(month+1)+'-01'});if(error)throw error;if(mine!==request)return;
      state.textContent=data.saved_at?'Report saved':next.disabled?'So far this month':'Not saved yet';draw(data);
    }catch{if(mine!==request)return;state.textContent='';const retry=el('button','The month did not load. Try again');retry.type='button';retry.onclick=load;body.replaceChildren(retry)}
  }
  return load();
}
