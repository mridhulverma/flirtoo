// Step 2: everything the couple shares
const KINDS=['msgs','pix','plans','dates','notes'],LOCAL=['id','me','who','time'];
const pack=o=>JSON.stringify(Object.keys(o).filter(k=>!LOCAL.includes(k)).sort().reduce((a,k)=>(a[k]=o[k],a),{}));
const newId=()=>Date.now()*100+Math.floor(Math.random()*100);
const ago=id=>{const m=Math.floor((Date.now()-id)/6e4);return m<1?'Just now':m<60?m+'m ago':m<1440?Math.floor(m/60)+'h ago':Math.floor(m/1440)+'d ago'};
let syncing=false,again=false,sentPlace='',live=null,liveLink=null;
// Live updates: Supabase tells this phone as soon as shared data changes
function listen(){
  const want=db&&S.in&&S.link?S.link:null;
  if(want===liveLink)return;
  if(live){db.removeChannel(live);live=null}
  liveLink=want;
  if(want)live=db.channel('couple-'+want)
    .on('postgres_changes',{event:'*',schema:'public',table:'items',filter:'link=eq.'+want},()=>share())
    .subscribe(status=>{if(status==='SUBSCRIBED')share()});
}
function points(){
  const days={};
  S.msgs.filter(m=>m.love||m.t==='♥ You sent love').forEach(m=>{const k=m.me+new Date(m.id/100).toDateString();days[k]=Math.min(5,(days[k]||0)+1)});
  S.pts=Object.values(days).reduce((a,n)=>a+n*2,0)+S.pix.length*5+S.notes.length*10+S.plans.filter(p=>p.paid).length*20;
}
async function share(){
  listen();
  if(!db||!S.in||!S.link)return;
  if(syncing){again=true;return}
  syncing=true;
  try{
    if(S.shareLink!==S.link){KINDS.forEach(k=>S[k]=[]);S.shadow={};S.cursor='1970-01-01T00:00:00Z';S.shareLink=S.link;S.first=1;S.pphoto='';delete S.seen}
    // send my changes
    for(const kind of KINDS){
      const here=new Set();
      for(const o of S[kind]){
        if(o.call)continue;
        if(!o.id)o.id=newId();
        if(o.t==='♥ You sent love')Object.assign(o,{love:1,t:'♥ Sent love'});
        const key=kind+':'+o.id,now=pack(o),was=S.shadow[key];here.add(key);
        if(was===now)continue;
        const row={link:S.link,kind,id:o.id};
        if(was===undefined)await ok(db.from('items').upsert({...row,data:JSON.parse(now)},{ignoreDuplicates:true}));
        else await ok(db.from('items').update({data:JSON.parse(now)}).match(row));
        S.shadow[key]=now;
      }
      for(const key of Object.keys(S.shadow))if(key.startsWith(kind+':')&&!here.has(key)){
        await ok(db.from('items').update({data:null}).match({link:S.link,kind,id:+key.split(':')[1]}));delete S.shadow[key];
      }
    }
    // get partner's changes (10 s overlap so nothing is missed)
    const from=new Date(Math.max(0,Date.parse(S.cursor)-1e4)).toISOString();
    const rows=await ok(db.from('items').select('*').eq('link',S.link).gt('updated',from).order('updated').limit(100));
    let changed=false,loved=false;
    for(const r of rows){
      S.cursor=r.updated;
      if(r.kind==='avatar'){const p=r.data?.img||'';if(r.author!==S.uid&&S.pphoto!==p){S.pphoto=p;changed=true}else if(r.author===S.uid&&!S.photo&&p){S.photo=p;changed=true}continue}
      if(!KINDS.includes(r.kind))continue;
      const key=r.kind+':'+r.id,list=S[r.kind],i=list.findIndex(o=>o.id===r.id);
      if(!r.data){if(i>=0){list.splice(i,1);changed=true}delete S.shadow[key];continue}
      const json=pack(r.data);
      if(S.shadow[key]===json)continue;
      if(i>=0&&pack(list[i])!==S.shadow[key])continue; // I just edited it, mine is sent next
      const mine=r.author===S.uid,o={...r.data,id:r.id};
      if(r.kind==='msgs'){o.me=mine?1:0;if(o.love&&!mine&&i<0&&!S.first)loved=true}
      if(r.kind==='pix')o.who=mine?'You':S.partner;
      if(r.kind==='notes')o.who=mine?S.name:S.partner;
      if(i>=0)list[i]=o;else list.push(o);
      S.shadow[key]=json;changed=true;
    }
    if(rows.length<100)S.first=0;
    KINDS.forEach(k=>S[k].sort((a,b)=>['pix','notes'].includes(k)?b.id-a.id:a.id-b.id));
    S.pix.forEach(p=>p.time=ago(p.id));
    points();save();
    if(loved){hearts();say(S.partner+' sent you love ♥')}
    const page=location.hash.slice(1);
    if(changed&&['Main','Snaps','Chat','Plans','Dates','Notes','Profile'].includes(page)){
      const a=$('[aria-label=Message]'),text=a?.value,focus=a&&document.activeElement===a;
      draw();
      const b=$('[aria-label=Message]');if(b&&text){b.value=text}if(b&&focus)b.focus();
    }
  }catch(e){console.warn(e)}finally{syncing=false;if(again){again=false;share()}}
}
async function place(){
  if(!db||!S.in)return;
  const c=S.set['Share my location']&&S.coords?S.coords.map(n=>Math.round(n*100)/100):[null,null];
  const v=JSON.stringify([c,S.city]);if(v===sentPlace)return;
  try{await ok(db.from('profiles').update({lat:c[0],lon:c[1],city:S.city}).eq('id',S.uid));sentPlace=v}catch(e){console.warn(e)}
}
setInterval(()=>{if(!document.hidden){share();place()}},3000);
// send right after a tap or Enter, and catch up when the app is reopened
document.addEventListener('click',()=>setTimeout(share,0));
document.addEventListener('keydown',e=>{if(e.key==='Enter')setTimeout(share,0)});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)share()});

