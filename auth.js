import { mountLiveWorkspace } from "./live-workspace.js?v=0.9.19-beta";
// Google OAuth and private-beta live workspace.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

const preferenceKey="kappy-stay-signed-in", authKey="kappy-auth-session";
const remember=document.getElementById("stay-signed-in");
remember.checked=localStorage.getItem(preferenceKey)!=="false";
const storage={
 getItem(key){return sessionStorage.getItem(key)??localStorage.getItem(key)},
 setItem(key,value){const persistent=localStorage.getItem(preferenceKey)!=="false";const target=persistent?localStorage:sessionStorage;const other=persistent?sessionStorage:localStorage;target.setItem(key,value);other.removeItem(key)},
 removeItem(key){localStorage.removeItem(key);sessionStorage.removeItem(key)}
};
const supabase=createClient("https://qswyqcbunrdsiyyltdct.supabase.co","sb_publishable_z_9muNs_w-Odghw6ziVTfw_6fpO3n-e",{auth:{storage,storageKey:authKey,persistSession:true,detectSessionInUrl:true}});
const splash=document.getElementById("splash"),app=document.getElementById("kappy-app");
const splashStatus=document.getElementById("splash-status"),splashGoogle=document.getElementById("splash-google"),splashEnter=document.getElementById("splash-enter");
const status=document.getElementById("auth-status"),login=document.getElementById("google-login"),logout=document.getElementById("google-logout");
let entered=false,entryPending=false,authKnown=false;const destinations=["home","calendar","messages","wellbeing","people"];let pending=sessionStorage.getItem("kappy-splash-destination");if(!destinations.includes(pending))pending=null;window.kappySplashNavigate=(tab)=>{if(!destinations.includes(tab))return;pending=tab;entryPending=!authKnown;sessionStorage.setItem("kappy-splash-destination",tab);routePending()};function routePending(){if(!pending||!authKnown)return;if(!splashEnter.hidden){const tab=pending;pending=null;sessionStorage.removeItem("kappy-splash-destination");liveHost.dataset.initialTab=tab;enter();liveHost.querySelector(`[data-live-tab="${tab}"]`)?.click()}else if(!splashGoogle.hidden&&!splashGoogle.disabled)startLogin()}
let mountedUserId=null;
const invite=new URLSearchParams(location.search).get('invite');
if(invite&&/^[0-9a-f-]{36}$/i.test(invite))sessionStorage.setItem('kappy-invite',invite);
const liveHost=document.getElementById("live-workspace");

const onboarding=document.getElementById("onboarding-form");
const displayName=document.getElementById("display-name");
const onboardingError=document.getElementById("onboarding-error");
onboarding.addEventListener("submit",async e=>{
 e.preventDefault();
 const name=displayName.value.trim().replace(/\s+/g," ");
 if(!name||name.length>60){onboardingError.hidden=false;onboardingError.textContent="Please enter a name (up to 60 characters).";return}
 const submit=onboarding.querySelector('button[type="submit"]');submit.disabled=true;
 const {data,error}=await supabase.auth.updateUser({data:{kappy_display_name:name}});
 submit.disabled=false;
 if(error){onboardingError.hidden=false;onboardingError.textContent="Could not save your name: "+error.message;return}
 onboardingError.hidden=true;show({user:data.user});
});

function enter(){if(entered)return;entered=true;app.hidden=false;splash.classList.add("dismissed");setTimeout(()=>{splash.hidden=true},550)}
splashEnter.addEventListener("click",enter);
remember.addEventListener("change",()=>{const existing=storage.getItem(authKey);localStorage.setItem(preferenceKey,String(remember.checked));if(existing)storage.setItem(authKey,existing)});
function show(session){
 authKnown=true;const user=session?.user;
 const chosen=user?.user_metadata?.kappy_display_name?.trim();
 window.kappySetAccountName?.(chosen||"");
 if((user&&chosen?user.id:null)!==mountedUserId){mountedUserId=user&&chosen?user.id:null;const current=mountedUserId;setTimeout(()=>{if(current===mountedUserId)mountLiveWorkspace(supabase,liveHost,current?user:null)},0)}
 onboarding.hidden=!user||!!chosen;
 if(user&&!chosen){displayName.value=displayName.value||user.user_metadata?.full_name?.split(" ")[0]||"";}
 login.hidden=!!user;logout.hidden=!user;
 status.textContent=user?"Signed in: "+(user.email||"Google account"):"Not signed in";
 splashStatus.textContent=user?(chosen?"Welcome back, "+chosen+"!":"Let’s get acquainted"):"Welcome to Kappy";
 splashGoogle.hidden=!!user;splashEnter.hidden=!user||!chosen;
 // Resume only a destination explicitly selected by the user.
 if(!user){entered=false;app.hidden=true;splash.hidden=false;splash.classList.remove("dismissed")}
 if(user&&chosen&&pending)routePending();else if(!user&&pending&&entryPending){entryPending=false;routePending()}
}
async function startLogin(){
 login.disabled=true;splashGoogle.disabled=true;
 status.textContent="Connecting to Google…";splashStatus.textContent="Connecting to Google…";
 try{const {error}=await supabase.auth.signInWithOAuth({provider:"google",options:{redirectTo:location.origin+location.pathname}});if(error)throw error}
 catch(err){status.textContent="Google sign-in failed: "+err.message;splashStatus.textContent=status.textContent;login.disabled=false;splashGoogle.disabled=false}
}
login.addEventListener("click",startLogin);splashGoogle.addEventListener("click",startLogin);
logout.addEventListener("click",async()=>{
 pending=null;sessionStorage.removeItem("kappy-splash-destination");logout.disabled=true;
 const {error}=await supabase.auth.signOut();
 if(error)status.textContent="Sign-out failed: "+error.message;
 logout.disabled=false;
});
window.dispatchEvent(new Event("kappy-auth-ready"));
supabase.auth.onAuthStateChange((_event,session)=>show(session));
supabase.auth.getSession().then(({data,error})=>{if(error){splashStatus.textContent="Session error: "+error.message;splashGoogle.hidden=false}else show(data.session)}).catch(e=>{splashStatus.textContent="Authentication unavailable: "+e.message;splashGoogle.hidden=false});
