// Care entries belong to whoever is on shift. Someone who isn't gets asked once, and can always record anyway: a care record is never refused.
// The calendar decides who is on shift, and the database marks the entry, so this only asks the question.
import {el} from './hours-view.js?v=0.9.42-beta';
import {openCard,cardActions} from './care-details.js?v=0.9.42-beta';
const HOUR=36e5,answered=new Map();
export function careShift({client,host,teamId,userId}){
  const key=userId+':'+teamId;
  // True when it is fine to save. at is when the care happened, if that is known.
  return async function mayRecord(at=null){
    if(Date.now()<(answered.get(key)||0))return true;
    let on=true;
    // When the question can't be asked, saving goes ahead and the database still marks it.
    try{const {data,error}=await client.rpc('kappy_on_shift',{p_team:teamId,p_at:at});if(!error)on=data!==false}catch{}
    if(on)return true;
    return new Promise(done=>{
      let yes=false;
      const opened=openCard(host,'You’re not on shift right now',el('p','This is not saved yet. You can still record it, and it will be marked “Off shift”. Kappy won’t ask you again for an hour.'));
      opened.card.classList.add('kappy-off-shift-card');opened.card.addEventListener('close',()=>done(yes));
      cardActions(opened,'Record anyway',()=>{yes=true;answered.set(key,Date.now()+HOUR)});
    });
  };
}
