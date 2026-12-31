// CODE GYM — "Write the code": an in-browser LeetCode.
// C# is compiled and run by runner/_framework (Roslyn on WebAssembly, built from runner-src).
// Editor: Monaco (same as VS Code) from jsDelivr, with a plain textarea fallback.

const MONACO_BASE='https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs';
const RUNNER_JS='runner/_framework/dotnet.js';

// ---------- runner ----------
let runnerP=null, runnerState='idle', runnerWarm=false; // idle | loading | ready | missing | error
function loadRunner(){
  if(runnerP) return runnerP;
  runnerState='loading'; runnerUi();
  runnerP=(async()=>{
    const head=await fetch(RUNNER_JS,{method:'HEAD',cache:'no-cache'}).catch(()=>null);
    if(!head||!head.ok){ runnerState='missing'; runnerUi(); return null; }
    try{
      const {dotnet}=await import('./'+RUNNER_JS);
      const rt=await dotnet.create();
      const ex=await rt.getAssemblyExports(rt.getConfig().mainAssemblyName);
      const R=ex.CodeRunner.Runner;
      runnerState='ready'; runnerUi();
      // Warm up before enabling Run/Submit: the very first compile right after start-up can fail, so retry.
      const probe=JSON.stringify({type:'method',method:'F',cases:[{a:[[1,2]]}]}), code='public class Solution { public int F(int[] a) { int s = 0; foreach (var x in a) s += x; return s; } }';
      for(let k=0;k<6&&!runnerWarm;k++){
        await new Promise(r=>setTimeout(r,k?400:60));
        try{ const r=JSON.parse(R.Run(code,probe)); if(r.cases&&r.cases[0].got===3) runnerWarm=true; }catch(e){}
      }
      runnerWarm=true; runnerUi();
      return R;
    }catch(e){ console.error('runner',e); runnerState='error'; runnerUi(); return null; }
  })();
  return runnerP;
}
function runnerUi(){ const el=document.getElementById('rnState'); if(!el) return;
  el.className='rn '+runnerState;
  el.innerHTML=({idle:'',loading:'<i class="fa-solid fa-spinner fa-spin"></i> Loading the C# compiler… (first time ~25 MB, then cached)',ready:runnerWarm?'<i class="fa-solid fa-circle-check"></i> C# ready':'<i class="fa-solid fa-spinner fa-spin"></i> Warming up the compiler…',missing:'<i class="fa-solid fa-triangle-exclamation"></i> The C# runner is not built yet — run code\\runner-src\\build.ps1, or solve on LeetCode below.',error:'<i class="fa-solid fa-triangle-exclamation"></i> The C# runner failed to load — solve on LeetCode below.'})[runnerState]||'';
  const ok=runnerState==='ready'&&runnerWarm; document.querySelectorAll('.needs-runner').forEach(b=>b.disabled=!ok);
  const lg=document.getElementById('legacyGrade'); if(lg) lg.style.display=(runnerState==='missing'||runnerState==='error')?'':'none';
}
const nextFrame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,30)));

