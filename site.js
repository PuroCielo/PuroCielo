/* Только лендинг. Тема сайта хранится отдельно от настроек плеера. */
(function () {
  var root = document.documentElement;
  // Enable :active feedback in touch Safari without intercepting scrolling.
  document.addEventListener('touchstart', function () {}, { passive: true });
  var systemTheme = matchMedia('(prefers-color-scheme: dark)');
  var themeButton = document.getElementById('theme-toggle');
  var chosenTheme = '';
  var transitionSequence = 0;
  var activeTransition = null;
  var reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  try { chosenTheme = localStorage.getItem('puro.site.theme') || ''; } catch (_) {}
  if (chosenTheme !== 'light' && chosenTheme !== 'dark') chosenTheme = '';

  // Один переход на страницу: быстрые нажатия сохраняют и язык, и выбранную тему.
  window.PuroSiteTransition = function (update, effect) {
    var sequence = ++transitionSequence;
    if (activeTransition) {
      activeTransition.commit();
      if (activeTransition.transition) activeTransition.transition.skipTransition();
      if (activeTransition.animation) activeTransition.animation.cancel();
      if (activeTransition.cover) activeTransition.cover.remove();
      if (activeTransition.lineAnimation) activeTransition.lineAnimation.cancel();
      if (activeTransition.line) activeTransition.line.remove();
      activeTransition = null;
    }
    root.classList.remove('site-transition', 'theme-reveal', 'language-reveal', 'theme-collapse');
    var committed = false;
    function commit() { if (!committed) { committed = true; update(); } }
    if (!effect || reducedMotion.matches) { commit(); return; }
    root.style.setProperty('--site-transition-from', effect.from);
    root.classList.toggle('theme-collapse', !!effect.collapse);
    root.classList.add('site-transition', effect.kind === 'theme' ? 'theme-reveal' : 'language-reveal');
    var state = { commit: commit };
    activeTransition = state;
    function finish() {
      if (sequence !== transitionSequence) return;
      if (state.animation) state.animation.cancel();
      if (state.cover) state.cover.remove();
      if (state.lineAnimation) state.lineAnimation.cancel();
      if (state.line) state.line.remove();
      activeTransition = null;
      root.classList.remove('site-transition', 'theme-reveal', 'language-reveal', 'theme-collapse');
    }
    var timing = { duration: effect.duration || 650, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'both' };
    if (typeof document.startViewTransition === 'function') {
      try {
        if (effect.kind === 'language') {
          state.line = document.createElement('div');
          state.line.className = 'language-sweep';
          state.line.setAttribute('aria-hidden', 'true');
          state.line.style.left = (effect.reverse ? innerWidth - 1 : -1) + 'px';
          document.body.appendChild(state.line);
        }
        var transition = document.startViewTransition(commit);
        state.transition = transition;
        transition.ready.then(function () {
          if (sequence !== transitionSequence) return;
          state.animation = root.animate({ clipPath: [effect.from, effect.to] }, {
            duration: timing.duration, easing: timing.easing, fill: timing.fill,
            pseudoElement: effect.collapse ? '::view-transition-old(root)' : '::view-transition-new(root)',
          });
          if (state.line) {
            var edges = ['translateX(-1px)', 'translateX(' + (innerWidth - 1) + 'px)'];
            if (effect.reverse) edges.reverse();
            state.lineAnimation = root.animate({ transform: edges }, {
              duration: timing.duration, easing: timing.easing, fill: timing.fill,
              pseudoElement: '::view-transition-group(language-sweep)',
            });
            state.animation.startTime = document.timeline.currentTime;
            state.lineAnimation.startTime = state.animation.startTime;
          }
        }).catch(function () { if (sequence === transitionSequence) commit(); });
        transition.finished.then(finish, finish);
      } catch (_) { commit(); finish(); }
      return;
    }
    // Старые браузеры: язык меняется сразу, у темы остаётся запасной цветовой эффект.
    if (effect.kind !== 'theme') { commit(); finish(); return; }
    var cover = document.createElement('div');
    cover.className = 'theme-cover';
    cover.setAttribute('aria-hidden', 'true');
    cover.style.backgroundColor = effect.color;
    document.body.appendChild(cover);
    state.cover = cover;
    if (typeof cover.animate !== 'function') { commit(); finish(); return; }
    if (effect.collapse) commit();
    var wave = cover.animate({ clipPath: [effect.from, effect.to] }, timing);
    state.animation = wave;
    wave.finished.then(function () {
      if (sequence !== transitionSequence) return;
      commit();
      if (effect.collapse) { finish(); return; }
      var fade = cover.animate({ opacity: [1, 0] }, { duration: 140, easing: 'ease-out', fill: 'forwards' });
      state.animation = fade;
      fade.finished.then(finish, finish);
    }).catch(finish);
  };

  function applyTheme(theme, animate) {
    var effect;
    if (animate) {
      var rect = themeButton.getBoundingClientRect();
      var x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      var radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))) + 2;
      root.style.setProperty('--theme-x', x + 'px');
      root.style.setProperty('--theme-y', y + 'px');
      effect = { kind: 'theme', from: 'circle(0px at ' + x + 'px ' + y + 'px)',
        to: 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)',
        color: '#f5f5f7', collapse: theme === 'dark' };
      if (effect.collapse) { var start = effect.from; effect.from = effect.to; effect.to = start; }
    }
    window.PuroSiteTransition(function () {
      root.dataset.theme = theme;
      themeButton.setAttribute('aria-pressed', String(theme === 'dark'));
      document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#111113' : '#f5f5f7';
    }, effect);
  }
  applyTheme(chosenTheme || (systemTheme.matches ? 'dark' : 'light'));
  themeButton.addEventListener('click', function () {
    chosenTheme = (chosenTheme || root.dataset.theme) === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('puro.site.theme', chosenTheme); } catch (_) {}
    applyTheme(chosenTheme, true);
  });
  var followSystem = function (e) { if (!chosenTheme) applyTheme(e.matches ? 'dark' : 'light', true); };
  if (systemTheme.addEventListener) systemTheme.addEventListener('change', followSystem);
  else if (systemTheme.addListener) systemTheme.addListener(followSystem);

  document.querySelectorAll('[data-register]').forEach(function (link) {
    link.addEventListener('click', function () { document.getElementById('tab-up').click(); });
  });

  var ua = navigator.userAgent;
  var isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var dockLink = document.getElementById('dock-dl');
  if (/Android/i.test(ua)) {
    dockLink.href = document.getElementById('dl-apk').href;
    dockLink.textContent = 'Скачать APK';
  } else if (isIOS) {
    dockLink.href = '#download';
    dockLink.removeAttribute('download');
    dockLink.textContent = 'Как установить';
    document.getElementById('ios-note').hidden = false;
  } else {
    dockLink.href = document.getElementById('dl-win').href;
    dockLink.textContent = /Windows/i.test(ua) ? 'Для Windows' : 'Windows .exe';
  }

  var dock = document.getElementById('dock');
  var hero = document.getElementById('top');
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) { dock.classList.toggle('show', !entries[0].isIntersecting); }, { threshold: 0 }).observe(hero);
  } else {
    var updateDock = function () { dock.classList.toggle('show', hero.getBoundingClientRect().bottom < 0); };
    addEventListener('scroll', updateDock, { passive: true });
    updateDock();
  }
})();

