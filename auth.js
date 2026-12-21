// Shared login for every page of the site (replaces the old passcode lock).
// Uses Supabase Auth: the session is saved by supabase-js in this browser and works on every page of the site.
// The data itself is protected by row level security in the database: without a login, nothing can be read or written.
(function(){
  const SB_URL='https://ysnwsrndphmgdtynwxtu.supabase.co';
  const SB_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inlzbndzcm5kcGhtZ2R0eW53eHR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ5MTIxODEsImV4cCI6MjEwMDQ4ODE4MX0.HzO38CqXLw0JIa0B2uDEzA5CWRSYsuMdbCjRCJgICag';

  // Hide the page (and the old passcode screen) until we know you are logged in.
  const st=document.createElement('style');
  st.textContent=`#lockScreen{display:none!important}
  html.auth-pending body>*:not(#authGate){visibility:hidden}
  #authGate{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:1.5rem;background:#0b0f1a;font-family:'Inter',-apple-system,sans-serif;color:#f1f4fa}
  #authGate .box{max-width:370px;width:100%;background:linear-gradient(160deg,#161d2e,#1c2436);border:1px solid #2f3b57;border-radius:22px;padding:2.2rem 2rem;text-align:center;box-shadow:0 30px 80px rgba(0,0,0,.6)}
  #authGate .ic{width:60px;height:60px;border-radius:16px;background:linear-gradient(135deg,#5b8cff,#7c5bff);display:flex;align-items:center;justify-content:center;font-size:26px;margin:0 auto 1.2rem}
  #authGate h2{font-size:19px;font-weight:700;margin-bottom:.4rem}
  #authGate p{font-size:13px;color:#9aa4bd;margin-bottom:1.3rem;line-height:1.5}
  #authGate input{width:100%;padding:.85rem 1rem;border-radius:12px;background:#121826;border:1px solid #252d40;color:#f1f4fa;font-family:inherit;font-size:15px;margin-bottom:.6rem;box-sizing:border-box}
  #authGate input:focus{outline:none;border-color:#5b8cff}
  #authGate button{width:100%;padding:.85rem;border-radius:12px;border:none;background:linear-gradient(135deg,#5b8cff,#7c5bff);color:#fff;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer;margin-top:.2rem}
  #authGate button.link{background:none;color:#9aa4bd;font-weight:500;font-size:12.5px;margin-top:.8rem;text-decoration:underline}
  #authGate .err{font-size:12.5px;color:#ff5b9c;min-height:16px;margin:.2rem 0 .5rem}
  #authGate .ok{color:#28d9b0}
  #authOut{position:fixed;right:16px;bottom:16px;z-index:50;background:#161d2e;border:1px solid #2f3b57;color:#9aa4bd;padding:8px 13px;border-radius:11px;font:600 12px Inter,sans-serif;cursor:pointer}
  #authOut:hover{color:#f1f4fa}`;
  document.head.appendChild(st);
  document.documentElement.classList.add('auth-pending');

  function loadLib(){
    // Wait for the page's own supabase-js tag (usually at the end of <body>); load it only if the page has none.
    return new Promise(r=>{ if(document.readyState!=='loading') r(); else document.addEventListener('DOMContentLoaded',r); }).then(()=>{
    if(window.supabase) return;
    return new Promise((res,rej)=>{ const s=document.createElement('script'); s.src='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'; s.onload=res; s.onerror=rej; document.head.appendChild(s); });
    });
  }
  function ready(fn){ if(document.body) fn(); else document.addEventListener('DOMContentLoaded',fn); }

  function showGate(client){
    ready(()=>{
      if(document.getElementById('authGate')) return;
      const g=document.createElement('div'); g.id='authGate';
      g.innerHTML=`<div class="box"><div class="ic">🔒</div><h2>Leticia · Progress</h2><p>Sign in to open your pages.</p>
        <form id="authForm"><input type="email" id="authEmail" placeholder="email" autocomplete="username" required>
        <input type="password" id="authPass" placeholder="password" autocomplete="current-password">
        <div class="err" id="authErr"></div><button type="submit">Sign in</button></form>
        <button class="link" id="authMagic" type="button">Email me a sign-in link instead</button></div>`;
      document.body.appendChild(g);
      const err=g.querySelector('#authErr');
      g.querySelector('#authForm').addEventListener('submit',async e=>{
        e.preventDefault(); err.className='err'; err.textContent='Signing in…';
        const email=g.querySelector('#authEmail').value.trim(), password=g.querySelector('#authPass').value;
        if(!password){ err.textContent='Type your password, or use the sign-in link.'; return; }
        const {error}=await client.auth.signInWithPassword({email,password});
        if(error){ err.textContent='Wrong email or password.'; return; }
        location.reload(); // reload so the page loads your data with the new session
      });
      g.querySelector('#authMagic').addEventListener('click',async()=>{
        const email=g.querySelector('#authEmail').value.trim();
        if(!email){ err.className='err'; err.textContent='Type your email first.'; return; }
        const {error}=await client.auth.signInWithOtp({email,options:{shouldCreateUser:false,emailRedirectTo:location.href.split('#')[0]}});
        err.className= error?'err':'err ok';
        err.textContent= error ? 'Could not send the link: '+error.message : 'Link sent — open it from your email on this device.';
      });
      setTimeout(()=>g.querySelector('#authEmail').focus(),50);
    });
  }
  function showSignOut(client){
    ready(()=>{
      if(document.getElementById('authOut')) return;
      const b=document.createElement('button'); b.id='authOut'; b.textContent='Sign out';
      b.onclick=async()=>{ await client.auth.signOut(); location.reload(); };
      document.body.appendChild(b);
    });
  }

  loadLib().then(async()=>{
    const client=window.supabase.createClient(SB_URL,SB_KEY);
    window.sbAuthClient=client;
    const {data}=await client.auth.getSession();
    if(data && data.session){
      document.documentElement.classList.remove('auth-pending');
      showSignOut(client);
    }else{
      showGate(client);
    }
    client.auth.onAuthStateChange((ev)=>{ if(ev==='SIGNED_OUT') location.reload(); });
  }).catch(e=>{
    console.warn('auth: could not load Supabase',e);
    ready(()=>{ document.documentElement.classList.remove('auth-pending'); });
  });
})();