// Step 3: voice and video calls (WebRTC; Supabase Realtime carries the ringing)
let room=null,roomLink=null,call=null;
function joinRoom(){
  const want=db&&S.in&&S.link?S.link:null;
  if(want===roomLink)return;
  if(call)finish();
  if(room){db.removeChannel(room);room=null}
  roomLink=want;if(!want)return;
  db.realtime.setAuth().then(()=>{
    if(roomLink!==want)return;
    room=db.channel('call-'+want,{config:{private:true}});
    room.on('broadcast',{event:'call'},m=>hear(m.payload).catch(failCall)).subscribe((s,e)=>{if(e)console.warn(s,e)});
  });
}
const tell=(type,more)=>room&&call&&room.send({type:'broadcast',event:'call',payload:{type,id:call.id,video:call.video,...more}});

const icon=d=>'<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+d+'</svg>';
const phone='<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.7 2.8a2 2 0 0 1-.5 2L8.1 9.9a16 16 0 0 0 6 6l1.4-1.2a2 2 0 0 1 2-.5l2.8.7a2 2 0 0 1 1.7 2z"/>';
const mic='<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/>',cam='<rect x="2" y="6" width="14" height="12" rx="3"/><path d="m16 11 6-4v10l-6-4"/>',slash='<path d="M3 3l18 18"/>';
const ICONS={Mute:mic,Unmute:mic+slash,'Camera off':cam,'Camera on':cam+slash,End:'<g transform="rotate(135 12 12)">'+phone+'</g>',Decline:'<g transform="rotate(135 12 12)">'+phone+'</g>',Accept:phone};
const glass='border:1px solid rgba(255,255,255,.3);backdrop-filter:blur(18px) saturate(160%);-webkit-backdrop-filter:blur(18px) saturate(160%);';
const face_=(b,label)=>{b.innerHTML=icon(ICONS[label]);b.setAttribute('aria-label',label);b.nextSibling.textContent=label};
function callUI(text,buttons){
  let v=call.ui;
  if(!v){
    v=call.ui=document.createElement('div');
    v.style.cssText='position:fixed;inset:0;z-index:99;background:linear-gradient(165deg,#8f1f37,#2b1a24 70%);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:48px 16px 32px;font:700 16px DM Sans,sans-serif';
    v.innerHTML='<video autoplay playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0"></video><video autoplay playsinline muted style="position:absolute;right:14px;top:130px;width:28%;border-radius:18px;border:2px solid rgba(255,255,255,.5);box-shadow:0 8px 24px rgba(0,0,0,.4);transform:scaleX(-1);opacity:0"></video><div style="position:relative;text-align:center;padding:10px 28px;border-radius:26px;background:rgba(0,0,0,.2);'+glass+'"><div style="font-size:26px"></div><div style="font-size:14px;opacity:.85"></div></div><div style="position:absolute;top:38%;width:128px;height:128px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:54px;background:rgba(255,255,255,.15);'+glass+'"></div><div style="position:relative;display:flex;gap:22px;justify-content:center;padding:14px 22px;border-radius:36px;background:rgba(255,255,255,.12);box-shadow:0 8px 32px rgba(0,0,0,.3);'+glass+'"></div>';
    document.body.append(v);
    // show each video only once it has a picture, so Android never draws its play icon
    for(const e of [v.children[0],v.children[1]]){e.poster='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';const vid=call.video;e.onresize=()=>{if(vid&&e.videoWidth){e.style.opacity=1;if(e===v.children[0])v.children[3].hidden=true,v.children[3].style.display='none'}}}
  }
  const[,,head,av,bar]=v.children;
  head.children[0].textContent=S.partner;head.children[1].textContent=text;
  if(S.pphoto){av.textContent='';av.style.background='url('+S.pphoto+') center/cover'}else av.textContent=(S.partner[0]||'?').toUpperCase();
  bar.replaceChildren(...buttons.map(([label,fn,color])=>{const w=document.createElement('div'),b=document.createElement('button'),t=document.createElement('span');w.style.cssText='display:flex;flex-direction:column;align-items:center;gap:6px;font-size:12px';b.style.cssText='width:62px;height:62px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;'+glass+'background:'+(color?color+'cc':'rgba(255,255,255,.18)');w.append(b,t);face_(b,label);b.onclick=()=>fn(b);return w}));
}
const red='#d62839',hang=()=>{tell('end');finish()};
function live_(text){
  const toggle=(kind,off,on_)=>b=>{const t=call.stream.getTracks().find(t=>t.kind===kind);t.enabled=!t.enabled;face_(b,t.enabled?off:on_)};
  callUI(text,[['Mute',toggle('audio','Mute','Unmute')],...(call.video?[['Camera off',toggle('video','Camera off','Camera on')]]:[]),['End',hang,red]]);
}
function finish(msg){
  const c=call;if(!c)return;call=null;
  clearInterval(c.timer);c.pc?.close();c.stream?.getTracks().forEach(t=>t.stop());c.ui?.remove();
  if(msg)say(msg);
}
function failCall(e){console.warn(e);if(!call)return;tell('end');finish(e.name==='NotAllowedError'?'Allow microphone and camera access.':'Call failed.')}

