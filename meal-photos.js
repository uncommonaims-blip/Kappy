// Photos of a meal, before and after eating. They live in a private store; only the care team can open them, through links that expire.
import {el} from './hours-view.js?v=0.9.41-beta';
import {openCard} from './care-details.js?v=0.9.41-beta';
const BUCKET='kappy-meal-photos',HOUR=36e5,places=[['before','Before eating'],['after','After eating']];
const columnOf=when=>'photo_'+when;
const clock=t=>new Date(t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});

// Opens the camera. Gives nothing back when the person changes their mind.
function takePicture(){
  return new Promise(done=>{
    const input=el('input');input.type='file';input.accept='image/*';
    // Without this, newer Android phones offer the gallery and no camera.
    input.setAttribute('capture','environment');input.hidden=true;document.body.append(input);
    const finish=file=>{input.remove();done(file)};
    input.onchange=()=>finish(input.files[0]||null);input.addEventListener('cancel',()=>finish(null));input.click();
  });
}
// Small enough for the free storage. Redrawing also drops what the phone hides in a picture, such as where it was taken.
export async function shrink(file,longest=1024){
  const picture=await createImageBitmap(file),scale=Math.min(1,longest/Math.max(picture.width,picture.height)),canvas=el('canvas');
  canvas.width=Math.round(picture.width*scale);canvas.height=Math.round(picture.height*scale);
  canvas.getContext('2d').drawImage(picture,0,0,canvas.width,canvas.height);picture.close();
  const blob=await new Promise(done=>canvas.toBlob(done,'image/jpeg',.7));if(!blob)throw Error('No picture');return blob;
}
const snap=async()=>{const file=await takePicture();return file&&shrink(file)};

export function mealPhotos({client,host,teamId,userId}){
  const read=async promise=>{const {data,error}=await promise;if(error)throw error;return data},links=new Map();
  async function link(path){
    const known=links.get(path);if(known&&known.until>Date.now())return known.url;
    const {signedUrl}=await read(client.storage.from(BUCKET).createSignedUrl(path,3600));
    links.set(path,{url:signedUrl,until:Date.now()+50*6e4});return signedUrl;
  }
  function picture(path,alt){
    const img=el('img');img.alt=alt;img.loading='lazy';img.onerror=()=>{links.delete(path);img.classList.add('kappy-photo-missing')};
    link(path).then(url=>{img.src=url},()=>img.onerror());return img;
  }
  // With no picture, takes the photo off.
  async function save(entry,when,blob){
    let path=null;
    if(blob){path=teamId+'/'+userId+'/'+crypto.randomUUID()+'.jpg';await read(client.storage.from(BUCKET).upload(path,blob,{contentType:'image/jpeg',upsert:false}))}
    try{await read(client.rpc('kappy_set_meal_photo',{p_id:entry.id,p_when:when,p_path:path}))}
    catch(err){if(path)await client.storage.from(BUCKET).remove([path]).catch(()=>{});throw err}
    entry[columnOf(when)]=path;
  }
  // A button that opens the camera and saves at once. fail(text) shows a problem.
  function quickButton(entry,when,text,after,fail){
    const button=el('button',text);button.type='button';
    button.onclick=async()=>{
      button.disabled=true;
      try{const blob=await snap();if(blob){button.textContent='Saving…';await save(entry,when,blob);await after()}}
      catch(err){fail(err?.code==='P0001'?err.message+'.':'Photo not saved. The meal is still recorded. Try again.')}
      finally{button.disabled=false;button.textContent=text}
    };
    return button;
  }
  // The photos of one entry, small. Tapping them shows both large.
  function strip(e){
    const have=places.filter(([when])=>e[columnOf(when)]);if(!have.length)return null;
    const figures=()=>have.map(([when,label])=>{const f=el('figure');f.append(picture(e[columnOf(when)],label),el('figcaption',label));return f});
    const button=el('button');button.type='button';button.className='kappy-photo-strip';button.setAttribute('aria-label','See the photos of '+e.activity_label+', '+clock(e.occurred_at));button.append(...figures());
    button.onclick=()=>{
      const large=el('div'),close=el('button','Close');large.className='kappy-photo-large';large.append(...figures());close.type='button';close.className='kappy-cancel';
      const {card}=openCard(host,'Meal, '+new Date(e.occurred_at).toLocaleDateString('en-US',{month:'short',day:'numeric'})+', '+clock(e.occurred_at),large,close);close.onclick=()=>card.close();
    };
    return button;
  }
  // The two places in the details card. Nothing is sent until save(entry), which can be tried again.
  function field(entry={}){
    const element=el('div'),problem=el('p'),row=el('div'),waiting=new Map();element.className='kappy-photo-field';row.className='kappy-photo-places';problem.setAttribute('role','status');
    for(const [when,label] of places){
      const place=el('div'),button=el('button'),drop=el('button','Remove photo');button.type=drop.type='button';button.className='kappy-photo-place';drop.className='kappy-photo-drop';
      const draw=()=>{
        const blob=waiting.get(when),path=waiting.has(when)?null:entry[columnOf(when)];
        const old=button.querySelector('img');if(old?.src.startsWith('blob:'))URL.revokeObjectURL(old.src);
        let shown=null;if(blob){shown=el('img');shown.alt='';shown.src=URL.createObjectURL(blob)}else if(path)shown=picture(path,'');
        button.replaceChildren(shown||el('span','📷'),el('strong',label));button.setAttribute('aria-label',(shown?'Retake photo: ':'Take photo: ')+label);drop.setAttribute('aria-label','Remove photo: '+label);drop.hidden=!shown;
      };
      button.onclick=async()=>{problem.textContent='';try{const blob=await snap();if(blob){waiting.set(when,blob);draw()}}catch{problem.textContent='That picture could not be opened. Try again.'}};
      drop.onclick=()=>{if(entry[columnOf(when)])waiting.set(when,null);else waiting.delete(when);draw();button.focus()};
      draw();place.append(button,drop);row.append(place);
    }
    element.append(row,problem);
    return {element,changed:()=>waiting.size>0,save:async saved=>{for(const [when,blob] of [...waiting]){await save(saved,when,blob);waiting.delete(when)}}};
  }
  // Meals with a photo from before and none from after, for three hours: the next thing to do, for whoever is there.
  function openMeals(after){
    const box=el('div');box.className='kappy-open-meals';
    async function load(){
      try{
        const since=new Date(Date.now()-3*HOUR).toISOString();
        const meals=(await read(client.from('kappy_activity_events').select('id,activity_label,occurred_at,photo_before,photo_after').eq('team_id',teamId).eq('activity_key','meal').gte('occurred_at',since).order('occurred_at',{ascending:false}).limit(10))).filter(m=>m.photo_before&&!m.photo_after);
        box.replaceChildren(...meals.map(meal=>{
          const line=el('div'),words=el('p','Meal at '+clock(meal.occurred_at).replace(' ','\u00a0')),problem=el('p');problem.setAttribute('role','status');line.className='kappy-open-meal';
          line.append(picture(meal.photo_before,''),words,quickButton(meal,'after','📷 After eating',after,text=>{problem.textContent=text}),problem);return line;
        }));
      }catch{/* The list below still shows the meal, so a failed reminder stays quiet. */}
    }
    return {box,load};
  }
  return {quickButton,strip,field,openMeals};
}
