// Step 1: real accounts and partner pairing (Supabase)
const ready=SUPABASE_URL.startsWith('https://'),db=ready?supabase.createClient(SUPABASE_URL,SUPABASE_KEY):null;
let link={state:'none'};
const fail=e=>say(e.message||'Check your internet connection.');
const guard=fn=>async()=>{if(!db)return say('Add your Supabase keys in config.js.');try{await fn()}catch(e){fail(e)}};
const ok=async q=>{const{data,error}=await q;if(error)throw error;return data};
const blank=()=>Object.assign(fresh(),{name:'',partner:'Partner',mail:'',city:'',pts:0,pix:[],plans:[],dates:[],notes:[],msgs:[]});
let busy=false;
async function sync(move){
  if(!db||busy)return;busy=true;
  try{
    const{session}=await ok(db.auth.getSession());
    if(!session){if(S.in||S.uid){S=blank();save();go('Login')}return}
    const u=session.user;
    if(S.uid!==u.id){S=blank();S.uid=u.id}
    const s=await ok(db.rpc('my_status'));if(!s)return;
    const before=JSON.stringify([link,S.in]);link=s;
    Object.assign(S,{mail:u.email,name:s.name,city:s.city,code:s.code,partner:s.partner||'Partner',pcity:s.pcity||'',link:s.link,pcoords:s.plat!=null?[s.plat,s.plon]:null,since:s.since,in:s.state==='paired'?1:0});save();
    const h=location.hash.slice(1),outside=['','Login','Signup','Invite','Waiting'].includes(h);
    const want=s.state==='paired'?'Main':['incoming','waiting'].includes(s.state)?'Waiting':'Invite';
    if(s.state==='paired'?outside:move||h!==want&&!(h==='Invite'&&s.state==='waiting'))go(want);
    else if(before!==JSON.stringify([link,S.in]))draw();
  }catch(e){if(move)fail(e)}finally{busy=false}
}
const logout=guard(async()=>{await ok(db.auth.signOut());S=blank();save();go('Login')});
B.Login=r=>{on(find(r,'a','Log in'),guard(async()=>{const v=need(r);if(!v)return;await ok(db.auth.signInWithPassword({email:v[0],password:v[1]}));await sync(true)}));on(find(r,'button','Continue with Google'),()=>say('Google login is not set up yet.'))};
B.Signup=r=>on(find(r,'a','Create account'),guard(async()=>{const v=need(r);if(!v)return;if(v[2].length<8)return say('Use at least 8 characters.');const d=await ok(db.auth.signUp({email:v[1],password:v[2],options:{data:{name:v[0]}}}));if(!d.session)return say('Turn off "Confirm email" in Supabase.');await sync(true)}));
B.Forgot=r=>on(find(r,'a','Send code'),()=>say('Password reset needs email setup (a later step).'));
B.Invite=r=>{
  const w=document.createTreeWalker(r,NodeFilter.SHOW_TEXT);let t;
  while(t=w.nextNode()){if(t.textContent.includes('flirtoo.app/'))t.textContent='';else t.textContent=t.textContent.replace('NK7P4Q',S.code||'……')}
  const msg=()=>'Connect with me on Flirtoo. My code: '+S.code;
  const copy=()=>{navigator.clipboard?.writeText(S.code).catch(()=>{});say('Code: '+S.code)};
  on(find(r,'button','Copy code'),copy);
  on(find(r,'button','Share invite link'),()=>navigator.share?navigator.share({text:msg()}).catch(()=>{}):copy());
  on(find(r,'a','Connect'),guard(async()=>{await ok(db.rpc('request_link',{c:$('input',r).value.trim()}));await sync(true)}));
  const out=document.createElement('button');out.textContent='Log out';out.style.cssText='min-height:48px;border:0;background:none;color:#8f1f37;font:700 15px DM Sans,sans-serif';on(out,logout);r.append(out)};
B.Waiting=r=>{const s=shell('Connect','Invite'),answer=v=>guard(async()=>{await ok(db.rpc('answer_link',{ok:v}));await sync(true)});
  if(link.state==='incoming'){s.text(link.partner+' wants to connect. Approve only if you know this person.');s.button('Approve',answer(true));s.button('Decline',answer(false))}
  else{s.text('Waiting for '+(link.partner||'your partner')+' to approve.');s.button('Cancel request',guard(async()=>{await ok(db.rpc('unlink'));await sync(true)}))}
  r.replaceChildren(...s.r.children)};
