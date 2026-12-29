// The Tap & Track items: what each button records, and how its week is judged. No browser needed, so it can be tested alone.
import {isoDay} from './calendar-days.js?v=0.9.33-beta';
const minutes=(...list)=>list.map(n=>[n<60?n+' min':n/60+(n===60?' hour':' hours'),n]);
// measure 'count' = how many times a day; otherwise the amounts of the day are added up.
export const careItems=[
  {key:'outside',label:'Went outside',emoji:'🌳',symbol:'♧',name:'Time outside',measure:'count',one:'time',many:'times',color:'#5c7f1c',tint:'#ebf2db',ask:'How long?',choices:minutes(15,30,60,120),unit:'minutes'},
  {key:'water',label:'Had water',emoji:'💧',symbol:'◉',name:'Water',measure:'amount',one:'cup',many:'cups',color:'#257de0',tint:'#e2eefb',ask:'How much?',choices:[['¼ cup',.25],['½ cup',.5],['1 cup',1],['2 cups',2]],unit:'cups'},
  {key:'meal',label:'Ate a meal',emoji:'🍽️',symbol:'▤',name:'Meals',measure:'count',one:'meal',many:'meals',color:'#d9651f',tint:'#fbeadf',ask:'How much was eaten?',words:['A little','Half','Most','All']},
  {key:'walk',label:'Went for a walk',emoji:'🚶',symbol:'➜',name:'Walks',measure:'amount',one:'minute',many:'minutes',color:'#008a73',tint:'#ddf2ed',ask:'How long?',choices:minutes(5,15,30,45),unit:'minutes'},
  {key:'nap',label:'Had a nap',emoji:'😴',symbol:'☾',name:'Naps',measure:'amount',one:'minute',many:'minutes',color:'#9a3fb5',tint:'#f3e6f7',ask:'How long?',choices:minutes(15,30,60,120),unit:'minutes'},
  {key:'medication',label:'Medication',emoji:'💊',symbol:'✚',name:'Medication',measure:'count',one:'time',many:'times',color:'#3f5fa8',tint:'#e5eaf6',ask:'Which medication, and how much?',list:true},
  {key:'bms',label:'BMS',emoji:'💩',symbol:'●',name:'BMS',measure:'count',one:'time',many:'times',color:'#8a5a33',tint:'#f3e9e0',ask:'What was it like?',words:['Hard','Normal','Loose','Watery']}
];
export const itemFor=key=>careItems.find(x=>x.key===key);
const tidy=n=>String(Math.round(n*100)/100);
export const quantity=(item,n)=>tidy(n)+' '+(n===1?item.one:item.many);
// What a saved record says after its name and time.
export function describeDetails(event){
  const item=itemFor(event.activity_key),amount=event.amount==null?'':item?.unit==='cups'?quantity(item,Number(event.amount)):tidy(Number(event.amount))+' '+(Number(event.amount)===1?'minute':'minutes');
  return [amount,(event.details||'').split('\n').join(', ')].filter(Boolean).join(' · ');
}
// Monday of the week, moved by whole weeks. Dates use the calendar, not 24-hour steps, so clock changes don't shift them.
export function weekStart(now,offset=0){return new Date(now.getFullYear(),now.getMonth(),now.getDate()-(now.getDay()+6)%7+offset*7)}
export const weekDays=start=>Array.from({length:7},(_,i)=>new Date(start.getFullYear(),start.getMonth(),start.getDate()+i));

// One item's week. A day nobody recorded is "none", never a failure, and nothing is judged until the team sets a range.
export function summarize(item,events,range,start,now=new Date()){
  const today=isoDay(now),low=range?Number(range.low):0,high=range?Number(range.high):0;
  const days=weekDays(start).map(date=>{
    const key=isoDay(date),mine=events.filter(e=>e.activity_key===item.key&&isoDay(new Date(e.occurred_at))===key);
    const day={date,key,taps:mine.length,value:null,state:key>today?'ahead':'none',far:false};
    if(!mine.length)return day;
    const missing=item.measure==='amount'&&mine.some(e=>e.amount==null);
    day.value=item.measure==='count'?mine.length:mine.reduce((sum,e)=>sum+Number(e.amount||0),0);
    day.partial=missing;day.state='seen';
    if(!range)return day;
    if(day.value>high){day.state='above';day.far=day.value>high*1.5}
    else if(day.value>=low&&!missing)day.state='in';
    // Below range only counts once the day is over and every amount is known.
    else if(day.value<low&&!missing&&key!==today){day.state='below';day.far=day.value<low/2}
    return day;
  });
  const count=state=>days.filter(d=>d.state===state).length;
  const inside=count('in'),above=count('above'),below=count('below'),judged=inside+above+below;
  const unknown=days.filter(d=>d.key<today&&(d.state==='none'||d.state==='seen')).length;
  let level=null;
  if(range&&(judged||unknown)){
    const share=judged?inside/judged:0;
    level=unknown>judged?'watch':share>=.7?'good':share>=.4?'watch':'bad';
  }
  const plural=n=>n+(n===1?' day':' days');
  let reason;
  if(!range)reason=days.some(d=>d.taps)?'Recorded on '+plural(days.filter(d=>d.taps).length):'Nothing recorded';
  else if(!judged)reason=unknown?'Not enough recorded to tell':days.some(d=>d.taps)?'In progress today':'Nothing recorded yet';
  else reason=level==='good'||!(above+below)?'In range '+inside+' of '+plural(judged):[above&&'Above range on '+plural(above),below&&'below range on '+plural(below)].filter(Boolean).join(', ').replace(/^b/,'B');
  if(judged&&unknown)reason+=', '+plural(unknown)+' unclear';
  return {item,range,days,level,reason};
}
export function dayDetail(item,day){
  const name=day.date.toLocaleDateString('en-US',{weekday:'long'});
  if(day.state==='ahead')return name+': still to come';
  if(day.state==='none')return name+': no record';
  if(day.partial&&!day.value)return name+': recorded '+(day.taps===1?'once':day.taps+' times')+', amount not added';
  const place={in:', in range',above:day.far?', far above range':', a little above range',below:day.far?', far below range':', a little below range'}[day.state]||'';
  return name+': '+(day.partial?'at least ':'')+quantity(item,day.value)+place;
}
