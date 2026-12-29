// The details card for a Tap & Track button: opened by a long press, or by "Add details" after a tap.
import {el,pickerValue} from './hours-view.js?v=0.9.34-beta';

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

// record: {title,item,saved,recent}. save receives {amount,details,occurred_at}; occurred_at is left out when the tap is already saved.
export function openDetails(host,{title,item,saved=false,recent=[],save}){
  const card=el('dialog');card.className='kappy-details';
  const form=el('form'),heading=el('h3',title);heading.id='kappy-details-title';card.setAttribute('aria-labelledby',heading.id);
  let amount=null,word='';
  const field=(label,input)=>{const l=el('label',label);l.append(input);return l};
  form.append(heading);
  const chips=(items,pick,pressed)=>{
    const row=el('div');row.className='kappy-chips';row.setAttribute('role','group');
    const draw=()=>{for(const [i,b] of [...row.children].entries())b.setAttribute('aria-pressed',String(pressed(items[i])))};
    for(const it of items){const b=el('button',it[0]);b.type='button';b.onclick=()=>{pick(it);draw()};row.append(b)}
    draw();return {row,draw};
  };
  const note=el(item?.list?'textarea':'input');note.maxLength=item?.list?480:300;
  if(item?.ask){const ask=el('p',item.ask);ask.className='kappy-ask-line';form.append(ask)}
  if(item?.choices){
    const other=el('input');other.type='number';other.inputMode='decimal';other.min='0.25';other.step='any';other.max=item.unit==='cups'?'40':'1440';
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
  if(!saved){when=el('input');when.type='datetime-local';when.required=true;when.value=pickerValue(Date.now());when.max=when.value;form.append(field('When',when))}
  const opened=when?.value,status=el('p');status.setAttribute('role','status');
  const ok=el('button','Save'),cancel=el('button','Cancel');ok.type='submit';cancel.type='button';cancel.className='kappy-cancel';cancel.onclick=()=>card.close();
  const row=el('div');row.className='kappy-details-actions';row.append(cancel,ok);form.append(status,row);
  form.onsubmit=async e=>{
    e.preventDefault();
    const text=item?.list?note.value.split('\n').map(x=>x.trim()).filter(Boolean).join('\n'):[word,note.value.trim()].filter(Boolean).join(' · ');
    if(saved&&amount===null&&!text){status.textContent='Choose or type something first, or tap Cancel.';return}
    const record={amount,details:text||null};
    if(when)record.occurred_at=(when.value===opened?new Date():new Date(when.value)).toISOString();
    ok.disabled=true;status.textContent='Saving…';
    try{await save(record);card.close()}catch{status.textContent='Not saved. Check your connection and try again.';ok.disabled=false}
  };
  card.append(form);card.addEventListener('close',()=>card.remove());
  card.addEventListener('click',e=>{if(e.target===card)card.close()});
  host.append(card);card.showModal();heading.tabIndex=-1;heading.focus();
  return card;
}
