// Phone back button (Android APK). In a browser, the normal Back button already works.
const HOME=['Main','Login','Invite'];
let trail=[];
function track(){
  const page=location.hash.slice(1)||(S.in?'Main':'Login');
  const at=trail.indexOf(page);
  if(HOME.includes(page))trail=[page];          // a home page starts a new trail
  else if(at>=0)trail=trail.slice(0,at+1);      // returning to an earlier page
  else trail.push(page);                        // opening a new page
}
addEventListener('hashchange',track);
track();

// Closes the top popup. Returns true if a popup was open.
function closePopup(){
  const menu=document.querySelector('nav details[open]');
  if(menu){menu.open=false;return true}
  const open=[...document.body.children]
    .map(el=>({el,style:getComputedStyle(el)}))
    .filter(x=>x.el.id!=='app'&&x.el.id!=='toast'&&x.style.position==='fixed'&&x.style.pointerEvents!=='none')
    .sort((a,b)=>(+a.style.zIndex||0)-(+b.style.zIndex||0));
  if(!open.length)return false;
  const button=[...open.pop().el.querySelectorAll('button')].find(b=>
    ['Cancel','Not now'].includes(b.textContent.trim())||b.getAttribute('aria-label')==='Delete recording');
  button?.click();
  return true;
}

function goBack(){
  if(typeof call!=='undefined'&&call)return;    // never cut a call by accident
  if(closePopup())return;
  const home=S.in?'Main':'Login';
  if(trail.length>1){trail.pop();go(trail[trail.length-1])}
  else if(HOME.includes(trail[0]))window.Capacitor.Plugins.App.minimizeApp();
  else go(home);
}
window.Capacitor?.Plugins?.App?.addListener('backButton',goBack);
