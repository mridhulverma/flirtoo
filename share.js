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
    if(S.shareLink!==S.link){KINDS.forEach(k=>S[k]=[]);S.shadow={};S.cursor='1970-01-01T00:00:00Z';S.shareLink=S.link;S.first=1;S.pphoto='';S.pmood='';S.priv=false;S.privAt=0;S.privSent=0;delete S.seen}
    if(S.privAt&&S.privSent!==S.privAt){
      const row={link:S.link,kind:'mode',id:parseInt(S.uid.slice(0,8),16)+2},data={on:!!S.priv,at:S.privAt};
      await ok(db.from('items').upsert({...row,data},{ignoreDuplicates:true}));await ok(db.from('items').update({data}).match(row));S.privSent=data.at;
    }
    purge();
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
        else await ok(db.from('items').update({data:JSON.parse(now)}).match(row).not('data','is',null));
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
      if(r.kind==='mood'){const v=r.data?.mood||'';if(r.author!==S.uid&&S.pmood!==v){S.pmood=v;changed=true}continue}
      if(r.kind==='mode'){if(r.data&&r.data.at>(S.privAt||0)){setPrivate(r.data.on,r.data.at);S.privSent=r.data.at;changed=true}continue}
      if(!KINDS.includes(r.kind))continue;
      const key=r.kind+':'+r.id,list=S[r.kind],i=list.findIndex(o=>o.id===r.id);
      if(!r.data){if(i>=0){list.splice(i,1);changed=true}delete S.shadow[key];continue}
      const json=pack(r.data);
      if(S.shadow[key]===json)continue;
      if(i>=0&&pack(list[i])!==S.shadow[key])continue; // I just edited it, mine is sent next
      const mine=r.author===S.uid,o={...r.data,id:r.id};
      if(r.kind==='msgs'){o.me=i>=0?list[i].me:mine?1:0;if(o.love&&!mine&&i<0&&!S.first)loved=true}
      if(r.kind==='pix')o.who=mine?'You':S.partner;
      if(r.kind==='notes')o.who=mine?S.name:S.partner;
      if(i>=0)list[i]=o;else list.push(o);
      S.shadow[key]=json;changed=true;
    }
    if(rows.length<100)S.first=0;
    if(purge()){changed=true;again=true}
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
const speaker='<path d="M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6"/>';
Object.assign(ICONS,{Speaker:speaker});
const person=size=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4.5"/><path d="M3.5 21a8.5 7 0 0 1 17 0z"/></svg>';
const red='#d92d3a',hang=()=>{tell('end');finish()};
const clock=ms=>{const s=Math.floor(ms/1000);return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
function makeUI(video){
  const v=document.createElement('div');
  v.style.cssText='position:fixed;inset:0;z-index:99;box-sizing:border-box;overflow:auto;padding:calc(48px + env(safe-area-inset-top,0px)) 16px calc(24px + env(safe-area-inset-bottom,0px));background:linear-gradient(165deg,#FFD9E4 0%,#E6DBFF 50%,#FFE4CC 100%);color:#1C1820;font-family:Inter,DM Sans,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center';
  v.innerHTML='<video data-remote autoplay playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0"></video>'
    +'<div data-pip style="position:relative;flex:none;align-self:flex-end;width:96px;height:132px;box-sizing:border-box;border-radius:16px;border:3px solid #fff;overflow:hidden;box-shadow:0 6px 18px rgba(60,30,80,.2);background:#EADFE5;display:flex;align-items:center;justify-content:center;font-size:14px;color:#5A5260">You<video data-local autoplay playsinline muted style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transform:scaleX(-1);opacity:0"></video></div>'
    +'<div data-av style="position:relative;flex:none;border-radius:50%;background:#C2385A;color:#fff;display:flex;align-items:center;justify-content:center"></div>'
    +'<div data-head style="position:relative;text-align:center;border-radius:20px"><h1 style="margin:0;font-size:30px"></h1><p role="status" style="margin:8px 0 0;font-size:16px;color:#4A4250"></p></div>'
    +'<div data-mid style="flex:1;min-height:0;display:none;flex-direction:column;align-items:center;justify-content:center;color:#7A6472">'+person(220)+'<p style="margin:8px 0 0;font-size:14px"></p></div>'
    +'<div data-bar style="position:relative;flex:none;margin-top:auto;display:flex;gap:12px;justify-content:center"></div>';
  for(const k of ['remote','local','pip','av','head','mid','bar'])v[k]=v.querySelector('[data-'+k+']');
  document.body.append(v);
  // show each video only once it has a picture, so Android never draws its play icon
  for(const e of [v.remote,v.local]){e.poster='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';e.onresize=()=>{if(!video||!e.videoWidth)return;e.style.opacity=1;if(e===v.remote){v.mid.style.visibility='hidden';v.head.style.background='rgba(255,255,255,.75)';v.head.style.padding='8px 20px'}}}
  return v;
}
function control(label,color,fn){
  const b=document.createElement('button');b.type='button';
  b.style.cssText='width:52px;height:52px;margin:0 6px;padding:0;border-radius:50%;border:0;display:flex;align-items:center;justify-content:center;cursor:pointer;background:'+(color||'rgba(28,24,32,.08)')+';color:'+(color?'#fff':'#1C1820');
  b.innerHTML=icon(ICONS[label]);b.setAttribute('aria-label',label);b.onclick=fn;return b;
}
const pill=(...buttons)=>{const p=document.createElement('div');p.style.cssText='box-sizing:border-box;padding:10px 8px;border-radius:32px;background:rgba(255,255,255,.4);border:1.5px solid rgba(255,255,255,.95);box-shadow:0 8px 28px rgba(60,30,80,.18);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);display:flex';p.append(...buttons);return p};
// mic and camera buttons read the real track state, so a redraw never resets them
function toggle(kind,off,on_){
  const track=()=>call?.stream?.getTracks().find(t=>t.kind===kind),t=track(),muted=t&&!t.enabled;
  const b=control(muted?on_:off,muted?'#1C1820':'',()=>{const x=track();if(!x)return;x.enabled=!x.enabled;if(kind==='video')call.ui.local.style.visibility=x.enabled?'visible':'hidden';callUI(call.text)});
  if(!t)b.style.opacity=.45;return b;
}
function callUI(text){
  const c=call,v=c.ui||(c.ui=makeUI(c.video)),incoming=!c.out&&!c.accepted,live=c.video&&!!c.since;
  c.text=text;
  v.pip.style.display=c.video&&!incoming?'flex':'none';
  v.pip.style.order=live?2:0;v.head.style.order=1;v.mid.style.order=3;v.bar.style.order=4;v.av.style.order=0;
  v.mid.style.display=live?'flex':'none';
  v.mid.lastElementChild.textContent=S.partner+'’s video';
  v.av.style.display=live?'none':'flex';
  const size=c.video?119:80;
  v.av.style.width=v.av.style.height=size+'px';
  v.av.style.marginTop=c.video&&!incoming?'40px':'120px';
  if(S.pphoto){v.av.textContent='';v.av.style.background='url('+S.pphoto+') center/cover'}else v.av.innerHTML=person('62%');
  v.head.style.marginTop=live?'0':'28px';
  v.head.style.marginBottom=live?'12px':'0';
  v.head.firstElementChild.style.fontSize=live?'24px':'30px';
  v.head.firstElementChild.textContent=S.partner;v.head.lastElementChild.textContent=text;
  if(incoming){v.bar.replaceChildren(pill(control('Decline',red,hang)),pill(control('Accept','#1F7A45',answer)));return}
  const second=c.video?toggle('video','Camera off','Camera on'):control('Speaker','',()=>say('Speaker switching is not available yet.'));
  v.bar.replaceChildren(pill(toggle('audio','Mute','Unmute'),second),pill(control('End',red,hang)));
}
function live_(){
  const c=call;if(c.since)return;
  c.since=Date.now();callUI('00:00');
  c.tick=setInterval(()=>{c.text=c.ui.head.lastElementChild.textContent=clock(Date.now()-c.since)},1000);
}
function finish(msg){
  const c=call;if(!c)return;call=null;
  clearInterval(c.timer);clearInterval(c.tick);c.pc?.close();c.stream?.getTracks().forEach(t=>t.stop());c.ui?.remove();
  if(msg)say(msg);
}
function failCall(e){console.warn(e);if(!call)return;tell('end');finish(e.name==='NotAllowedError'?'Allow microphone and camera access.':'Call failed.')}

async function media(){
  const c=call,stream=await navigator.mediaDevices.getUserMedia({audio:true,video:c.video?{facingMode:'user'}:false});
  if(call!==c){stream.getTracks().forEach(t=>t.stop());return false}
  c.stream=stream;const{remote,local}=c.ui;
  if(c.video)local.srcObject=stream;
  const pc=c.pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  stream.getTracks().forEach(t=>pc.addTrack(t,stream));
  pc.ontrack=e=>remote.srcObject=e.streams[0];
  pc.onicecandidate=e=>{if(e.candidate&&call===c)tell('ice',{ice:e.candidate.toJSON()})};
  pc.onconnectionstatechange=()=>{
    if(call!==c)return;
    if(pc.connectionState==='connected'){clearTimeout(c.timer);live_()}
    if(pc.connectionState==='failed'){tell('end');finish('Could not connect on this network.')}
  };
  return true;
}
async function startCall(video){
  if(call)return;
  if(!room)return say('Connect with your partner first.');
  const c=call={id:newId(),video,out:true,queue:[]};
  callUI('Calling…');
  try{if(!await media())return}catch(e){return failCall(e)}
  callUI('Calling…');
  const ring=()=>tell('ring');ring();
  const t0=Date.now();
  c.timer=setInterval(()=>{if(Date.now()-t0>45000){tell('end');finish('No answer.')}else if(!c.accepted)ring()},2000);
}
async function answer(){
  const c=call;c.accepted=true;clearTimeout(c.timer);
  callUI('Connecting…');
  try{
    if(!await media())return;
    if(!c.since)callUI('Connecting…');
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
      call={id:m.id,video:m.video,queue:[]};return answer();
    }
    call={id:m.id,video:m.video,queue:[]};
    callUI('Incoming '+(m.video?'video':'voice')+' call');
    call.timer=setTimeout(()=>finish('Missed call.'),45000);
    navigator.vibrate?.([400,200,400]);return;
  }
  const c=call;if(!c||m.id!==c.id)return;
  if(m.type==='end')return finish('Call ended.');
  if(m.type==='accept'&&c.out&&!c.accepted){
    c.accepted=true;callUI('Connecting…');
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
// Step 5: hold a chat message for reactions and actions
const EMOJIS=['❤️','😂','😮','😢','😡','👍'],LISTS=[['When we meet','meet'],['Future list','future'],['Goals','goal']];
const MORE_EMOJIS='🥰 😘 😍 🤗 😊 😉 😁 🤣 😅 😭 🥺 😔 😴 🤔 🙄 😳 😱 🤯 😎 🥳 😋 🤤 😏 😬 🙏 👏 🙌 👎 👌 🤝 💪 🫶 💋 💕 💔 💯 🔥 ✨ 🎉 🌹 ☕ 🍕'.split(' ');
let replyTo=null,editing=null;
const myReact=()=>'r_'+(S.uid||'me');
const current=m=>S.msgs.find(x=>m.id&&x.id===m.id)||m; // sync may have replaced the object
const msgText=m=>!m?'Message unsent':m.voice?'🎤 Voice note':m.img?'📷 Photo':m.t;
const chatList=()=>find(document.getElementById('app'),'div','Today')?.parentNode;
// redraw the chat without losing the scroll position or half-typed text
function keepChat(clear){
  const top=chatList()?.scrollTop,text=$('[aria-label=Message]')?.value;
  redo();
  const i=$('[aria-label=Message]');if(i&&text&&!clear)i.value=text;
  setTimeout(()=>{const b=chatList();if(b&&top!==undefined)b.scrollTop=top});
}
function react(m,emoji){
  m=current(m);const k=myReact();
  if(m[k]===emoji)delete m[k];else m[k]=emoji;
  keepChat();share();
}
function copyText(t){
  const old=()=>{const a=document.createElement('textarea');a.value=t;document.body.append(a);a.select();const done=document.execCommand('copy');a.remove();say(done?'Copied':'Could not copy.')};
  navigator.clipboard?navigator.clipboard.writeText(t).then(()=>say('Copied'),old):old();
}
async function forward(t){
  const native=window.Capacitor?.Plugins?.Share;
  try{
    if(native)await native.share({text:t});
    else if(navigator.share)await navigator.share({text:t});
    else copyText(t);
  }catch(e){console.warn(e)} // closing the share sheet also lands here
}
function addToPlan(t,c,name){
  if(S.plans.some(p=>p.c===c&&p.t===t))return say('Already in '+name+'.');
  S.plans.push({id:Date.now(),c,t,d:'',done:0});
  keepChat();share();say('Added to '+name);
}
function startReply(m){
  m=current(m);if(!m.id){m.id=newId();save()}
  const input=$('[aria-label=Message]');if(!input)return;
  if(editing)input.value='';
  replyTo=m.id;editing=null;
  showChatContext(input);
  input.focus({preventScroll:true});
}
function startEdit(m){
  m=current(m);if(!m.id){m.id=newId();save()}
  editing=m.id;replyTo=null;keepChat();
  const i=$('[aria-label=Message]');if(i){i.value=m.t;i.focus()}
}
function unsend(m){
  sheet('Unsend this message?','It will be removed for both of you.',[['Unsend',()=>{
    const x=current(m);S.msgs=S.msgs.filter(o=>o!==x);
    if(replyTo===x.id)replyTo=null;
    const wasEditing=editing===x.id;if(wasEditing)editing=null;
    keepChat(wasEditing);share();
  },1]]);
}
function hideForMe(m){
  m=current(m);if(!m.id){m.id=newId()}
  (S.hidden||(S.hidden=[])).push(m.id);keepChat();share();
}
function sendMsg(){
  const i=$('[aria-label=Message]'),t=i?.value.trim();if(!t)return;
  if(editing){
    const m=S.msgs.find(x=>x.id===editing);editing=null;
    if(m&&m.t!==t){m.t=t;m.edited=1}
    keepChat(true);
  }else{
    const msg={t,me:1,at:now()};
    if(replyTo){msg.reply=replyTo;msg.replyMine=S.msgs.find(x=>x.id===replyTo)?.me?1:0;msg.by=S.uid||'me';replyTo=null}
    S.msgs.push(msg);redo();
  }
  share();
}
const PATHS={
  Reply:'<path d="M9 7L4 12l5 5M4 12h9a7 7 0 0 1 7 7"/>',
  Edit:'<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  Forward:'<path d="M3 4h18l-9 17-2-8zM10 13l11-9"/>',
  Copy:'<rect x="9" y="8" width="11" height="13" rx="3"/><path d="M15 4H8a3 3 0 0 0-3 3v9"/>',
  'Delete for you':'<path d="M4 7h16M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  Unsend:'<circle cx="12" cy="12" r="9"/><path d="M9 8l-3 3 3 3M6 11h8a3 3 0 0 1 0 6h-2"/>',
  More:'<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  Back:'<path d="M15 5l-7 7 7 7"/>',
  list:'<path d="M12 5v14M5 12h14"/>'
};
const svg=n=>'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+PATHS[n]+'</svg>';
function msgMenu(m,el){
  if(document.getElementById('msgmenu'))return;
  const o=document.createElement('div'),wrap=document.createElement('div'),bar=document.createElement('div'),menu=document.createElement('div');
  const text=m.voice||m.img||m.call?'':m.t,mine=!!m.me,dark='background:#17131b;color:#fff;';
  o.id='msgmenu';
  o.style.cssText='position:fixed;inset:0;z-index:28;background:rgba(29,20,31,.72);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font:15px DM Sans,sans-serif';
  wrap.style.cssText='position:absolute;left:max(12px,calc(50% - 200px));right:max(12px,calc(50% - 200px));display:flex;flex-direction:column;gap:10px;max-height:calc(100% - 24px);overflow:auto;align-items:'+(mine?'flex-end':'flex-start');
  bar.style.cssText=dark+'flex:none;box-sizing:border-box;width:100%;max-width:360px;display:flex;flex-wrap:wrap;justify-content:space-between;padding:6px 8px;border-radius:30px';
  menu.style.cssText=dark+'flex:none;min-width:210px;padding:8px 0;border-radius:22px;display:flex;flex-direction:column';
  const close=()=>{o.remove();removeEventListener('hashchange',close)};
  const emoji=(label,fn,aria)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('aria-label',aria);b.style.cssText='width:44px;height:44px;padding:0;border:0;border-radius:50%;background:none;color:#fff;font-size:27px;cursor:pointer';if(m[myReact()]===label)b.style.background='rgba(255,255,255,.2)';b.onclick=fn;return b};
  const pickEmoji=em=>emoji(em,()=>{close();react(m,em)},'React '+em);
  bar.append(...EMOJIS.map(pickEmoji),emoji('＋',()=>{bar.replaceChildren(...MORE_EMOJIS.map(pickEmoji));bar.style.justifyContent='flex-start';menu.style.display='none';copy.style.display='none';place_()},'More reactions'));
  const item=(label,fn,icon=label,red)=>{const b=document.createElement('button');b.type='button';b.innerHTML=svg(icon)+'<span></span>';b.lastChild.textContent=label;b.style.cssText='display:flex;align-items:center;gap:14px;min-height:46px;padding:0 18px;border:0;background:none;font:700 15px DM Sans,sans-serif;text-align:left;cursor:pointer;color:'+(red?'#ff6b7a':'#fff');b.onclick=fn;return b};
  const act=(label,fn,red)=>item(label,()=>{close();fn()},label,red);
  const when=document.createElement('div');when.textContent=m.at+(m.edited?' · Edited':'');when.style.cssText='font-size:12px;color:#a99fae;padding:4px 18px';
  const main=()=>{
    const items=[when,act('Reply',()=>startReply(m))];
    if(mine&&text&&!m.love)items.push(act('Edit',()=>startEdit(m)));
    if(text)items.push(act('Forward',()=>forward(text)),act('Copy',()=>copyText(text)));
    items.push(act('Delete for you',()=>hideForMe(m)));
    if(mine&&!m.call)items.push(act('Unsend',()=>unsend(m),true));
    if(text)items.push(item('More  ›',()=>{menu.replaceChildren(item('Back',main),...LISTS.map(([name,c])=>item('Add to '+name,()=>{close();addToPlan(text,c,name)},'list')));place_()},'More'));
    menu.replaceChildren(...items);
    if(o.isConnected)place_();
  };
  // a copy of the held message stays visible between the reactions and the menu
  const copy=el.cloneNode(true);
  copy.style.cssText+=';flex:none;margin:0;max-height:28vh;overflow:hidden;pointer-events:none;align-self:'+(mine?'flex-end':'flex-start');
  const cancel=document.createElement('button');cancel.textContent='Cancel';cancel.style.display='none';cancel.onclick=close; // for the phone Back button
  const anchor=el.getBoundingClientRect().top;
  function place_(){const room_=innerHeight-wrap.offsetHeight-12;wrap.style.top=Math.max(12,Math.min(anchor-bar.offsetHeight-10,room_))+'px'}
  let outside=false; // ignore the finger lifting after the long press
  o.onpointerdown=e=>outside=e.target===o||e.target===wrap;
  o.onclick=e=>{if(outside&&(e.target===o||e.target===wrap))close()};
  main();wrap.append(bar,copy,menu);o.append(wrap,cancel);document.body.append(o);place_();addEventListener('hashchange',close);
  o.animate([{opacity:0},{opacity:1}],{duration:160});
}
function holdMsg(el,m){
  let press=null,skipClick=false;
  el.style.userSelect=el.style.webkitUserSelect='none';el.style.webkitTouchCallout='none';
  el.style.position='relative';el.style.overflowWrap='anywhere';
  const image=$('img',el);if(image)image.draggable=false;
  el.addEventListener('pointerdown',e=>{
    // The page's swipe-back gesture only owns presses outside message bubbles.
    e.stopPropagation();
    if(!e.isPrimary||press)return;
    skipClick=false;
    if(e.button||e.target.closest('button,a,input'))return;
    // Capture on the original child so a tap on a quote still jumps to its source.
    e.target.setPointerCapture(e.pointerId);
    const p=press={id:e.pointerId,x:e.clientX,y:e.clientY,
      limit:Math.min(52,Math.max(26,innerWidth-e.clientX-6))};
    // Wait for release before opening actions. Even a long hold can become a reply.
    p.timer=setTimeout(()=>{
      if(!el.isConnected)return;
      p.held=true;el.style.boxShadow='0 0 0 3px rgba(201,47,79,.22)';
      navigator.vibrate?.(20);
    },450);
  });
  el.addEventListener('pointermove',e=>{
    const p=press;if(!p||e.pointerId!==p.id)return;
    const dx=e.clientX-p.x,dy=Math.abs(e.clientY-p.y);
    if(!p.arrow){
      if(Math.hypot(dx,dy)<10)return;
      clearTimeout(p.timer);el.style.boxShadow='';skipClick=true;
      if(dx<dy*1.3){press=null;return} // leave vertical scrolling to the browser
      const a=p.arrow=document.createElement('span');
      a.setAttribute('aria-hidden','true');a.innerHTML=svg('Reply');
      a.style.cssText='position:absolute;left:-42px;top:50%;margin-top:-17px;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;pointer-events:none';
      el.append(a);
    }
    const progress=Math.max(0,Math.min(1,dx/p.limit)),ready=progress===1;
    const shift=progress*p.limit+Math.min(14,Math.max(0,dx-p.limit)*.2);
    el.style.transform='translateX('+shift+'px)';
    p.arrow.style.opacity=progress;
    p.arrow.style.transform='scale('+(.65+.35*progress)+')';
    p.arrow.style.background=ready?'#c92f4f':'#fdecef';
    p.arrow.style.color=ready?'#fff':'#c92f4f';
    if(ready&&!p.ready)navigator.vibrate?.(12);
    p.ready=ready;
  });
  function finish(e){
    const p=press;if(!p||e.pointerId!==p.id)return;
    press=null;clearTimeout(p.timer);el.style.boxShadow='';
    if(p.arrow){
      p.arrow.remove();
      const transform=el.style.transform;el.style.transform='';
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
        el.animate([{transform},{transform:'none'}],{duration:160,easing:'ease-out'});
    }
    if(e.type!=='pointerup'||!el.isConnected)return;
    if(p.arrow){
      if(p.ready&&e.clientX-p.x>=p.limit)startReply(m);
    }else if(p.held){
      skipClick=true;msgMenu(current(m),el);
    }
  }
  ['pointerup','pointercancel','lostpointercapture'].forEach(n=>el.addEventListener(n,finish));
  el.addEventListener('contextmenu',e=>{
    e.preventDefault();
    if(!press&&e.pointerType!=='touch'&&!e.target.closest('button'))msgMenu(current(m),el);
  });
  el.addEventListener('click',e=>{
    if(skipClick&&e.detail){skipClick=false;e.preventDefault();e.stopImmediatePropagation()}
  },true);
}
const chatWithVoice=B.Chat;
B.Chat=r=>{
  chatWithVoice(r);
  const box=find(r,'div','Today').parentNode,hidden=S.hidden||[],rows=S.msgs.map((m,i)=>box.children[i+1]);
  box.style.overflowX='hidden';
  S.msgs.forEach((m,i)=>{
    const e=rows[i];if(!e)return;
    if(hidden.includes(m.id)){e.style.display='none';return}
    if(m.edited)e.lastElementChild.textContent='Edited · '+m.at;
    if(m.reply){
      const at=S.msgs.findIndex(x=>x.id===m.reply),orig=S.msgs[at],gone=!orig||hidden.includes(m.reply);
      const q=document.createElement('div'),who=document.createElement('b'),line=document.createElement('div');
      const mineQuoted=orig?orig.me:(m.me?m.replyMine:1-m.replyMine);
      who.textContent=m.me?(mineQuoted?'You replied to yourself':'You replied to '+S.partner):(mineQuoted?'Replied to you':S.partner+' replied to themselves');
      line.textContent=gone&&orig?'Message deleted':msgText(orig);
      who.style.cssText='display:block;font-size:11px';line.style.cssText='overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
      q.style.cssText='margin-bottom:6px;padding:5px 9px;border-radius:10px;background:rgba(127,90,120,.18);font-size:13px';
      q.append(who,line);e.prepend(q);
      if(!gone)q.onclick=()=>{rows[at]?.scrollIntoView({block:'center',behavior:'smooth'});rows[at]?.animate([{filter:'brightness(.7)'},{filter:'none'}],{duration:900})};
    }
    holdMsg(e,m);
    const all=Object.keys(m).filter(k=>k.startsWith('r_')).map(k=>m[k]);
    if(!all.length)return;
    const chip=document.createElement('span');
    chip.textContent=[...new Set(all)].join('')+(all.length>1?' '+all.length:'');
    chip.style.cssText='position:absolute;bottom:-12px;'+(m.me?'right':'left')+':10px;padding:1px 7px;border-radius:12px;background:#fff;color:#2e2030;border:1px solid #f0e0de;font-size:13px;line-height:20px;white-space:nowrap';
    e.style.position='relative';e.style.marginBottom='12px';e.append(chip);
  });
  // sending also handles replies and edits
  const input=$('[aria-label=Message]',r),old=$('[aria-label=Send]',r),send=old.cloneNode(true);
  old.replaceWith(send);on(send,sendMsg);input.onkeydown=e=>e.key==='Enter'&&sendMsg();
  showChatContext(input);
};
// Change the reply preview without rebuilding the list, losing a draft or stopping audio.
function showChatContext(input){
  const previous=input.parentNode.previousElementSibling;
  if(previous?.hasAttribute('data-chat-context'))previous.remove();
  const target=S.msgs.find(x=>x.id===(editing||replyTo));
  if(!target){editing=replyTo=null;return}
  const bar=document.createElement('div'),label=document.createElement('div'),x=document.createElement('button');
  bar.dataset.chatContext='';label.setAttribute('role','status');
  bar.style.cssText='display:flex;align-items:center;gap:8px;padding:6px 6px 6px 14px;border-radius:16px;background:#fdecef;font-size:13px';
  label.style.cssText='flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
  label.textContent=editing?'Editing message':'Replying to '+(target.me?'yourself':S.partner)+': '+msgText(target);
  x.type='button';x.textContent='✕';x.setAttribute('aria-label',editing?'Cancel edit':'Cancel reply');x.style.cssText='width:32px;height:32px;border:0;border-radius:50%;background:#fff;color:#c92f4f';
  on(x,()=>{if(editing)input.value='';editing=replyTo=null;bar.remove()});
  bar.append(label,x);input.parentNode.before(bar);
}
addEventListener('hashchange',()=>{if(location.hash!=='#Chat')editing=replyTo=null});
if(location.hash==='#Chat')draw();

// Private mode: shared by both phones, its messages are deleted when it is switched off
function purge(){
  if(S.priv)return false;
  const n=S.msgs.length;S.msgs=S.msgs.filter(m=>!m.secret);return n!==S.msgs.length;
}
const secure=()=>window.SecureScreen?.set(!!(S.priv&&S.in));
function setPrivate(on,at){
  if(on&&!S.priv)S.privFrom=newId();
  S.priv=!!on;S.privAt=at;purge();secure();save();
}
setInterval(secure,1000);
function togglePrivate(){
  const flip=on=>{setPrivate(on,Math.max(Date.now(),(S.privAt||0)+1));draw();share()};
  S.priv?sheet('Switch to normal mode?','Private chat and photos will be deleted on both phones.',[['Delete and switch',()=>flip(false),1]]):flip(true);
}
const chatBeforePrivate=B.Chat;
B.Chat=r=>{
  chatBeforePrivate(r);
  const box=find(r,'div','Today').parentNode;
  if(S.priv){
    const note=document.createElement('div');note.textContent='🔒 Private mode. These messages are deleted when you switch to normal mode.';
    note.style.cssText='align-self:center;text-align:center;background:#35123A;color:#fff;border-radius:14px;padding:8px 14px;font-size:13px';
    box.append(note);
  }
};
