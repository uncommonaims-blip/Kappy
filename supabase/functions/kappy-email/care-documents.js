// DRAFT: two weekly documents without billing. Neither is sent yet.
//   caregiverPdf  for every caregiver: who worked, how long, and what is coming. No pay, expenses or reasons.
//   guardianPdf   for the guardian: the care that was recorded, with personal details.
import {spanText,timeText,easternDay} from '../_shared/weekly-statement.js';
import {startPdf,LEFT as M,EDGE as R} from './pdf-page.js';
import {byPerson,weekText} from './weekly-pdf.js';
const ZONE='America/New_York',h=n=>n.toFixed(2),dayKey=t=>new Date(t).toLocaleDateString('en-CA',{timeZone:ZONE});
const shiftsOf=s=>s.lines.filter(l=>l.start.includes('T'));
const hoursTable=(page,statement)=>{page.heading('Hours by person');page.table([['Name',M,300],['Hours',R,80,true]],byPerson(statement).filter(p=>p.hours).map(p=>[p.name,h(p.hours)]),['Everyone',h(statement.lines.reduce((n,l)=>n+l.actual,0))])};

export async function caregiverPdf(lib,{team,statement,coming}){
 const page=await startPdf(lib,'Kappy week for caregivers, '+weekText(statement.start,statement.end)),open=coming.filter(s=>!s.worker);
 page.start('Your care team\'s week',team,weekText(statement.start,statement.end));
 if(open.length){page.heading('Shifts that still need someone');for(const s of open)page.paragraph('- '+spanText(s.start,s.end));page.small('Open Kappy if you can take one.')}
 page.heading('Coming up');
 if(coming.length)page.table([['When',M,300],['Who',360,200]],coming.map(s=>[spanText(s.start,s.end),s.worker||'Open']));else page.paragraph('No shifts are on the calendar yet.');
 if(statement.lines.length){
  hoursTable(page,statement);page.heading('Last week\'s shifts');
  page.table([['Name',M,130],['When',190,290],['Hours',R,60,true]],statement.lines.map(l=>[l.worker,[spanText(l.start,l.end),l.start.includes('T')?'':'Extra work'],h(l.actual)]));
  page.small('Hours can change until the Care Steward approves the week. If yours look wrong, open My Hours in Kappy.');
 }
 return page.finish('For the care team. Please do not share.');
}

// items: [{key,name,unit}] where a unit adds amounts up and no unit counts records. events: [{key,at,amount,details,by}]
export async function guardianPdf(lib,{team,statement,items,events}){
 const page=await startPdf(lib,'Kappy care summary, '+weekText(statement.start,statement.end));
 const days=Array.from({length:7},(_,i)=>new Date(Date.parse(statement.start)+i*86400000+43200000)),of=(key,day)=>events.filter(e=>e.key===key&&dayKey(e.at)===dayKey(day));
 const cell=(item,day)=>{const list=of(item.key,day);if(!list.length)return '-';if(!item.unit)return String(list.length);
  const known=list.filter(e=>e.amount!=null),sum=known.reduce((n,e)=>n+Number(e.amount),0);return known.length?Math.round(sum*100)/100+(known.length<list.length?'+':''):'?'};
 page.start('Weekly care summary',team,weekText(statement.start,statement.end));
 page.heading('Day by day');
 const x=i=>258+i*51;
 page.table([['Recorded',M,170],...days.map((d,i)=>[d.toLocaleDateString('en-US',{timeZone:ZONE,weekday:'short'}),x(i),48,true])],items.map(i=>[[i.name,i.unit?'In '+i.unit:'Times'],...days.map(d=>cell(i,d))]));
 page.small('A dash means nobody recorded it, which does not always mean it did not happen. A plus or question mark means an amount was not added.');
 for(const [key,title,none] of [['medication','Medication','No medication was recorded.'],['bms','Bowel movements (BM)','None were recorded.']]){
  page.heading(title);const list=events.filter(e=>e.key===key).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  if(!list.length){page.paragraph(none);continue}
  page.table([['When',M,140],['Details',200,250],['Recorded by',460,104]],list.map(e=>[timeText(e.at,ZONE),(e.details||'No details added').split('\n').join('; '),e.by]));
 }
 if(shiftsOf(statement).length){page.heading('Who was there');page.table([['Name',M,130],['When',190,290],['Hours',R,60,true]],shiftsOf(statement).map(l=>[l.worker,[spanText(l.start,l.end),l.description&&l.description!=='Scheduled shift'?l.description:''],h(l.actual)]))}
 return page.finish('Private health information. From records in Kappy, not medical advice.');
}