async function media(){
  const c=call,stream=await navigator.mediaDevices.getUserMedia({audio:true,video:c.video?{facingMode:'user'}:false});
  if(call!==c){stream.getTracks().forEach(t=>t.stop());return false}
  c.stream=stream;const[remote,local]=c.ui.children;
  if(c.video)local.srcObject=stream;
  const pc=c.pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  stream.getTracks().forEach(t=>pc.addTrack(t,stream));
  pc.ontrack=e=>remote.srcObject=e.streams[0];
  pc.onicecandidate=e=>{if(e.candidate&&call===c)tell('ice',{ice:e.candidate.toJSON()})};
  pc.onconnectionstatechange=()=>{
    if(call!==c)return;
    if(pc.connectionState==='connected'){clearTimeout(c.timer);live_('Connected')}
    if(pc.connectionState==='failed'){tell('end');finish('Could not connect on this network.')}
  };
  return true;
}
async function startCall(video){
  if(call)return;
  if(!room)return say('Connect with your partner first.');
  const c=call={id:newId(),video,out:true,queue:[]};
  callUI('Calling…',[['End',hang,red]]);
  try{if(!await media())return}catch(e){return failCall(e)}
  const ring=()=>tell('ring');ring();
  const t0=Date.now();
  c.timer=setInterval(()=>{if(Date.now()-t0>45000){tell('end');finish('No answer.')}else if(!c.accepted)ring()},2000);
}
async function answer(){
  const c=call;c.accepted=true;clearTimeout(c.timer);
  callUI('Connecting…',[['End',hang,red]]);
  try{
    if(!await media())return;
    live_('Connecting…');
    c.timer=setTimeout(()=>{tell('end');finish('Could not connect.')},30000);
    tell('accept');
  }catch(e){failCall(e)}
}
async function hear(m){
  if(m.type==='ring'){
    if(call?.id===m.id)return;
    if(call){ // busy, or both called at the same moment
      if(call.out&&!call.accepted&&m.id<call.id){finish()}
      else{if(!call.out||call.accepted)room.send({type:'broadcast',event:'call',payload:{type:'end',id:m.id}});return}
      call={id:m.id,video:m.video,queue:[]};callUI('Connecting…',[]);return answer();
    }
    call={id:m.id,video:m.video,queue:[]};
    callUI('Incoming '+(m.video?'video':'voice')+' call',[['Decline',hang,red],['Accept',answer,'#1f9d55']]);
    call.timer=setTimeout(()=>finish('Missed call.'),45000);
    navigator.vibrate?.([400,200,400]);return;
  }
  const c=call;if(!c||m.id!==c.id)return;
  if(m.type==='end')return finish('Call ended.');
  if(m.type==='accept'&&c.out&&!c.accepted){
    c.accepted=true;live_('Connecting…');
    await c.pc.setLocalDescription(await c.pc.createOffer());
    tell('sdp',{sdp:c.pc.localDescription.toJSON()});
  }
  if(m.type==='sdp'&&c.pc){
    await c.pc.setRemoteDescription(m.sdp);
    for(const i of c.queue.splice(0))await c.pc.addIceCandidate(i);
    if(m.sdp.type==='offer'){await c.pc.setLocalDescription(await c.pc.createAnswer());tell('sdp',{sdp:c.pc.localDescription.toJSON()})}
  }
  if(m.type==='ice'){if(c.pc?.remoteDescription)await c.pc.addIceCandidate(m.ice);else c.queue.push(m.ice)}
}
// the app's Call buttons now place real calls
callScreen=video=>{setTimeout(()=>{location.replace('#Chat');startCall(video)});return document.createElement('div')};
setInterval(joinRoom,1000);