const profile=B.Profile;B.Profile=r=>{profile(r);on(find(r,'a','Log out'),logout)};
for(const n of ['EditProfile','EditInfo']){const old=B[n];B[n]=r=>{old(r);find(r,'a','Save changes').addEventListener('click',guard(async()=>{await ok(db.from('profiles').update({name:S.name,city:S.city}).eq('id',S.uid))}))}}
B.Disconnect=r=>on(find(r,'a','Yes, disconnect'),guard(async()=>{await ok(db.rpc('unlink'));S=Object.assign(blank(),{uid:S.uid});save();await sync(true)}));
B.DeleteAccount=r=>on(find(r,'a','Delete my account'),guard(async()=>{const v=need(r);if(!v)return;await ok(db.auth.signInWithPassword({email:S.mail,password:v[0]}));await ok(db.rpc('delete_me'));await db.auth.signOut({scope:'local'});S=blank();save();go('Login')}));
window.cloudPassword=p=>guard(async()=>{await ok(db.auth.updateUser({password:p}));say('Password saved.');go('Privacy')})();
if(!S.uid){S=blank();save()}
draw();sync(true);setInterval(()=>{if(!document.hidden)sync()},5000);

// Pull down on the home page to refresh.
(()=>{
  const LIMIT=70;
  const spin=document.createElement('div');
  spin.style.cssText='position:fixed;left:50%;width:28px;height:28px;margin-left:-14px;z-index:50;pointer-events:none;opacity:0';
  spin.innerHTML='<svg width="28" height="28" viewBox="-12 -12 24 24" stroke="#c92f4f" stroke-width="2.4" stroke-linecap="round">'+
    [0,1,2,3,4,5,6,7].map(i=>`<line y1="-5" y2="-10" transform="rotate(${i*45})" opacity="${(i+1)/8}"/>`).join('')+'</svg>';
  document.body.append(spin);
  document.documentElement.style.overscrollBehaviorY=document.body.style.overscrollBehaviorY='none';

  let x=0,y=0,dist=0,tracking=false,loading=false,offset=0,frame=0;
  const spokes=spin.querySelectorAll('line');
  const header=()=>[...document.querySelectorAll('#app h1')].find(h=>h.textContent.trim()==='Flirtoo')?.parentElement;
  function move(d,smooth){
    cancelAnimationFrame(frame);offset=d;
    const h=header();if(!h)return spin.style.opacity=0;
    for(let el=h.nextElementSibling;el;el=el.nextElementSibling){
      el.style.transition=smooth?'transform .45s cubic-bezier(.22,1,.36,1)':'none';
      el.style.willChange=d?'transform':'';
      el.style.transform=d?`translate3d(0,${d}px,0)`:'';
    }
    spin.style.top=h.getBoundingClientRect().bottom+12+'px';
    spin.style.transition=smooth?'opacity .3s ease,transform .3s ease':'none';
    spin.style.opacity=d?Math.min(d/30,1):0;
    spin.style.transform=`scale(${d?.6+.4*Math.min(d/LIMIT,1):.6})`;
    spokes.forEach((l,i)=>l.style.visibility=loading||i<d/LIMIT*8?'visible':'hidden');
  }

  addEventListener('touchstart',e=>{
    tracking=!loading&&e.touches.length===1&&scrollY<=0&&!!e.target.closest('#app')&&!!header();
    if(tracking){x=e.touches[0].clientX;y=e.touches[0].clientY;dist=0}
  },{passive:true});

  addEventListener('touchmove',e=>{
    if(!tracking)return;
    const dx=e.touches[0].clientX-x,dy=e.touches[0].clientY-y;
    if(!dist&&(dy<=0||Math.abs(dx)>dy)){if(Math.abs(dx)>8||dy<-8)tracking=false;return}
    e.preventDefault();
    const before=dist;
    dist=Math.max(.1,130*(1-Math.exp(-Math.max(dy,0)/230))); // rubber band: harder the further you pull
    if(before<LIMIT&&dist>=LIMIT)navigator.vibrate?.(10);
    cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>move(dist));
  },{passive:false});

  async function end(e){
    if(!tracking)return;tracking=false;
    if(e.type==='touchcancel'||dist<LIMIT)return move(0,true);
    loading=true;move(LIMIT,true);
    const turn=spin.firstChild.animate([{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}],{duration:800,iterations:Infinity,easing:'steps(8)'});
    try{
      if(!navigator.onLine)say('Check your internet connection.');
      else await Promise.race([
        sync(true),
        new Promise(r=>setTimeout(r,8000))
      ]);
      await new Promise(r=>setTimeout(r,600));
    }finally{
      turn.cancel();loading=false;move(0,true);
    }
  }
  // If the page is redrawn while refreshing, keep the new content where the old one was.
  new MutationObserver(()=>{if(offset)move(offset)}).observe(document.getElementById('app'),{childList:true,subtree:true});
  addEventListener('touchend',end);
  addEventListener('touchcancel',end);
})();