// ---------- editor ----------
let monacoP=null, ed=null, edFallback=null;
function loadMonaco(){
  if(monacoP) return monacoP;
  monacoP=new Promise(res=>{
    const s=document.createElement('script'); s.src=MONACO_BASE+'/loader.js';
    s.onerror=()=>res(null);
    s.onload=()=>{
      window.MonacoEnvironment={getWorkerUrl:()=>'data:text/javascript;charset=utf-8,'+encodeURIComponent(`self.MonacoEnvironment={baseUrl:'${MONACO_BASE.replace(/vs$/,'')}'};importScripts('${MONACO_BASE}/base/worker/workerMain.js');`)};
      window.require.config({paths:{vs:MONACO_BASE}});
      window.require(['vs/editor/editor.main'],()=>{
        monaco.editor.defineTheme('gym',{base:'vs-dark',inherit:true,rules:[],colors:{'editor.background':'#0d1322','editor.lineHighlightBackground':'#161d2e','editorLineNumber.foreground':'#4a5878'}});
        res(window.monaco);
      },()=>res(null));
    };
    document.head.appendChild(s);
    setTimeout(()=>res(null),15000);
  });
  return monacoP;
}
const draftKey=slug=>'cg_code_'+slug;
function getDraft(p){ try{ return localStorage.getItem(draftKey(p.slug)); }catch(e){ return null; } }
function setDraft(p,v){ try{ localStorage.setItem(draftKey(p.slug),v); }catch(e){} }
function starterOf(p){ return TESTS[p.slug].starter; }
function getCode(){ return ed?ed.getValue():edFallback?edFallback.value:''; }
function setCode(v){ if(ed) ed.setValue(v); else if(edFallback) edFallback.value=v; }
async function mountEditor(p){
  const host=document.getElementById('edHost'); if(!host) return;
  const val=getDraft(p)||starterOf(p);
  if(ed){ try{ ed.dispose(); }catch(e){} } ed=null; edFallback=null;
  const m=await loadMonaco();
  if(!document.getElementById('edHost')||!E||E.p!==p) return;
  host.innerHTML='';
  if(m){
    ed=m.editor.create(host,{value:val,language:'csharp',theme:'gym',fontFamily:"'JetBrains Mono',monospace",fontSize:13.5,minimap:{enabled:false},scrollBeyondLastLine:false,automaticLayout:true,tabSize:4,insertSpaces:true,lineNumbersMinChars:3,padding:{top:10,bottom:10},renderLineHighlight:'line',fixedOverflowWidgets:true});
    ed.onDidChangeModelContent(()=>{ act(); setDraft(p,ed.getValue()); m.editor.setModelMarkers(ed.getModel(),'cs',[]); });
    ed.focus();
  } else {
    host.innerHTML='<textarea id="edTa" spellcheck="false" autocomplete="off"></textarea>';
    edFallback=document.getElementById('edTa'); edFallback.value=val;
    edFallback.addEventListener('input',()=>{ act(); setDraft(p,edFallback.value); });
    edFallback.addEventListener('keydown',e=>{
      if(e.key==='Tab'){ e.preventDefault(); const t=edFallback,s=t.selectionStart; t.setRangeText('    ',s,t.selectionEnd,'end'); setDraft(p,t.value); }
      else if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey){ e.preventDefault(); const t=edFallback,s=t.selectionStart; const ls=t.value.lastIndexOf('\n',s-1)+1; const ind=(t.value.slice(ls,s).match(/^\s*/)||[''])[0]+(t.value[s-1]==='{'?'    ':''); t.setRangeText('\n'+ind,s,t.selectionEnd,'end'); setDraft(p,t.value); }
    });
    edFallback.focus();
  }
}
function markErrors(errs){
  if(!ed||!window.monaco) return;
  monaco.editor.setModelMarkers(ed.getModel(),'cs',errs.filter(e=>e.line>0).map(e=>({startLineNumber:e.line,startColumn:e.col,endLineNumber:e.line,endColumn:e.col+1000,message:e.msg,severity:monaco.MarkerSeverity.Error})));
}

