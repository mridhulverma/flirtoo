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
    if(S.shareLink!==S.link){KINDS.forEach(k=>S[k]=[]);S.shadow={};S.cursor='1970-01-01T00:00:00Z';S.shareLink=S.link;S.first=1}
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
    if(changed&&['Main','Snaps','Chat','Plans','Dates','Notes'].includes(page)){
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
