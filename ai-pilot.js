export function mountAiPilot(client, host) {
 const panel=document.createElement('details');
 const summary=document.createElement('summary');summary.textContent='Kappy Intelligence — private pilot';
 const note=document.createElement('p');note.textContent='Synthetic example only. No client information is sent. Each attempt uses one pilot request.';
 const button=document.createElement('button');button.type='button';button.textContent='Run synthetic coaching test';
 const output=document.createElement('p');output.setAttribute('role','status');output.style.whiteSpace='pre-wrap';
 button.onclick=async()=>{button.disabled=true;output.textContent='Testing…';try{
 const {data,error}=await client.functions.invoke('kappy-intelligence',{body:{action:'synthetic_coach_test'}});
 if(error){let detail;try{detail=await error.context?.json()}catch{}throw new Error(detail?.error||error.message);}
 if(!data?.synthetic||!data?.coaching)throw new Error('Unexpected pilot response');
 output.textContent=data.coaching;
 }catch(e){output.textContent='Test unsuccessful: '+e.message;}finally{button.disabled=false;}};
 panel.append(summary,note,button,output);host.append(panel);
}