// ---------- tests ----------
function paramNames(p){ const m=/\(([^)]*)\)/.exec(TESTS[p.slug].starter.split('\n').find(l=>/public .*\(/.test(l))||''); return m&&m[1].trim()?m[1].split(',').map(x=>x.trim().split(/\s+/).pop()):[]; }
const fmtV=v=>JSON.stringify(v);
function caseInput(p,c){
  const T=TESTS[p.slug];
  if(T.type==='design') return `${fmtV(c.ops)}\n${fmtV(c.args)}`;
  const names=paramNames(p); const s=c.a.map((v,i)=>`${names[i]||'arg'+i} = ${fmtV(v)}`).join(', ');
  return c.bad!=null?`${s}, bad = ${c.bad}`:s;
}
function caseExpected(p,c){ const T=TESTS[p.slug];
  if(T.ret==='both0') return `${c.e[0]}, nums = ${fmtV(c.e[1])}${T.cmp==='prefix-sorted'?' (first k, any order)':' (first k)'}`;
  if(T.ret==='arg0') return `${paramNames(p)[0]} = ${fmtV(c.e)}`;
  return fmtV(c.e)+(T.cmp==='sorted'?' (any order)':T.cmp==='groups'?' (any order)':'');
}
function caseGot(p,got){ const T=TESTS[p.slug];
  if(got===undefined) return '—';
  if(T.ret==='both0'&&Array.isArray(got)) return `${got[0]}, nums = ${fmtV(got[1])}`;
  if(T.ret==='arg0') return `${paramNames(p)[0]} = ${fmtV(got)}`;
  return fmtV(got);
}
function deepEq(a,b){
  if(typeof a==='number'&&typeof b==='number') return Math.abs(a-b)<1e-5;
  if(Array.isArray(a)&&Array.isArray(b)) return a.length===b.length&&a.every((x,i)=>deepEq(x,b[i]));
  return a===b;
}
const numSort=a=>a.slice().sort((x,y)=>typeof x==='number'?x-y:String(x)<String(y)?-1:String(x)>String(y)?1:0);
function passes(T,c,got){
  if(got===undefined) return false;
  if(T.cmp==='sorted') return Array.isArray(got)&&deepEq(numSort(got),numSort(c.e));
  if(T.cmp==='groups'){ const n=g=>Array.isArray(g)?g.map(x=>Array.isArray(x)?numSort(x):x).map(x=>JSON.stringify(x)).sort():null; return deepEq(n(got),n(c.e)); }
  if(T.cmp==='prefix'||T.cmp==='prefix-sorted'){ if(!Array.isArray(got)||got[0]!==c.e[0]||!Array.isArray(got[1])) return false; let pre=got[1].slice(0,got[0]); if(T.cmp==='prefix-sorted') pre=numSort(pre); return deepEq(pre,c.e[1]); }
  return deepEq(got,c.e);
}
function specFor(p,cases){ const T=TESTS[p.slug];
  return T.type==='design'?{type:'design',cases:cases.map(c=>({ops:c.ops,args:c.args})),ms:3000}
    :{type:'method',method:T.method,ret:T.ret,cases:cases.map(c=>c.bad!=null?{a:c.a,bad:c.bad}:{a:c.a}),ms:3000};
}

