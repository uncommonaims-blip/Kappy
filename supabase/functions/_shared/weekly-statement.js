// The weekly statement's dates, sums and wording. My Hours and the Monday billing email both use this file,
// so they always agree. Nothing here may need a browser.
export const money=n=>'$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
// A date such as 2026-12-28 is a whole day, so it is never shifted to another time zone.
export const dayText=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
export const timeText=(t,timeZone)=>new Date(t).toLocaleString('en-US',{timeZone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
// The day is written once when a shift starts and ends on the same one.
export const rangeText=(start,end,timeZone)=>{
 const a=timeText(start,timeZone),b=timeText(end,timeZone),day=a.slice(0,a.lastIndexOf(','));
 return a+' to '+(b.startsWith(day+',')?b.slice(day.length+2):b);
};
// Statement lines hold either a whole day or an exact time.
export const spanText=(start,end)=>/^\d{4}-\d\d-\d\d$/.test(start)?dayText(start):rangeText(start,end,'America/New_York');
export function billingPeriod(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',hourCycle:'h23'}).formatToParts(now);const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));const d=new Date(Date.UTC(+p.year,+p.month-1,+p.day));d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7)-1);return d.toISOString().slice(0,10);
}
// Billing weeks run Monday through Sunday, Eastern time. A week is named by its Sunday and ends at the midnight after it.
export function easternMidnight(day){const d=new Date(day+'T05:00:00Z');const h=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hourCycle:'h23'}).format(d));d.setUTCHours(5-h);return d.toISOString()}
export function billingWeek(sunday){const shift=n=>{const d=new Date(sunday+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return easternMidnight(d.toISOString().slice(0,10))};return {start:shift(-6),end:shift(1)}}
export const easternDay=t=>new Date(t).toLocaleDateString('en-US',{timeZone:'America/New_York',weekday:'short',month:'short',day:'numeric'});

const hoursWithin=(a,b,start,end)=>Math.max(0,Math.min(Date.parse(b),Date.parse(end))-Math.max(Date.parse(a),Date.parse(start)))/3600000;
const cents=n=>Math.round(n*100)/100;
// Returns the statement and whatever still has to be settled before it can be approved.
export function weeklyStatement({start,end,shifts,reported,rates,expenses,extraWork,name}){
 const amendments=reported.filter(a=>a.status==='approved'),amended=s=>amendments.find(a=>a.shift_id===s.id),lines=[],warnings=[];
 if(shifts.some(s=>reported.some(a=>a.shift_id===s.id&&a.status==='pending')))warnings.push('Hour changes are waiting for approval above.');
 for(let i=0;i<shifts.length;i++)for(let j=i+1;j<shifts.length;j++){
  const a=shifts[i],b=shifts[j],aa=amended(a),bb=amended(b);
  if(Math.max(Date.parse(aa?.actual_start||a.starts_at),Date.parse(bb?.actual_start||b.starts_at),Date.parse(start))<Math.min(Date.parse(aa?.actual_end||a.ends_at),Date.parse(bb?.actual_end||b.ends_at),Date.parse(end)))warnings.push('Overlapping care shifts require review: '+name(a.assigned_to||'unknown')+' / '+name(b.assigned_to||'unknown'));
 }
 for(const s of shifts){
  if(!s.assigned_to){warnings.push('Unassigned approved shift');continue}
  const a=amended(s),r=rates.find(r=>r.user_id===s.assigned_to);if(!r)warnings.push('Missing rate: '+name(s.assigned_to));
  const actual=hoursWithin(a?.actual_start||s.starts_at,a?.actual_end||s.ends_at,start,end);
  lines.push({worker:name(s.assigned_to),scheduled:hoursWithin(s.starts_at,s.ends_at,start,end),actual,rate:r?Number(r.rate):null,amount:r?cents(actual*Number(r.rate)):0,description:a?.reason||'Scheduled shift',start:s.starts_at,end:s.ends_at});
 }
 if(extraWork.some(x=>x.status==='pending'))warnings.push('Extra work is waiting for approval above.');
 for(const x of extraWork.filter(x=>x.status==='approved'))lines.push({worker:name(x.worker_id),scheduled:0,actual:Number(x.hours),rate:Number(x.hourly_rate),amount:cents(Number(x.hours)*Number(x.hourly_rate)),description:x.category+' '+(x.notes||''),start:x.work_date,end:x.work_date});
 return {statement:{start,end,lines,expenses:expenses.map(e=>({worker:name(e.worker_id),date:e.spent_on,description:e.description,amount:Number(e.amount)}))},warnings:[...new Set(warnings)]};
}
