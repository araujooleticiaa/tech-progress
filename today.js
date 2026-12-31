// HUB · "Today": what is left today, in the order of your day, with one shared timer.
// Reads the same rows as Weekly Goals / Workouts / Phrase Gym / Code Gym and counts active English the same way
// (only timed work: timer sessions, Phrase Gym, classes, recordings, journal — never ticked plan tasks).
(function(){
const SB_URL='https://ysnwsrndphmgdtynwxtu.supabase.co';
const SB_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inlzbndzcm5kcGhtZ2R0eW53eHR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ5MTIxODEsImV4cCI6MjEwMDQ4ODE4MX0.HzO38CqXLw0JIa0B2uDEzA5CWRSYsuMdbCjRCJgICag';
const PERSON='leticia', PERSON_G='leticia_goals', TIMER_CID='timer-active-'+PERSON;
const PROG_START='2026-12-28', CG_START='2026-12-28', CONV_MIN=30, PREPLY_MIN=50;
const SCHED=['A','BOX','B','BOX','C','S','REST'];
const WO={A:'Strength A · squat + push',B:'Strength B · deadlift + pull',C:'Strength C · hybrid + EMOM',S:'Fight conditioning',BOX:'Boxing with Broca',REST:'Rest day'};
const pad=n=>String(n).padStart(2,'0');
const iso=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
const hm=m=>{ m=((m%1440)+1440)%1440; return pad(Math.floor(m/60))+':'+pad(m%60); };
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const el=ms=>{ const t=Math.max(0,Math.floor(ms/1000)); return Math.floor(t/3600)+':'+pad(Math.floor(t%3600/60))+':'+pad(t%60); };
const parse=s=>{ const [y,m,d]=s.split('-').map(Number); return new Date(y,m-1,d); };
const mondayOf=s=>{ const d=parse(s); d.setDate(d.getDate()-((d.getDay()+6)%7)); return iso(d); };
let sb=null, T=null, timer=null, msg='', S={};

function today(){ return iso(new Date()); }

async function load(){
  const d=today(); T=d;
  const [fl,hb,te,cards]=await Promise.all([
    sb.from('fitness_log').select('cid,kind,entry_date,num1,num2,label').eq('entry_date',d).in('kind',['solo','treadmill','session','pg_session','conv','speak','journal','workout','walk','cg_session']),
    sb.from('habit_logs').select('person,habit_id,log_date').in('person',[PERSON,PERSON_G]).eq('log_date',d).eq('done',true),
    sb.from('time_entries').select('minutes').eq('project','Passive study').eq('entry_date',d),
    sb.from('fitness_log').select('cid,kind,entry_date,label').in('kind',['pg_card','timer_active','review']),
  ]);
  const x={solo:0,soloRow:false,tread:0,sess:[],pg:0,pgSess:[],conv:null,speakSec:0,speakN:0,words:0,wo:null,km:0,cg:0,treino:false,boxe:false,preply:false,soloHabit:false,passive:0,due:0,err:0,review:null};
  (fl.data||[]).forEach(r=>{ let j=null; try{ j=JSON.parse(r.label||'null'); }catch(e){}
    if(r.kind==='solo'){ x.solo=+r.num1||0; x.soloRow=true; }
    else if(r.kind==='treadmill') x.tread=+r.num1||0;
    else if(r.kind==='session'&&j) x.sess.push({a:j.a,s:j.s,e:j.e,min:+r.num1||0});
    else if(r.kind==='pg_session'){ const m=+r.num1||0; x.pg+=m; let s0=j&&j.s, e0=j&&j.e; if(!s0){ const ts=+(r.cid.split('-')[1]||0); if(ts>1e12){ const e=new Date(ts); e0=hm(e.getHours()*60+e.getMinutes()); s0=hm(e.getHours()*60+e.getMinutes()-m); } } if(m>0) x.pgSess.push({s:s0||'',e:e0||'',min:m}); }
    else if(r.kind==='conv') x.conv=r.label||'Conversation';
    else if(r.kind==='speak'){ x.speakSec+=+r.num1||0; x.speakN++; }
    else if(r.kind==='journal') x.words+=+r.num1||0;
    else if(r.kind==='workout') x.wo={min:+r.num1||0,done:+r.num2===1,t:j&&j.t};
    else if(r.kind==='walk') x.km=+r.num1||0;
    else if(r.kind==='cg_session') x.cg+=+r.num1||0;
  });
  (hb.data||[]).forEach(r=>{ if(r.person===PERSON&&r.habit_id==='treino') x.treino=true; if(r.person===PERSON_G){ if(r.habit_id==='boxe') x.boxe=true; if(r.habit_id==='preply') x.preply=true; if(r.habit_id==='solo') x.soloHabit=true; } });
  if(!x.soloRow&&x.soloHabit) x.solo=30;
  x.passive=(te.data||[]).reduce((a,r)=>a+(+r.minutes||0),0);
  const mon=mondayOf(d); timer=null;
  (cards.data||[]).forEach(r=>{ let j=null; try{ j=JSON.parse(r.label||'null'); }catch(e){}
    if(r.kind==='pg_card'&&j){ if(j.reps&&j.due&&j.due<=d) x.due++; if((j.err||0)>0&&!j.hide) x.err++; }
    else if(r.kind==='timer_active'&&r.cid===TIMER_CID&&j) timer=Object.assign({},j);
    else if(r.kind==='review'&&r.cid==='review-'+mon) x.review=j; });
  // timer start lives in num1 (not selected above): fetch it
  if(timer){ const t=await sb.from('fitness_log').select('num1').eq('cid',TIMER_CID).maybeSingle(); timer.start=+(t.data&&t.data.num1)||Date.now(); }
  // a day never shows less than its timer sessions (same rule as Weekly Goals)
  const sum=a=>x.sess.filter(b=>b.a===a).reduce((t,b)=>t+b.min,0);
  if(sum('solo')>x.solo) x.solo=sum('solo'); if(sum('tread')>x.tread) x.tread=sum('tread');
  x.preplyMin=x.preply?(sum('preply')||PREPLY_MIN):0; x.convMin=x.conv?(sum('conv')||CONV_MIN):0;
  x.journalMin=Math.min(30,Math.round(x.words/6));
  x.active=Math.round(x.solo+x.pg+x.preplyMin+x.convMin+x.speakSec/60+x.journalMin);
  S=x; render();
}

function items(){
  const x=S, d=T, wd=(parse(d).getDay()+6)%7, wk=Math.floor((parse(d)-parse(PROG_START))/(7*864e5))+1;
  const type=(x.wo&&x.wo.t)||SCHED[wd], km=wk<=1?6:wk===2?7:8, L=[];
  if(type!=='REST'){ const done=type==='BOX'?x.boxe:((x.wo&&x.wo.done)||(['A','B','C'].includes(type)&&x.treino));
    L.push({ic:type==='BOX'?'🥊':'🏋️',t:WO[type],sub:done?'done':type==='BOX'?'60 min':'40–45 min',done,href:'workouts/index.html'}); }
  L.push({ic:'🚶',t:`Walk ${km} km`,sub:x.km?`${x.km} / ${km} km`:'not logged yet',done:x.km>=km,part:x.km>0&&x.km<km,href:'workouts/index.html'});
  if(wd<=4) L.push({ic:'👩‍🏫',t:'Preply / conversation',sub:x.preply?`Preply · ${x.preplyMin} min`:x.conv?`${esc(x.conv)} · ${x.convMin} min`:'08:00',done:x.preply||!!x.conv,href:'goals/index.html'});
  L.push({ic:'🗣️',t:'30 min active English',sub:`${x.active} / 30 min`,done:x.active>=30,part:x.active>0&&x.active<30,href:'english/index.html',key:'en'});
  L.push({ic:'💬',t:'Phrase Gym',sub:x.due||x.err?`${x.due} to review · ${x.err} mistakes`:'nothing due',done:!x.due&&x.pg>0,part:x.pg>0&&x.due>0,href:'phrases/index.html#review',opt:!x.due});
  if(d>=CG_START&&[0,2,4,5].includes(wd)) L.push({ic:'💻',t:'Code Gym session',sub:x.cg?`${x.cg} min today`:['Mon','','Wed','','Fri','Sat'][wd]+' session',done:x.cg>0,href:'code/index.html'});
  L.push({ic:'🎧',t:'Passive English',sub:`${Math.floor(x.passive/60)}h${pad(x.passive%60)} / ~3h`,done:x.passive>=170,part:x.passive>0&&x.passive<170,href:'goals/index.html',opt:true});
  if(wd===6) L.push({ic:'📝',t:'Sunday review',sub:x.review&&(x.review.good||x.review.adjust)?'written':'what worked · what to adjust',done:!!(x.review&&(x.review.good||x.review.adjust)),href:'goals/index.html'});
  return L;
}
function sources(){
  const x=S, L=[];
  x.sess.filter(b=>b.a==='solo').forEach(b=>L.push(`Solo ${b.s}–${b.e} · ${b.min} min ⏱`));
  const extra=x.solo-x.sess.filter(b=>b.a==='solo').reduce((t,b)=>t+b.min,0); if(extra>0) L.push(`Solo typed in the check-in · ${extra} min ✍️`);
  x.pgSess.forEach(b=>L.push(`Phrase Gym ${b.s}–${b.e} · ${b.min} min`));
  if(x.preply) L.push(`Preply · ${x.preplyMin} min`); if(x.conv) L.push(`${esc(x.conv)} · ${x.convMin} min`);
  if(x.speakSec) L.push(`${x.speakN} recording${x.speakN>1?'s':''} · ${Math.round(x.speakSec/60)} min`); if(x.journalMin) L.push(`Journal · ${x.journalMin} min`);
  return L;
}
function render(){
  const box=document.getElementById('today'); if(!box||!T) return;
  const L=items(), left=L.filter(i=>!i.done&&!i.opt).length, x=S;
  const dname=parse(T).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short'});
  box.innerHTML=`<div class="td-h"><div><b>Today</b> · ${dname}</div><span class="td-left ${left?'':'ok'}">${left?left+' left':'all done 🎉'}</span></div>
    ${timerHtml()}
    <div class="td-list">${L.map(i=>`<a class="td-it ${i.done?'done':i.part?'part':''}" href="${i.href}"><span class="td-ck">${i.done?'<i class="fa-solid fa-check"></i>':''}</span><span class="td-ic">${i.ic}</span><span class="td-t">${i.t}${i.opt&&!i.done?' <em>optional</em>':''}<small>${i.sub}</small></span><i class="fa-solid fa-chevron-right td-go"></i></a>`).join('')}</div>
    ${x.active?`<div class="td-src"><b>Active English ${x.active} min:</b> ${sources().join(' · ')}</div>`:''}`;
}
function timerHtml(){
  if(timer){ const nm={solo:'Solo English',tread:'Treadmill',passive:'Passive English'}[timer.act]||timer.act, mine=timer.act==='solo'||timer.act==='tread';
    return `<div class="td-timer on"><span class="td-dot"></span><b>${nm}</b><span class="td-muted">since ${new Date(timer.start).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</span><span class="td-clock" id="tdClock">${el(Date.now()-timer.start)}</span>${mine?'<button class="td-btn stop" onclick="tdStop()"><i class="fa-solid fa-stop"></i> Stop</button>':'<a class="td-btn" href="goals/index.html">Stop in Weekly Goals</a>'}</div>`; }
  return `<div class="td-timer"><i class="fa-solid fa-stopwatch"></i><span class="td-muted">${msg||'Only timed minutes count.'}</span><button class="td-btn go" onclick="tdStart('solo')"><i class="fa-solid fa-play"></i> Solo English</button><button class="td-btn" onclick="tdStart('tread')"><i class="fa-solid fa-person-walking"></i> Treadmill</button></div>`;
}
setInterval(()=>{ const c=document.getElementById('tdClock'); if(c&&timer) c.textContent=el(Date.now()-timer.start); },1000);
window.tdStart=async act=>{
  if(!sb||timer) return;
  const cur=await sb.from('fitness_log').select('num1,label').eq('cid',TIMER_CID).maybeSingle();
  if(cur.data){ msg='A timer is already running on another page.'; await load(); return; }
  timer={act,start:Date.now(),desc:'Hub',tag:''}; msg=''; render();
  const r=await sb.from('fitness_log').upsert({cid:TIMER_CID,kind:'timer_active',entry_date:today(),num1:timer.start,num2:null,label:JSON.stringify({act,desc:'Hub',tag:''})},{onConflict:'cid'});
  if(r.error){ timer=null; msg='Timer not saved — '+r.error.message; render(); }
};
window.tdStop=async()=>{
  if(!timer||!['solo','tread'].includes(timer.act)) return;
  const t=timer, st=new Date(t.start); let min=Math.round((Date.now()-t.start)/60000); timer=null; render();
  await sb.from('fitness_log').delete().eq('cid',TIMER_CID);
  if(min<1){ msg='Under 1 minute — nothing saved.'; render(); return; }
  min=Math.min(min,720);
  const d=iso(st), s=hm(st.getHours()*60+st.getMinutes()), e=hm(st.getHours()*60+st.getMinutes()+min);
  try{
    const cid=(t.act==='solo'?'solo-':'treadmill-')+PERSON+'-'+d, kind=t.act==='solo'?'solo':'treadmill';
    const cur=await sb.from('fitness_log').select('num1').eq('cid',cid).maybeSingle();
    const a=await sb.from('fitness_log').upsert({cid,kind,entry_date:d,num1:(+(cur.data&&cur.data.num1)||0)+min,num2:null,label:null},{onConflict:'cid'}); if(a.error) throw a.error;
    const b=await sb.from('fitness_log').insert({cid:'sess-'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),kind:'session',entry_date:d,num1:min,num2:null,label:JSON.stringify({a:t.act,s,e})}); if(b.error) throw b.error;
    msg=`✓ +${min} min saved (${s}–${e}).`;
  }catch(err){ msg='Save failed — '+(err.message||err); }
  await load();
};
function init(){
  try{ sb=window.supabase.createClient(SB_URL,SB_KEY); }catch(e){ return; }
  load().catch(e=>{ const b=document.getElementById('today'); if(b) b.innerHTML='<div class="td-muted">Could not load today — '+esc(e.message||e)+'</div>'; });
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden) load().catch(()=>{}); });
  setInterval(()=>{ if(T&&T!==today()) load().catch(()=>{}); },60000);
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init); else init();
})();
