// Draws the weekly billing summary. "lib" is pdf-lib, passed in so tests can load it their own way.
import {money,dayText,spanText,easternDay} from '../_shared/weekly-statement.js';
const W=612,H=792,M=48,RIGHT=W-M;
export const weekText=(start,end)=>easternDay(start)+' to '+easternDay(Date.parse(end)-1)+', '+new Date(Date.parse(end)-43200000).getUTCFullYear();
// Adds up each person's hours, pay and expenses, in the order they first appear.
export function byPerson(statement){
 const people=new Map(),of=n=>people.get(n)??people.set(n,{name:n,hours:0,pay:0,expenses:0}).get(n);
 for(const l of statement.lines){const p=of(l.worker);p.hours+=l.actual;p.pay+=l.amount}
 for(const e of statement.expenses)of(e.worker).expenses+=e.amount;
 return [...people.values()];
}
export async function weeklyPdf(lib,{team,statement,approved,unreviewed,warnings,checks}){
 const pdf=await lib.PDFDocument.create(),font=await pdf.embedFont(lib.StandardFonts.Helvetica),bold=await pdf.embedFont(lib.StandardFonts.HelveticaBold);
 const ink=lib.rgb(.13,.15,.2),grey=lib.rgb(.38,.41,.47),rule=lib.rgb(.82,.84,.87),fill=lib.rgb(.95,.96,.97);
 pdf.setTitle('Kappy weekly billing, '+weekText(statement.start,statement.end));
 // The PDF's built-in letters cover Western European names. Others lose their accent, or show as "?".
 const known=new Set(font.getCharacterSet()),safe=t=>[...String(t??'').replace(/\s+/g,' ').trim()].map(c=>known.has(c.codePointAt(0))?c:[...c.normalize('NFD')].filter(x=>known.has(x.codePointAt(0))).join('')||'?').join('');
 let page,y;const next=()=>{page=pdf.addPage([W,H]);y=H-M};next();
 const room=h=>{if(y-h<M+24){next();return true}return false};
 const wrap=(text,f,size,width)=>{
  const out=[];let line='';
  for(let word of safe(text).split(' ')){
   while(f.widthOfTextAtSize(word,size)>width){let n=word.length;while(n>1&&f.widthOfTextAtSize(word.slice(0,n),size)>width)n--;if(line){out.push(line);line=''}out.push(word.slice(0,n));word=word.slice(n)}
   const longer=line?line+' '+word:word;if(f.widthOfTextAtSize(longer,size)>width){out.push(line);line=word}else line=longer;
  }
  if(line||!out.length)out.push(line);return out;
 };
 const put=(text,x,at,{f=font,size=10,color=ink,right}={})=>{const t=safe(text);page.drawText(t,{x:right?x-f.widthOfTextAtSize(t,size):x,y:at,size,font:f,color})};
 const paragraph=(text,o={})=>{const size=o.size??10;for(const l of wrap(text,o.f??font,size,RIGHT-M)){room(size+5);y-=size+3;put(l,M,y,o);y-=2}};
 const heading=text=>{room(70);y-=26;put(text,M,y,{f:bold,size:13});y-=8};
 // cols: [title, x, width, right-aligned]. A cell may be [text, smaller note under it].
 const table=(cols,rows,total)=>{
  const head=()=>{y-=14;for(const [t,x,,right] of cols)put(t,x,y,{f:bold,size:9,color:grey,right});y-=6;page.drawLine({start:{x:M,y},end:{x:RIGHT,y},thickness:.7,color:rule})};
  head();
  for(const [i,row] of [...rows,...(total?[total]:[])].entries()){
   const f=total&&i===rows.length?bold:font;
   const cells=row.map((c,n)=>{const [main,note]=Array.isArray(c)?c:[c],width=cols[n][2];return [...wrap(main,f,10,width).map(t=>[t,10,ink,f]),...(note?wrap(note,font,8.5,width).map(t=>[t,8.5,grey,font]):[])]});
   const h=Math.max(...cells.map(c=>c.length))*13+7;if(room(h))head();
   cells.forEach((c,n)=>c.forEach(([t,size,color,f],k)=>put(t,cols[n][1],y-13*(k+1),{f,size,color,right:cols[n][3]})));
   y-=h;page.drawLine({start:{x:M,y},end:{x:RIGHT,y},thickness:.4,color:rule});
  }
 };
 const {lines,expenses}=statement,sum=(list,k)=>list.reduce((n,x)=>n+x[k],0),pay=sum(lines,'amount'),spent=sum(expenses,'amount');

 y-=16;put('Kappy weekly billing',M,y,{f:bold,size:20});y-=8;
 paragraph(team,{f:bold,size:12});paragraph(weekText(statement.start,statement.end));
 paragraph(approved?'Approved '+easternDay(approved):unreviewed?'Not reviewed. Sent automatically because the Care Steward did not approve it in time.':'Not approved yet. These totals can still change.',{f:bold});
 y-=12;page.drawRectangle({x:M,y:y-52,width:RIGHT-M,height:52,color:fill});
 [['Pay',pay],['Expenses',spent],['Total',pay+spent]].forEach(([t,n],i)=>{const x=M+16+i*172;put(t,x,y-19,{size:9.5,color:grey});put(money(n),x,y-39,{f:bold,size:16})});y-=52;
 if(!lines.length&&!expenses.length){y-=12;paragraph('No shifts, extra work or expenses were recorded for this week.')}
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
 if(checks.length){heading('Checks recorded this week');table([['Name',M,110],['Check',166,90],['Written',262,90],['Receipt',358,120],['Amount',RIGHT,75,true]],checks.map(c=>[c.worker,'#'+c.number,dayText(c.written),c.received?'Confirmed '+easternDay(c.received):'Not confirmed yet',money(c.amount)]));y-=4;paragraph('A check can be for an earlier week, so these are not taken off the total.',{size:9,color:grey})}
 const pages=pdf.getPages();pages.forEach((p,i)=>{page=p;put('From records in Kappy. Not proof that a check has cleared.',M,30,{size:8.5,color:grey});put('Page '+(i+1)+' of '+pages.length,RIGHT,30,{size:8.5,color:grey,right:true})});
 return pdf.save();
}