// ---------- the exercise ----------
function examples(p){ return TESTS[p.slug].cases.slice(0,3); }
function renderSolve(){
  const p=E.p, b=$('pBody');
  if(!TESTS[p.slug]) return renderSolveLegacy();
  if(!E.built){
    E.built=true; E.tab=E.tab||'cases'; E.hintLvl=0; E.fails=0; E.res=null;
    b.innerHTML=`<div class="ex wide"><div class="lc">
      <div class="lc-left">
        <div class="ex-head"><span class="cp">Write the code</span><h3>${esc(p.t)}</h3><div class="muted">${esc(p.sum)}</div>
          <div class="row" style="margin-top:.6rem"><a class="btn sm" href="${LC(p)}" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square"></i> Full statement on LeetCode</a></div></div>
        <div class="exs">${examples(p).map((c,i)=>`<div class="exm"><b>Example ${i+1}</b><div><span>Input:</span> <code>${esc(caseInput(p,c))}</code></div><div><span>Output:</span> <code>${esc(caseExpected(p,c))}</code></div></div>`).join('')}
          <div class="small">+ ${TESTS[p.slug].cases.length-3} hidden test cases on Submit (edge cases included).</div></div>
        <div id="hintBox"></div>
      </div>
      <div class="lc-right">
        <div class="edbar"><span><i class="fa-solid fa-code"></i> C#</span><span id="rnState" class="rn"></span><button class="btn sm ghost" onclick="resetCode()" title="Back to the empty template"><i class="fa-solid fa-rotate-left"></i> Reset</button></div>
        <div id="edHost" class="edhost"><div class="small" style="padding:1rem">Loading editor…</div></div>
        <div id="resBox" class="resbox"><div class="small">Run checks the 3 examples · Submit checks every test case.</div></div>
        <div id="legacyGrade" style="display:none"><div class="small" style="margin:.6rem 0 .4rem">Solved it on LeetCode? Grade yourself:</div><div class="qopts"><button class="qo" onclick="solveGrade('alone')">✅ Solved alone</button><button class="qo" onclick="solveGrade('hint')">💡 Solved with a hint</button><button class="qo" onclick="solveGrade('sol')">👀 Looked at the solution</button></div></div>
      </div></div></div>`;
    mountEditor(p); loadRunner().then(()=>runnerUi()); runnerUi();
  }
  $('pBottom').innerHTML=`<button class="btn ghost" onclick="solveHint()">Hint <kbd>Ctrl Shift ;</kbd></button>
    <button class="btn needs-runner" onclick="runCode(false)" ${runnerState==='ready'&&runnerWarm?'':'disabled'}><i class="fa-solid fa-play"></i> Run <kbd>Ctrl '</kbd></button>
    <button class="btn pri needs-runner" onclick="runCode(true)" ${runnerState==='ready'&&runnerWarm?'':'disabled'}><i class="fa-solid fa-cloud-arrow-up"></i> Submit <kbd>Ctrl Enter</kbd></button>
    <button class="btn ghost" onclick="solveShowSol()">${E.showSol?'Hide':'Show'} solution <kbd>Ctrl ;</kbd></button>`;
  renderHint();
}
function renderHint(){ const h=document.getElementById('hintBox'); if(!h) return; const p=E.p; let html='';
  if(E.hintLvl>=1) html+=`<div class="hint"><b>Hint 1</b> Pattern: <b>${esc(p.pat)}</b>. Aim for time ${p.time}, space ${p.space}.</div>`;
  if(E.hintLvl>=2) html+=`<div class="hint"><b>Hint 2</b> The shape of the solution (fill the ▢):<pre class="code sm">${p.code.map(l=>hl(l.replace(/⟦.*?⟧/g,'▢▢▢'))).join('\n')}</pre></div>`;
  if(E.showSol) html+=`<div class="hint sol"><b>Reference solution</b> · ${esc(p.pat)} · ${p.time} / ${p.space}${codeHtml(p,{mark:true})}</div>`;
  h.innerHTML=html;
}
function solveHint(){ act(); if(E.hintLvl>=2){ solveShowSol(); return; } E.hintLvl++; E.hint=true; renderHint(); document.getElementById('hintBox').scrollIntoView({block:'nearest'}); }
function solveShowSol(){ act(); E.showSol=!E.showSol; if(E.showSol) E.revealed=true; renderSolve(); }
function resetCode(){ act(); if(!confirmReset()) return; setCode(starterOf(E.p)); setDraft(E.p,starterOf(E.p)); }
function confirmReset(){ const b=document.querySelector('.edbar .ghost'); if(b.dataset.sure){ delete b.dataset.sure; b.innerHTML='<i class="fa-solid fa-rotate-left"></i> Reset'; return true; } b.dataset.sure=1; b.innerHTML='Sure? Click again'; setTimeout(()=>{ if(b.dataset.sure){ delete b.dataset.sure; b.innerHTML='<i class="fa-solid fa-rotate-left"></i> Reset'; } },3000); return false; }

