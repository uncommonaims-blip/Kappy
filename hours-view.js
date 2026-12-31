// Display helpers shared by the My Hours screens.
export {money,dayText,timeText,rangeText,spanText} from './supabase/functions/_shared/weekly-statement.js?v=0.9.42-beta';
export const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
export const hoursText=n=>{const v=Math.round(Number(n)*100)/100;return v+(v===1?' hour':' hours')};
export const plural=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
// A time as a date and time picker shows it, in the phone's own time zone.
export const pickerValue=t=>{const d=new Date(t);return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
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