// Step 4: fit the screen, partner photo, online status, unread count, voice notes
const vp=document.querySelector('meta[name=viewport]');if(vp)vp.content='width=390,viewport-fit=cover';
let seenAt=0,rec=null,sentPhoto='';
const hearCall=hear;
hear=async m=>{
  if(m.type!=='here'&&m.type!=='away')return hearCall(m);
  seenAt=m.type==='here'?Date.now():0;status_();
};
const online=()=>Date.now()-seenAt<12000;
function status_(){const e=document.getElementById('pstat');if(e)e.textContent=online()?'Online':'Offline'}
const beat=()=>{if(room&&room.state==='joined')room.send({type:'broadcast',event:'call',payload:{type:document.hidden?'away':'here'}})};
setInterval(beat,4000);document.addEventListener('visibilitychange',beat);

function badge(){
  if(!S.in)return;
  const top=S.msgs.reduce((a,m)=>Math.max(a,m.id||0),0);
  if(S.seen===undefined||location.hash==='#Chat'&&!document.hidden){if(S.seen!==top){S.seen=top;save()}}
  const n=S.msgs.filter(m=>!m.me&&m.id>S.seen).length,a=document.querySelector('[aria-label=Chat]');if(!a)return;
  let b=a.querySelector('.unread');
  if(!n){b?.remove();return}
  if(!b){b=document.createElement('span');b.className='unread';b.style.cssText='position:absolute;top:2px;right:6px;min-width:20px;height:20px;border-radius:10px;background:#d62839;color:#fff;font:700 12px/20px DM Sans,sans-serif;text-align:center';a.style.position='relative';a.append(b)}
  const t=n>99?'99+':String(n);if(b.textContent!==t)b.textContent=t;
}