async function runCode(all){
  if(!E||E.type!=='solve'||E.running||E.solved) return; act();
  E.running=true; const R=await loadRunner(); E.running=false; if(!R) return;
  const p=E.p, T=TESTS[p.slug], cases=all?T.cases:examples(p), box=document.getElementById('resBox');
  E.running=true; box.innerHTML=`<div class="small"><i class="fa-solid fa-spinner fa-spin"></i> ${all?'Submitting':'Running'}… compiling C#</div>`; await nextFrame();
  let res; const t0=performance.now();
  const runOnce=()=>{ try{ return JSON.parse(R.Run(getCode(),JSON.stringify(specFor(p,cases)))); }catch(e){ return {fatal:String(e)}; } };
  res=runOnce();
  for(let k=0;k<3&&res.fatal&&/monitor/i.test(res.fatal);k++){ await new Promise(r=>setTimeout(r,400)); res=runOnce(); }
  E.running=false;
  if(res.fatal){ box.innerHTML=`<div class="rs bad"><b>Runner error</b><pre>${esc(res.fatal)}</pre></div>`; return; }
  if(res.compile){ markErrors(res.compile); if(all){ E.fails++; E.mistakes++; }
    box.innerHTML=`<div class="rs bad"><div class="rs-h">Compile Error</div><pre>${res.compile.map(e=>esc((e.line?`Line ${e.line}: `:'')+e.id+' '+e.msg)).join('\n')}</pre></div>`; sndBad(); return; }
  const rows=res.cases.map((r,i)=>({c:cases[i],r,ok:!r.err&&passes(T,cases[i],r.got)}));
  const passed=rows.filter(x=>x.ok).length, total=cases.length, ms=Math.round(res.cases.reduce((a,r)=>a+r.ms,0));
  const tle=rows.find(x=>x.r.err==='Time Limit Exceeded');
  if(all){
    if(passed===total){ return accepted(ms); }
    E.fails++; E.mistakes++; sndBad();
    const f=rows.find(x=>!x.ok)||{c:cases[rows.length],r:{err:'Time Limit Exceeded'}};
    box.innerHTML=`<div class="rs bad"><div class="rs-h">${tle?'Time Limit Exceeded':f.r.err?'Runtime Error':'Wrong Answer'} <span>${passed} / ${total} test cases passed</span></div>${caseHtml(p,f,cases.indexOf(f.c))}</div>`;
  } else {
    box.innerHTML=`<div class="rs ${passed===total?'ok':'bad'}"><div class="rs-h">${passed===total?'All examples pass ✓ — now Submit':tle?'Time Limit Exceeded':`${passed} / ${total} examples pass`}<span>${tle?'stopped after 3 s':ms+' ms'} · compile ${res.compileMs} ms</span></div>${rows.map((x,i)=>caseHtml(p,x,i)).join('')}</div>`;
    passed===total?sndOk():sndBad();
  }
}
function caseHtml(p,x,i){ const r=x.r||{};
  return `<div class="case ${x.ok?'ok':'bad'}"><div class="case-h">${x.ok?'✅':'❌'} Case ${i+1}</div>
    <div><span>Input</span><code>${esc(caseInput(p,x.c))}</code></div>
    ${r.err?`<div><span>Error</span><code class="err">${esc(r.err)}${r.line?` (line ${r.line})`:''}</code></div>`:`<div><span>Output</span><code class="${x.ok?'':'err'}">${esc(caseGot(p,r.got))}</code></div>`}
    <div><span>Expected</span><code>${esc(caseExpected(p,x.c))}</code></div>
    ${r.out?`<div><span>Stdout</span><pre>${esc(r.out)}</pre></div>`:''}</div>`;
}
function accepted(ms){
  const p=E.p, g=E.revealed?'sol':E.hint?'hint':'alone';
  const c=cards[p.slug]=Object.assign({},cards[p.slug]||{});
  if(c.solved!=='alone'||g==='alone') c.solved=g;
  c.code=getCode().slice(0,6000);
  E.acceptedMs=ms; E.solveRes=g;
  solve(E.revealed?20:E.hint?50:E.fails?70:100);
}
function renderSolveDone(){
  const p=E.p;
  $('pBody').innerHTML=`<div class="ex"><div class="gain">${E.solveRes?(E.acceptedMs!=null?'Accepted ✓':'Graded'):''} ${E.fails?`<small>after ${E.fails} failed submit${E.fails>1?'s':''}</small>`:''}<small>+${E.pts} pts${E.acceptedMs!=null?` · ${TESTS[p.slug].cases.length}/${TESTS[p.slug].cases.length} tests · ${E.acceptedMs} ms`:''}</small></div>
    <div class="small" style="margin:.4rem 0">Compare with the reference · <b>${esc(p.pat)}</b> · time ${p.time} · space ${p.space}</div>${codeHtml(p,{mark:true})}</div>`;
  $('pBottom').innerHTML=`<button class="btn pri" onclick="nextEx()">Next <kbd>Enter</kbd></button>`;
  if(ed){ try{ ed.dispose(); }catch(e){} } ed=null; edFallback=null;
}
document.addEventListener('keydown',e=>{
  if(!E||E.type!=='solve'||E.solved||!document.getElementById('practice').classList.contains('show')) return;
  const k=e.ctrlKey||e.metaKey; if(!k) return;
  const stop=()=>{ e.preventDefault(); e.stopPropagation(); };
  if(e.key==='Enter'){ stop(); runCode(true); }
  else if(e.code==='Quote'){ stop(); runCode(false); }
  else if(e.shiftKey&&e.code==='Semicolon'){ stop(); solveHint(); }
  else if(e.code==='Semicolon'){ stop(); solveShowSol(); }
},true);
