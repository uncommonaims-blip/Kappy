// Draws the weekly billing summary, for the Care Steward and the financial manager.
import {money,dayText,spanText,easternDay} from '../_shared/weekly-statement.js';
import {startPdf,LEFT as M,EDGE as RIGHT} from './pdf-page.js';
export const weekText=(start,end)=>easternDay(start)+' to '+easternDay(Date.parse(end)-1)+', '+new Date(Date.parse(end)-43200000).getUTCFullYear();
// Adds up each person's hours, pay and expenses, in the order they first appear.
export function byPerson(statement){
 const people=new Map(),of=n=>people.get(n)??people.set(n,{name:n,hours:0,pay:0,expenses:0}).get(n);
 for(const l of statement.lines){const p=of(l.worker);p.hours+=l.actual;p.pay+=l.amount}
 for(const e of statement.expenses)of(e.worker).expenses+=e.amount;
 return [...people.values()];
}
export async function weeklyPdf(lib,{team,statement,approved,unreviewed,warnings,checks}){
 const page=await startPdf(lib,'Kappy weekly billing, '+weekText(statement.start,statement.end)),{paragraph,heading,table,small,gap}=page;
 const {lines,expenses}=statement,sum=(list,k)=>list.reduce((n,x)=>n+x[k],0),pay=sum(lines,'amount'),spent=sum(expenses,'amount');

 page.start('Kappy weekly billing',team,weekText(statement.start,statement.end),approved?'Approved '+easternDay(approved):unreviewed?'Not reviewed. Sent automatically because the Care Steward did not approve it in time.':'Not approved yet. These totals can still change.');
 page.figures([['Pay',money(pay)],['Expenses',money(spent)],['Total',money(pay+spent)]]);
 if(!lines.length&&!expenses.length){gap();paragraph('No shifts, extra work or expenses were recorded for this week.')}
 if(!approved&&warnings.length){heading(unreviewed?'Still unsettled':'To settle before approving');for(const w of warnings)paragraph('- '+w)}

 const people=byPerson(statement),h=n=>n.toFixed(2);
 if(people.length){heading('Each person');table([['Name',M,180],['Hours',300,60,true],['Pay',390,80,true],['Expenses',476,80,true],['Total',RIGHT,80,true]],
  people.map(p=>[p.name,h(p.hours),money(p.pay),money(p.expenses),money(p.pay+p.expenses)]),['Everyone',h(sum(lines,'actual')),money(pay),money(spent),money(pay+spent)])}
 if(lines.length){heading('Shifts and extra work');table([['Name',M,110],['When',166,215],['Hours',430,45,true],['Rate',494,55,true],['Pay',RIGHT,65,true]],lines.map(l=>{
  const exact=l.start.includes('T'),notes=[];if(l.description&&l.description!=='Scheduled shift')notes.push(l.description.trim().replace(/^./,c=>c.toUpperCase()));
  if(l.scheduled&&l.scheduled!==l.actual)notes.push('Scheduled for '+h(l.scheduled)+' hours');
  if(exact&&(Date.parse(l.start)<Date.parse(statement.start)||Date.parse(l.end)>Date.parse(statement.end)))notes.push('Only the hours in this week are counted');
  return [l.worker,[spanText(l.start,l.end),notes.join('. ')],h(l.actual),l.rate==null?'Not set':money(l.rate),money(l.amount)]}))}
 if(expenses.length){heading('Expenses');table([['Name',M,110],['Date',166,90],['What for',262,220],['Amount',RIGHT,75,true]],expenses.map(e=>[e.worker,dayText(e.date),e.description,money(e.amount)]))}
 // Checks are filed under the week they were recorded in, so they are listed but never subtracted.
 if(checks.length){heading('Checks recorded this week');table([['Name',M,110],['Check',166,90],['Written',262,90],['Receipt',358,120],['Amount',RIGHT,75,true]],checks.map(c=>[c.worker,'#'+c.number,dayText(c.written),c.received?'Confirmed '+easternDay(c.received):'Not confirmed yet',money(c.amount)]));small('A check can be for an earlier week, so these are not taken off the total.')}
 return page.finish('From records in Kappy. Not proof that a check has cleared.');
}