async function photo(){
  if(!db||!S.in||!S.link||!S.photo)return;
  const v=S.link+':'+S.photo.length+S.photo.slice(-40);if(v===sentPhoto)return;sentPhoto=v;
  const row={link:S.link,kind:'avatar',id:parseInt(S.uid.slice(0,8),16)},data={img:S.photo};
  try{await ok(db.from('items').upsert({...row,data},{ignoreDuplicates:true}));await ok(db.from('items').update({data}).match(row))}
  catch(e){sentPhoto='';console.warn(e)}
}
setInterval(()=>{badge();status_();photo()},1000);
setInterval(()=>{if(!document.hidden)place()},1000);

const MIC='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const PLAY='<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',PAUSE='<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
let playing=null;
function voiceNote(m){
  const w=document.createElement('div'),b=document.createElement('button'),wave=document.createElement('div'),time=document.createElement('span'),a=new Audio(m.voice);
  w.style.cssText='display:flex;align-items:center;gap:10px;width:230px;box-sizing:border-box;padding:8px 14px 8px 8px;border-radius:30px;background:linear-gradient(135deg,#c92f4f,#e8607d);color:#fff';
  b.type='button';b.style.cssText='width:40px;height:40px;flex-shrink:0;border:0;border-radius:50%;background:#fff;color:#c92f4f;display:flex;align-items:center;justify-content:center';
  wave.style.cssText='flex:1;display:flex;align-items:center;justify-content:space-between;height:30px';
  let seed=Math.floor(m.id/100)%9973;
  for(let i=0;i<24;i++){seed=(seed*73+41)%9973;const s=document.createElement('i');s.style.cssText='width:3px;border-radius:2px;background:#fff;opacity:.45;height:'+(6+seed%22)+'px';wave.append(s)}
  time.style.cssText='font:700 12px DM Sans,sans-serif;min-width:28px';
  const clock=n=>isFinite(n)?Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0'):'0:00';
  const show=()=>{const on_=!a.paused,p=a.currentTime/a.duration||0;b.innerHTML=on_?PAUSE:PLAY;b.setAttribute('aria-label',on_?'Pause voice note':'Play voice note');[...wave.children].forEach((s,i)=>s.style.opacity=i/24<p&&isFinite(a.duration)?1:.45);time.textContent=clock(on_?a.currentTime:a.duration)};
  // recorded audio often reports no length until it has been scanned once
  a.onloadedmetadata=()=>{if(a.duration===Infinity){a.ontimeupdate=()=>{a.ontimeupdate=show;a.currentTime=0;show()};a.currentTime=1e9}else show()};
  a.ontimeupdate=a.onplay=a.onpause=a.ondurationchange=show;a.onended=()=>{a.currentTime=0;show()};
  b.onclick=()=>{if(a.paused){playing?.pause();playing=a;a.play().catch(()=>say('Could not play this voice note.'))}else a.pause()};
  addEventListener('hashchange',()=>a.pause(),{once:true});
  show();w.append(b,wave,time);return w;
}
let starting=false;
async function record(){
  if(rec||starting)return;starting=true;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true}),parts=[];
    const row=$('[aria-label=Send]')?.parentNode;
    if(!row||location.hash!=='#Chat'){stream.getTracks().forEach(t=>t.stop());return}
    const r=new MediaRecorder(stream,{audioBitsPerSecond:24000});
    // the recording bar sits exactly over the message box
    const box=row.getBoundingClientRect(),o=document.createElement('div');
    o.style.cssText=`position:fixed;left:${box.left}px;top:${box.top+box.height/2-28}px;width:${box.width}px;height:56px;z-index:20;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:6px;border-radius:28px;background:linear-gradient(135deg,#2f7fe0,#4a9cf5);color:#fff;box-shadow:0 6px 18px rgba(47,127,224,.4)`;
    const round='width:44px;height:44px;flex-shrink:0;border:0;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;';
    o.innerHTML=`<button type="button" aria-label="Delete recording" style="${round}color:#6b6b76"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button><canvas width="360" height="72" style="flex:1;min-width:0;height:36px"></canvas><span style="font:700 14px DM Sans,sans-serif">0:00</span><button type="button" aria-label="Send voice note" style="${round}color:#2f7fe0"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3 20l18-8L3 4v6l11 2-11 2z"/></svg></button>`;
    document.body.append(o);
    const[bin,ok]=o.querySelectorAll('button'),c=o.querySelector('canvas'),g=c.getContext('2d'),time=o.querySelector('span');
    // live waveform from the microphone
    const ac=new AudioContext(),an=ac.createAnalyser(),data=new Uint8Array(512),levels=Array(45).fill(0),t0=Date.now();
    an.fftSize=512;ac.createMediaStreamSource(stream).connect(an);ac.resume();
    const tick=setInterval(()=>{
      an.getByteTimeDomainData(data);
      levels.push(Math.min(1,Math.sqrt(data.reduce((n,v)=>n+(v-128)**2,0)/data.length)/40));levels.shift();
      g.clearRect(0,0,c.width,c.height);g.fillStyle='#fff';
      levels.forEach((l,i)=>{const h=6+l*64;g.fillRect(i*8+2,(c.height-h)/2,4,h)});
      const sec=Math.floor((Date.now()-t0)/1000);time.textContent='0:'+String(Math.min(30,sec)).padStart(2,'0');
      if(sec>=30)stop(true);
    },100);
    let send=false;
    const stop=yes=>{if(r.state!=='recording')return;send=yes;r.stop()},leave=()=>stop(false);
    bin.onclick=()=>stop(false);ok.onclick=()=>stop(true);addEventListener('hashchange',leave);
    r.ondataavailable=e=>parts.push(e.data);
    r.onstop=()=>{
      clearInterval(tick);ac.close();stream.getTracks().forEach(t=>t.stop());o.remove();removeEventListener('hashchange',leave);rec=null;
      if(!send)return;
      const f=new FileReader();
      f.onload=()=>{S.msgs.push({id:newId(),voice:f.result,t:'🎤 Voice note',me:1,at:now()});redo();share()};
      f.readAsDataURL(new Blob(parts,{type:r.mimeType}));
    };
    rec=r;r.start();
  }catch(e){console.warn(e);say('Allow microphone access.')}
  finally{starting=false}
}

const chat=B.Chat;
B.Chat=r=>{
  chat(r);
  const h=$('h1',r),state=h.nextElementSibling,av=h.parentNode.previousElementSibling;
  state.id='pstat';state.textContent=online()?'Online':'Offline';
  if(S.pphoto){av.textContent='';av.style.background='url('+S.pphoto+') center/cover';av.style.flexShrink='0'}
  else av.textContent=(S.partner[0]||'?').toUpperCase();
  const box=find(r,'div','Today').parentNode;
  S.msgs.forEach((m,i)=>{
    const e=box.children[i+1];if(!m.voice||!e)return;
    e.replaceChildren(voiceNote(m),e.lastElementChild);
    e.style.background='none';e.style.border='0';e.style.boxShadow='none';e.style.padding='0';
  });
  const mic=document.createElement('button');mic.type='button';mic.setAttribute('aria-label','Voice note');mic.innerHTML=MIC;
  mic.style.cssText='width:44px;height:44px;flex-shrink:0;border:0;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#fde8ea;color:#c92f4f';
  on(mic,record);$('[aria-label=Send]',r).before(mic);
};
if(location.hash==='#Chat')draw();
