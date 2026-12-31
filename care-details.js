// The details card for a Tap & Track button: opened by a long press, or by "Add details" after a tap.
import {el,pickerValue} from './hours-view.js?v=0.9.36-beta';

// Runs onTap for a tap and onHold for a long press, and never both.
export function tapOrHold(button,onTap,onHold,wait=500){
  let timer=null,held=false,x=0,y=0;
  const stop=()=>{clearTimeout(timer);timer=null};
  const hold=()=>{stop();if(held||button.disabled)return;held=true;navigator.vibrate?.(15);onHold()};
  button.addEventListener('pointerdown',e=>{held=false;if(e.button)return;x=e.clientX;y=e.clientY;stop();timer=setTimeout(hold,wait)});
  button.addEventListener('pointermove',e=>{if(timer&&Math.hypot(e.clientX-x,e.clientY-y)>10)stop()});
  for(const type of ['pointerup','pointercancel','pointerleave'])button.addEventListener(type,stop);
  button.addEventListener('keydown',()=>{held=false});
  // Android sends this for a long press, and a keyboard's menu key sends it too.
  button.addEventListener('contextmenu',e=>{e.preventDefault();hold()});
  button.addEventListener('click',e=>{if(held&&e.detail){held=false;return}held=false;onTap()});
}

// An empty card with a title. Tapping outside it closes it.
export function openCard(host,title,...content){
  const card=el('dialog'),form=el('form'),heading=el('h3',title);card.className='kappy-details';heading.id='kappy-details-title';heading.tabIndex=-1;
  card.setAttribute('aria-labelledby',heading.id);form.append(heading,...content);card.append(form);
  card.addEventListener('close',()=>card.remove());card.addEventListener('click',e=>{if(e.target===card)card.close()});
  host.append(card);card.showModal();heading.focus();
  return {card,form};
}
// Cancel and a main button, with a line above them for problems. work() closes the card when it succeeds.
export function cardActions({card,form},label,work){
  const status=el('p'),row=el('div'),cancel=el('button','Cancel'),ok=el('button',label);status.setAttribute('role','status');row.className='kappy-details-actions';
  cancel.type='button';cancel.className='kappy-cancel';cancel.onclick=()=>card.close();ok.type='submit';row.append(cancel,ok);form.append(status,row);
  form.onsubmit=async e=>{
    e.preventDefault();ok.disabled=true;status.textContent='Saving…';
    try{const problem=await work();if(problem){status.textContent=problem;ok.disabled=false}else card.close()}
    // P0001 is the database's own plain-language refusal.
    catch(err){status.textContent=err?.code==='P0001'?err.message+'.':'Not saved. Check your connection and try again.';ok.disabled=false}
  };
  return ok;
}

// save receives {amount,details,occurred_at}; occurred_at is left out when the tap is already saved.
// With a record, the card starts from what it says and changes it; remove adds a button for taking it away.
export function openDetails(host,{title,item,saved=false,recent=[],record:old=null,save,remove}){
  const opened=openCard(host,title),{card,form}=opened;
  let amount=old?.amount==null?null:Number(old.amount),word='',written=old?.details||'';
  if(item?.words){const [first,...rest]=written.split(' · ');if(item.words.includes(first)){word=first;written=rest.join(' · ')}}
  const field=(label,input)=>{const l=el('label',label);l.append(input);return l};
  const chips=(items,pick,pressed)=>{
    const row=el('div');row.className='kappy-chips';row.setAttribute('role','group');
    const draw=()=>{for(const [i,b] of [...row.children].entries())b.setAttribute('aria-pressed',String(pressed(items[i])))};
    for(const it of items){const b=el('button',it[0]);b.type='button';b.onclick=()=>{pick(it);draw()};row.append(b)}
    draw();return {row,draw};
  };
  const note=el(item?.list?'textarea':'input');note.maxLength=item?.list?480:300;note.value=written;
  if(item?.ask){const ask=el('p',item.ask);ask.className='kappy-ask-line';form.append(ask)}
  if(item?.choices){
    const other=el('input');other.type='number';other.inputMode='decimal';other.min='0.25';other.step='any';other.max=item.unit==='cups'?'40':'1440';
    if(amount!==null&&!item.choices.some(c=>c[1]===amount))other.value=amount;
    const {row,draw}=chips(item.choices,it=>{amount=amount===it[1]?null:it[1];other.value=''},it=>amount===it[1]);
    other.oninput=()=>{amount=other.value===''?null:Number(other.value);draw()};
    form.append(row,field('Another amount, in '+item.unit,other));
  }
  if(item?.words)form.append(chips(item.words.map(w=>[w]),it=>{word=word===it[0]?'':it[0]},it=>word===it[0]).row);
  if(item?.list){
    const lines=()=>note.value.split('\n').map(x=>x.trim()).filter(Boolean);
    note.rows=3;note.placeholder='Name and dose, one per line';
    if(recent.length){
      const {row,draw}=chips(recent.map(r=>[r]),it=>{const now=lines();note.value=(now.includes(it[0])?now.filter(x=>x!==it[0]):[...now,it[0]]).join('\n')},it=>lines().includes(it[0]));
      note.oninput=draw;form.append(row);
    }
    form.append(field('Medication and dose',note));
  }else form.append(field('Note (optional)',note));
  let when=null;
  if(!saved){when=el('input');when.type='datetime-local';when.required=true;when.value=pickerValue(old?.occurred_at||Date.now());when.max=pickerValue(Date.now());form.append(field('When',when))}
  const shown=when?.value;
  cardActions(opened,'Save',async()=>{
    const text=item?.list?note.value.split('\n').map(x=>x.trim()).filter(Boolean).join('\n'):[word,note.value.trim()].filter(Boolean).join(' · ');
    if(saved&&amount===null&&!text)return 'Choose or type something first, or tap Cancel.';
    const record={amount,details:text||null};
    // An untouched time keeps its seconds, so saving other changes never moves the record.
    if(when)record.occurred_at=when.value!==shown?new Date(when.value).toISOString():old?old.occurred_at:new Date().toISOString();
    await save(record);
  });
  if(remove)form.append(removeButton(card,remove));
  return card;
}
export function removeButton(card,remove){const b=el('button','Remove this entry');b.type='button';b.className='kappy-remove';b.onclick=()=>{card.close();remove()};return b}
