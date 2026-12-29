// Display helpers shared by the My Hours screens.
export const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
export const money=n=>'$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export const hoursText=n=>{const v=Math.round(Number(n)*100)/100;return v+(v===1?' hour':' hours')};
export const plural=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
// A date such as 2026-12-28 is a whole day, so it is never shifted to another time zone.
export const dayText=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
export const timeText=(t,timeZone)=>new Date(t).toLocaleString('en-US',{timeZone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
// A time as a date and time picker shows it, in the phone's own time zone.
export const pickerValue=t=>{const d=new Date(t);return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
// The day is written once when a shift starts and ends on the same one.
export const rangeText=(start,end,timeZone)=>{
 const a=timeText(start,timeZone),b=timeText(end,timeZone),day=a.slice(0,a.lastIndexOf(','));
 return a+' to '+(b.startsWith(day+',')?b.slice(day.length+2):b);
};
// Statement lines hold either a whole day or an exact time.
export const spanText=(start,end)=>/^\d{4}-\d\d-\d\d$/.test(start)?dayText(start):rangeText(start,end,'America/New_York');
// A full-width button that opens the controls inside it.
export function opener(title,...content){
 const box=el('details'),body=el('div');box.className='kappy-opener';body.className='kappy-opener-body';body.append(...content);box.append(el('summary',title),body);return box;
}
// One label and one amount per line. The last line is the total.
export function totals(rows){
 const list=el('dl');list.className='kappy-totals';
 for(const [label,value] of rows){const row=el('div');row.append(el('dt',label),el('dd',value));list.append(row)}
 return list;
}