// A damped spring follows one pointer. Native clicks and touch scrolling stay intact.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const selector = '.btn,.icon-button,.nav-links a,.linkbtn,.soc button,.tabs button,.lang button';
  document.querySelectorAll(selector).forEach(button => button.classList.add('spring-control'));
  const props = ['--sx','--sy','--tx','--ty','--glint','--px','--py'];
  const rest = [1,1,0,0,0];
  const springs = new Map();
  let active, raf, previous;
  function reset(s) {
    s.el.classList.remove('engaged');
    props.forEach(p => s.el.style.removeProperty(p));
    springs.delete(s.el);
  }
  function stop() {
    active=null;
    springs.forEach(reset);
    cancelAnimationFrame(raf);
    raf=0;
  }
  function step(now) {
    const dt=Math.min(.032,(now-previous)/1000);
    previous=now;
    let moving=false;
    for(const s of springs.values()) {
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
    const base=1+Math.min(.14,15/r.width);
    active.goal=[base+.055*Math.abs(dx)-.035*Math.abs(dy),base+.06*Math.abs(dy)-.07*Math.abs(dx),dx*9,dy*6,.83];
    const percent=n=>Math.min(100,Math.max(0,n*100))+'%';
    el.style.setProperty('--px',percent((e.clientX-r.left)/r.width));
    el.style.setProperty('--py',percent((e.clientY-r.top)/r.height));
    wake();
  }
  function release(e){
    if(!active || active.id!==e.pointerId)return;
    active.goal=rest;
    active=null;
    wake();
  }
  document.addEventListener('pointerdown', e=>{
    const el=e.target.closest('.spring-control');
    if(!el || reduced.matches || !e.isPrimary || e.button!==0 || el.matches(':disabled,[aria-disabled=true]'))return;
    if(active)release({pointerId:active.id});
    active=springs.get(el)||{el,x:rest.slice(),speed:rest.map(()=>0)};
    Object.assign(active,{rect:el.getBoundingClientRect(),id:e.pointerId,x0:e.clientX,y0:e.clientY});
    springs.set(el,active);
    el.classList.add('engaged');
    follow(e);
  },{passive:true});
  window.addEventListener('pointermove',follow,{passive:true});
  for(const name of ['pointerup','pointercancel']) window.addEventListener(name,release,true);
  window.addEventListener('blur',stop);
  window.addEventListener('pagehide',stop);
  document.addEventListener('visibilitychange',stop);
  reduced.addEventListener?.('change',stop);
})();
