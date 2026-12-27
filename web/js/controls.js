const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const disabled = () => reduced.matches || document.documentElement.classList.contains('no-anim');

// Same damped spring as the download page, delegated for dynamically rendered controls.
(() => {
  const selector = '.btn,.icon-btn,.play-btn,.chip,.menu-item,.side-link,#tabbar a,.pref-grid a,.palette-grid button,.news-link';
  const props = ['--press-sx','--press-sy','--press-tx','--press-ty','--press-glint','--press-px','--press-py'];
  const rest = [1,1,0,0,0];
  const springs = new Map();
  let active, raf, previous;
  function reset(s) {
    s.el.classList.remove('spring-active','spring-relative');
    props.forEach(p => s.el.style.removeProperty(p));
    springs.delete(s.el);
  }
  function stop() {
    active=null;
    if(disabled()) document.querySelectorAll('.nav-glass').forEach(el=>el.getAnimations?.().forEach(a=>a.cancel()));
    springs.forEach(reset);
    cancelAnimationFrame(raf);
    raf=0;
  }
  function step(now) {
    const dt=Math.max(0,Math.min(.032,(now-previous)/1000));
    previous=now;
    let moving=false;
    for(const s of springs.values()) {
      if(!s.el.isConnected){reset(s);continue}
      let settled=true;
      for(let i=0;i<5;i++){
        const goal=s.goal[i];
        for(let n=0;n<4;n++){
          s.speed[i]+=((goal-s.x[i])*420-s.speed[i]*24)*dt/4;
          s.x[i]+=s.speed[i]*dt/4;
        }
        if(Math.abs(goal-s.x[i])>.001 || Math.abs(s.speed[i])>.018) settled=false;
        s.el.style.setProperty(props[i], s.x[i].toFixed(4)+(i===2||i===3?'px':''));
      }
      if(!settled) moving=true;
      else if(s!==active) reset(s);
    }
    raf=moving?requestAnimationFrame(step):0;
  }
  function wake(){
    if(!raf){previous=performance.now();raf=requestAnimationFrame(step)}
  }
  function follow(e) {
    if(!active || e.pointerId!==active.id)return;
    const {el,rect:r,x0,y0}=active;
    const dx=Math.tanh((e.clientX-x0)/78),dy=Math.tanh((e.clientY-y0)/78);
    const base=1+Math.min(.14,10/r.width);
    active.goal=[base+.055*Math.abs(dx)-.035*Math.abs(dy),base+.06*Math.abs(dy)-.07*Math.abs(dx),dx*9,dy*6,.83];
    const percent=n=>Math.min(100,Math.max(0,n*100))+'%';
    el.style.setProperty('--press-px',percent((e.clientX-r.left)/r.width));
    el.style.setProperty('--press-py',percent((e.clientY-r.top)/r.height));
    wake();
  }
  function release(e){
    if(!active || active.id!==e.pointerId)return;
    // A short tap can finish before the first frame.
    if(e.type==='pointerup' && active.x[0]<1.015){
      active.speed[0]=active.speed[1]=(active.goal[0]-1)*32;
      active.speed[4]=21;
    }
    active.goal=rest;
    active=null;
    wake();
  }
  document.addEventListener('pointerdown', e=>{
    const el=e.target.closest(selector);
    if(!el || disabled() || !e.isPrimary || e.button!==0 || el.matches(':disabled,[aria-disabled=true]'))return;
    if(active)release({pointerId:active.id});
    active=springs.get(el)||{el,x:rest.slice(),speed:rest.map(()=>0)};
    Object.assign(active,{rect:el.getBoundingClientRect(),id:e.pointerId,x0:e.clientX,y0:e.clientY});
    springs.set(el,active);
    if(getComputedStyle(el).position==='static')el.classList.add('spring-relative');
    el.classList.add('spring-active');
    follow(e);
  },{passive:true});
  window.addEventListener('pointermove',follow,{passive:true});
  for(const name of ['pointerup','pointercancel']) window.addEventListener(name,release,true);
  window.addEventListener('blur',stop);
  window.addEventListener('pagehide',stop);
  document.addEventListener('visibilitychange',stop);
  reduced.addEventListener?.('change',stop);
  new MutationObserver(()=>{if(disabled())stop()}).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
})();

function placeGlass(nav, animate) {
  const selected = nav.querySelector('a.active');
  let glass = nav.querySelector('.nav-glass');
  if (!selected || !nav.offsetWidth) {
    glass?.remove();
    return;
  }
  const vertical = nav.id === 'side-nav';
  const x = selected.offsetLeft + (vertical ? 0 : 4);
  const y = selected.offsetTop + (vertical ? 0 : 4);
  const width = selected.offsetWidth - (vertical ? 0 : 8);
  const height = selected.offsetHeight - (vertical ? 0 : 8);
  if (!glass) {
    glass = document.createElement('span');
    glass.className = 'nav-glass';
    glass.setAttribute('aria-hidden','true');
    nav.append(glass);
    animate = false;
  }
  const target = 'translate('+x+'px, '+y+'px)';
  if (glass.style.transform === target && glass.offsetWidth === width && glass.offsetHeight === height) return;
  // Read the in-flight position so rapid taps redirect the same bubble.
  const from = getComputedStyle(glass).transform;
  glass.getAnimations?.().forEach(a=>a.cancel());
  Object.assign(glass.style,{width:width+'px',height:height+'px',transform:target});
  if (!animate || disabled() || !glass.animate || from==='none') return;
  const start = new DOMMatrixReadOnly(from);
  const distance = vertical ? y-start.m42 : x-start.m41;
  const span = vertical ? height : width;
  const travel = Math.min(3,Math.abs(distance)/span);
  const duration = 430 + travel*32;
  // Sample a damped step. Stretch peaks at maximum speed, then recoils on arrival.
  const frames = Array.from({length:33},(_,i)=>{
    const t = i/32, decay = Math.exp(-7*t);
    const progress = 1-decay*(Math.cos(6*t)+7/6*Math.sin(6*t));
    const stretch = decay*Math.sin(6*t)*(.68+.14*travel);
    const sx = 1+(start.a-1)*decay+stretch*(vertical ? -.16 : 1);
    const sy = 1+(start.d-1)*decay+stretch*(vertical ? 1 : -.34);
    const dx = start.m41+(x-start.m41)*progress;
    const dy = start.m42+(y-start.m42)*progress;
    // The reflection trails the leading edge and reverses with the direction.
    const shine = Math.min(1,t*1.6);
    return {
      transform:i===32 ? target : 'translate('+dx+'px,'+dy+'px) scale('+sx+','+sy+')',
      backgroundPosition:(distance>0 ? 100*shine : 100*(1-shine))+'% 50%'
    };
  });
  glass.animate(frames,{duration,easing:'linear'});

}

export function updateNavigation(key) {
  const bar = document.getElementById('tabbar');
  const tabs = [...bar.querySelectorAll('a')];
  const exact = key==='library/playlists' && tabs.some(a=>a.dataset.tab==='lists') ? 'lists' : key.split('/')[0];
  for (const a of tabs) a.classList.toggle('active',a.dataset.tab===exact);
  for (const nav of [bar,document.getElementById('side-nav')]) {
    for(const a of nav.querySelectorAll('a')){
      if(a.classList.contains('active'))a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    }
    placeGlass(nav,true);
  }
}
const resize = new ResizeObserver(entries=>entries.forEach(entry=>placeGlass(entry.target,false)));
for(const id of ['tabbar','side-nav'])resize.observe(document.getElementById(id));
