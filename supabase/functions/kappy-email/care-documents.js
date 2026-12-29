// The two weekly documents besides the billing.
//   caregiverPdf  for every caregiver: what is coming, each person's hours and total pay, and the detailed care notes.
//   guardianPdf   for the guardian: a basic status update on one page.
import {money,spanText,timeText} from '../_shared/weekly-statement.js';
import {startPdf,LEFT as M,EDGE as R} from './pdf-page.js';
import {byPerson,weekText,weeklyPdf} from './weekly-pdf.js';
const ZONE='America/New_York',h=n=>n.toFixed(2),tidy=n=>String(Math.round(n*100)/100),dayKey=t=>new Date(t).toLocaleDateString('en-CA',{timeZone:ZONE});
const count=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
const daysOf=start=>Array.from({length:7},(_,i)=>new Date(Date.parse(start)+i*86400000+43200000));
const inOrder=list=>[...list].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)),oneLine=t=>t.split('\n').join('; ');

// items: [{key,name,unit}] where a unit adds amounts up and no unit counts records. events: [{key,at,amount,details,by}]
export async function caregiverPdf(lib,{team,statement,approved,coming,items,events}){
 const page=await startPdf(lib,'Kappy week for caregivers, '+weekText(statement.start,statement.end)),open=coming.filter(s=>!s.worker),days=daysOf(statement.start);
 page.start('Your care team\'s week',team,weekText(statement.start,statement.end));
 if(open.length){page.heading('Shifts that still need someone');for(const s of open)page.paragraph('- '+spanText(s.start,s.end));page.small('Open Kappy if you can take one.')}
 page.heading('Coming up');
 if(coming.length)page.table([['When',M,300],['Who',360,200]],coming.map(s=>[spanText(s.start,s.end),s.worker||'Open']));else page.paragraph('No shifts are on the calendar yet.');
 // Totals only: hourly rates, expenses and the reasons for changed hours stay out.
 const people=byPerson(statement).filter(p=>p.hours);
 if(people.length){
  page.heading('Hours and pay');
  page.table([['Name',M,250],['Hours',420,80,true],['Pay',R,100,true]],people.map(p=>[p.name,h(p.hours),money(p.pay)]),['Everyone',h(people.reduce((n,p)=>n+p.hours,0)),money(people.reduce((n,p)=>n+p.pay,0))]);
  page.small(approved?'Approved by the Care Steward.':'Not approved yet, so these can still change. If yours look wrong, open My Hours in Kappy.');
 }
 const cell=(item,day)=>{const list=events.filter(e=>e.key===item.key&&dayKey(e.at)===dayKey(day));if(!list.length)return '-';if(!item.unit)return String(list.length);
  const known=list.filter(e=>e.amount!=null);return known.length?tidy(known.reduce((n,e)=>n+Number(e.amount),0))+(known.length<list.length?'+':''):'?'};
 page.heading('Care, day by day');
 page.table([['Recorded',M,170],...days.map((d,i)=>[d.toLocaleDateString('en-US',{timeZone:ZONE,weekday:'short'}),258+i*51,48,true])],items.map(i=>[i.name+(i.unit?' ('+i.unit+')':''),...days.map(d=>cell(i,d))]));
 page.small('A dash means nobody recorded it, which does not always mean it did not happen. A plus or question mark means an amount was not added.');
 const log=(title,list,what)=>{page.heading(title);page.table([['When',M,140],['Details',200,250],['Recorded by',460,104]],inOrder(list).map(e=>[timeText(e.at,ZONE),what(e),e.by]))};
 for(const [key,title] of [['medication','Medication'],['bm','BM']]){const list=events.filter(e=>e.key===key);if(list.length)log(title,list,e=>oneLine(e.details||'No details added'))}
 const notes=events.filter(e=>e.details&&!['medication','bm'].includes(e.key));
 if(notes.length)log('Other notes',notes,e=>(items.find(i=>i.key===e.key)?.name||'Note')+': '+oneLine(e.details));
 return page.finish('Private. For the care team only.');
}

// Says what was recorded in plain words. It never judges anyone's health, because Kappy cannot know that.
export function statusLines({statement,items,events}){
 const days=daysOf(statement.start),on=key=>days.filter(d=>events.some(e=>e.key===key&&dayKey(e.at)===dayKey(d))).length;
 return items.map(item=>{
  const n=on(item.key),list=events.filter(e=>e.key===item.key),known=list.filter(e=>e.amount!=null);
  if(!n)return [item.name,'Nothing recorded'];
  const often=n===7?'Recorded every day':'Recorded on '+n+' of 7 days';
  if(item.unit)return [item.name,often+(known.length===list.length?', about '+(item.unit==='minutes'?Math.round(known.reduce((s,e)=>s+Number(e.amount),0)/n):tidy(Math.round(known.reduce((s,e)=>s+Number(e.amount),0)/n*2)/2))+' '+item.unit+' on those days':'')];
  return [item.name,often+(item.key==='meal'?', about '+Math.round(list.length/n)+' a day':'')];
 });
}
export async function guardianPdf(lib,{team,statement,coming,items,events}){
 const page=await startPdf(lib,'Kappy status update, '+weekText(statement.start,statement.end)),shifts=statement.lines.filter(l=>l.start.includes('T')),open=coming.filter(s=>!s.worker);
 page.start('Weekly status update',team,weekText(statement.start,statement.end));
 page.heading('Care last week');page.table([['Item',M,140],['Summary',210,350]],statusLines({statement,items,events}));
 page.heading('Caregivers');
 page.paragraph(shifts.length?count(shifts.length,'shift was','shifts were')+' worked by '+[...new Set(shifts.map(l=>l.worker))].join(', ').replace(/, ([^,]*)$/,' and $1')+'.':'No shifts were recorded.');
 page.paragraph(!coming.length?'No shifts are on the calendar for this week yet.':open.length?count(open.length,'shift this week still needs','shifts this week still need')+' a caregiver: '+open.map(s=>spanText(s.start,s.end)).join('; ')+'.':'Every shift on this week\'s calendar has a caregiver.');
 page.small('"Recorded" means a caregiver logged it in Kappy. A missed day may only mean nobody logged it. Ask the Care Steward if you would like more detail.');
 return page.finish('Private. From records in Kappy, not medical advice.');
}

// Matches care-items.js in the app. Custom buttons are added after these, by their name.
const ITEMS=[['water','Water','cups'],['meal','Meals'],['walk','Walks','minutes'],['nap','Naps','minutes'],['outside','Time outside'],['medication','Medication'],['bm','BM']].map(([key,name,unit])=>({key,name,unit}));
export function careRecords(events,name){
 const known=new Set(ITEMS.map(i=>i.key)),keyOf=e=>known.has(e.key)?e.key:'custom:'+e.label;
 const extra=[...new Map(events.filter(e=>!known.has(e.key)).map(e=>[keyOf(e),{key:keyOf(e),name:e.label}])).values()];
 return {items:[...ITEMS,...extra],events:events.map(e=>({...e,key:keyOf(e),by:name(e.author_id)}))};
}
export const documentPdf=(lib,d)=>(d.kind==='caregivers'?caregiverPdf:d.kind==='guardian'?guardianPdf:weeklyPdf)(lib,d);
