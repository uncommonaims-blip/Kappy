// Local, deterministic coaching: no external service, no message storage.
export function communicationHints(message){
 const hints=[];const words=message.trim().split(/\s+/).filter(Boolean);
 if(words.length>180)hints.push('Consider condensing this message into essential observations and actions.');
 if(/\b(always|never|immature|lazy|untrustworthy|incompetent)\b/i.test(message))hints.push('Consider describing specific observable behavior rather than generalizations or character judgments.');
 if(/\b(only cares about|just wants|obviously wants|doesn.t care)\b/i.test(message))hints.push('Consider distinguishing observations from interpretations of motivation.');
 return hints;
}
export function mountCommunicationCoach(form,body){
 const panel=document.createElement('details');const title=document.createElement('summary');title.textContent='Private communication coaching';panel.append(title);
 const output=document.createElement('p');output.setAttribute('role','status');const button=document.createElement('button');button.type='button';button.textContent='Review my draft';button.onclick=()=>{const hints=communicationHints(body.value);output.textContent=hints.length?hints.join(' '):'No basic wording flags found. This is not a judgment of accuracy or appropriateness.';};panel.append(button,output);form.before(panel);
}
