// Shared page drawing for Kappy's PDFs. "lib" is pdf-lib, passed in so tests can load it their own way.
const W=612,H=792,M=48,RIGHT=W-M;
export const LEFT=M,EDGE=RIGHT;
export async function startPdf(lib,title){
 const pdf=await lib.PDFDocument.create(),font=await pdf.embedFont(lib.StandardFonts.Helvetica),bold=await pdf.embedFont(lib.StandardFonts.HelveticaBold);
 const ink=lib.rgb(.13,.15,.2),grey=lib.rgb(.38,.41,.47),rule=lib.rgb(.82,.84,.87),fill=lib.rgb(.95,.96,.97);
 pdf.setTitle(title);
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
 // Up to three large figures in a shaded box.
 const figures=items=>{y-=12;page.drawRectangle({x:M,y:y-52,width:RIGHT-M,height:52,color:fill});
  items.forEach(([t,v],i)=>{const x=M+16+i*172;put(t,x,y-19,{size:9.5,color:grey});put(v,x,y-39,{f:bold,size:16})});y-=52};
 const start=(name,team,week,state)=>{y-=16;put(name,M,y,{f:bold,size:20});y-=8;paragraph(team,{f:bold,size:12});paragraph(week);if(state)paragraph(state,{f:bold})};
 const small=text=>{y-=4;paragraph(text,{size:9,color:grey})},gap=()=>{y-=12};
 const finish=footer=>{const pages=pdf.getPages();pages.forEach((p,i)=>{page=p;put(footer,M,30,{size:8.5,color:grey});put('Page '+(i+1)+' of '+pages.length,RIGHT,30,{size:8.5,color:grey,right:true})});return pdf.save()};
 return {start,figures,paragraph,heading,table,small,gap,finish};
}
