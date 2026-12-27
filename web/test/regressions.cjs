const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.env.PURO_TEST_ROOT || path.join(__dirname, '../..'));
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (pathname === '/__fixture') { res.setHeader('content-type', 'text/html'); res.end('<button id="open">Open mini player</button><div id="toasts"></div><div id="modal-root"></div><div id="menu-root"></div>'); return; }
  if (pathname === '/__genius-123.js') { res.setHeader('content-type', 'text/javascript'); res.end(`document.write("<div class='rg_embed_body'>One<br>Two<br>Three<br>Four</div><div class='rg_embed_footer'></div>");`); return; }
  if (pathname === '/__genius-124.js') { setTimeout(() => { res.setHeader('content-type', 'text/javascript'); res.end('document.write("late result");'); }, 150); return; }
  const file = path.resolve(root, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404).end(); return; }
    res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream'); res.end(data);
  });
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const failures = [];
  async function check(name, fn) {
    if (process.env.PURO_TEST_FILTER && !name.includes(process.env.PURO_TEST_FILTER)) return;
    const context = await browser.newContext({ locale: 'ru-RU' });
    try { await fn(context); console.log('PASS', name); }
    catch (e) { failures.push(name); console.error('FAIL', name, e); }
    finally { await context.close(); }
  }
  try {
    await check('player protection: bundled policy, account switch and local settings',async ctx=>{
      const p=await ctx.newPage();
      await p.goto(base+'/app/#/settings');
      await p.locator('.pref-grid').waitFor();
      const policy=await p.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
      assert(policy.includes("script-src-attr 'none'") && !policy.includes('unsafe-eval'));
      const widgetSource = await p.evaluate(async()=>{
        const response=await fetch('/web/js/widget.js');
        return (await response.text()).split(String.fromCharCode(96))[1].replace(/\r\n/g,'\n');
      });
      const digest=require('node:crypto').createHash('sha256').update(widgetSource).digest('base64');
      assert(policy.includes("'sha256-"+digest+"'"));
      await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const sync=await import('/web/js/sync.js');
        const {state}=await import('/web/js/state.js');
        const settings=sync.portableSettings({lyricsProxy:'local',keepAwake:true,anim:'wrong',lang:'en',unexpected:true});
        let change,finish;
        const pending=new Promise(resolve=>{finish=resolve});
        window.__puroFirebase=[{initializeApp:()=>({})},{getAuth:()=>({}),onAuthStateChanged:(_,cb)=>{change=cb}},{
          getFirestore:()=>({}),doc:(_, ...parts)=>parts.join('/'),getDoc:()=>pending,onSnapshot:()=>()=>{}
        }];
        localStorage.setItem('puro-sync-test','{}');
        await sync.initSync();
        change({uid:'alice'});
        const store=sync.connectStore();
        change(null);
        finish({exists:()=>true,data:()=>({username:'stale',updatedAt:2,device:'remote'})});
        const rejected=await store.put('host',{}).then(()=>false,()=>true);
        return {settings,rejected,stale:state.profile.username==='stale'};
      });
      assert.deepEqual(result,{settings:{lang:'en'},rejected:true,stale:false});
    });
    await check('download page button feedback and language indicator', async ctx=>{
      ctx.setDefaultTimeout(6000);
      await ctx.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
      const p=await ctx.newPage();
      await p.emulateMedia({reducedMotion:'no-preference'});
      await p.goto(base+'/');
      for(const width of [1280,375]){
        await p.setViewportSize({width,height:820});
        const link=p.locator('#dl-apk');
        await link.hover();await p.mouse.down();
        await p.waitForFunction(()=>parseFloat(getComputedStyle(document.querySelector('#dl-apk')).scale)>1.03);
        const box=await link.boundingBox();
        await p.mouse.move(box.x+box.width*.72,box.y+box.height*.52);
        await p.waitForFunction(()=>parseFloat(document.querySelector('#dl-apk').style.getPropertyValue('--tx'))>0.5);
        await p.mouse.move(1,1);await p.mouse.up();
        await p.waitForFunction(()=>!document.querySelector('#dl-apk').classList.contains('engaged'));
        await p.locator('.lang [data-l="en"]').click();
        await p.waitForFunction(()=>document.querySelector('.lang [data-l="en"]').classList.contains('on') &&
          new DOMMatrix(getComputedStyle(document.querySelector('.lang'),'::before').transform).m41>20);
        await p.locator('.lang [data-l="ru"]').click();
        await p.locator('.lang [data-l="ru"].on').waitFor();
        assert.equal(await p.locator('.lang').evaluate(el=>getComputedStyle(el,'::before').content),'""');
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      await p.emulateMedia({reducedMotion:'reduce'});
      assert.equal(await p.locator('#dl-win').evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
      assert.equal(await p.locator('.lang').evaluate(el=>getComputedStyle(el,'::before').content),'none');
    });
    await check('email registration opens from empty login and submits only once',async ctx=>{
      const p=await ctx.newPage();
      p.setDefaultTimeout(5000);
      await p.setViewportSize({width:360,height:720});
      await p.addInitScript(()=>{ window.calls=[]; });
      // Exercise module loading under the production CSP, intercepting only the SDK files.
      await p.route('https://www.gstatic.com/firebasejs/**',r=>{
        const body=r.request().url().endsWith('/firebase-app.js') ? 'export const initializeApp=()=>({});'
          : r.request().url().endsWith('/firebase-firestore.js') ? 'export const getFirestore=()=>({});'
          : `
            export const getAuth=()=>({}),onAuthStateChanged=()=>{};
            export const createUserWithEmailAndPassword=(_,mail)=>{
              calls.push(['create',mail]);
              return new Promise((resolve,reject)=>{window.finish=()=>reject({code:'auth/email-already-in-use'});});
            };
            export const signInWithEmailAndPassword=async(_,mail)=>calls.push(['login',mail]);
          `;
        return r.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body});
      });
      await p.goto(base+'/app/#/profile');
      await p.locator('[data-action=sync-email]').click();
      const dialog=p.getByRole('dialog'), mail=p.locator('#em-mail'), pass=p.locator('#em-pass');
      const action=name=>dialog.getByRole('button',{name,exact:true});
      await action('Создать').click();
      assert.equal(await dialog.locator('h2').innerText(),'Создание аккаунта Puro Cielo');
      await action('Создать аккаунт').click();
      assert.equal(await p.locator('#em-err').innerText(),'Введите почту');
      await mail.fill('test@example.com');
      await pass.fill('123');
      await pass.press('Enter');
      assert.match(await p.locator('#em-err').innerText(),/6/);
      assert.deepEqual(await p.evaluate(()=>calls),[]);
      await pass.fill('test-only');
      await action('Создать аккаунт').click();
      await p.waitForFunction(()=>window.finish!==undefined);
      assert(await dialog.locator('[data-act="1"]').isDisabled());
      await p.evaluate(()=>finish());
      await p.locator('#em-err').waitFor();
      assert.match(await p.locator('#em-err').innerText(),/зарегистрирована/);
      await action('Ко входу').click();
      assert.equal(await mail.inputValue(),'test@example.com');
      await pass.fill('test-only');
      await pass.press('Enter');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(await p.evaluate(()=>calls),[['create','test@example.com'],['login','test@example.com']]);
    });
    await check('glass navigation follows touch, resize and reduced motion',async ctx=>{
      const p=await ctx.newPage();
      p.setDefaultTimeout(6000);
      await p.setViewportSize({width:375,height:760});
      await p.emulateMedia({reducedMotion:'no-preference'});
      await p.goto(base+'/app/#/home');
      const bubble=p.locator('#tabbar .nav-glass');
      await bubble.waitFor();
      const aligned=nav=>p.waitForFunction(id=>{
        const glass=document.querySelector(id+' .nav-glass');
        const tab=document.querySelector(id+' [aria-current=page]');
        if(!glass||!tab||glass.getAnimations().length)return false;
        const a=glass.getBoundingClientRect(),b=tab.getBoundingClientRect();
        return Math.abs(a.x+a.width/2-b.x-b.width/2)<2 && Math.abs(a.y+a.height/2-b.y-b.height/2)<2;
      },nav);
      await aligned('#tabbar');
      await p.locator('[data-tab=home]').hover();
      await p.mouse.down();
      await p.waitForFunction(()=>parseFloat(getComputedStyle(document.querySelector('#tabbar .nav-glass')).scale)>1);
      await p.mouse.up();
      await aligned('#tabbar');
      await p.locator('[data-tab=profile]').click();
      await p.waitForFunction(()=>document.querySelector('#tabbar .nav-glass')?.getAnimations().length);
      await p.locator('[data-tab=library]').click();
      await p.locator('[data-tab=library].active').waitFor();
      await aligned('#tabbar');
      await p.setViewportSize({width:1200,height:840});
      await aligned('#side-nav');
      await p.emulateMedia({reducedMotion:'reduce'});
      await p.locator('#side-nav [data-route=home]').click();
      await p.locator('#side-nav [data-route=home].active').waitFor();
      assert.equal(await p.locator('#side-nav .nav-glass').evaluate(el=>el.getAnimations().length),0);
      await aligned('#side-nav');
    });
    await check('button feedback, sliding choices and reduced motion',async ctx=>{
      ctx.setDefaultTimeout(7500);
      const p=await ctx.newPage();
      await p.emulateMedia({reducedMotion:'no-preference'});
      await p.goto(base+'/app/#/settings');
      const card=p.locator('.pref-grid a').first();
      await card.hover();await p.mouse.down();
      await p.waitForFunction(()=>parseFloat(getComputedStyle(document.querySelector('.pref-grid a')).scale)>1.01);
      await p.evaluate(()=>{addEventListener('hashchange',()=>{window.settingsOpened=true},{once:true})});
      await p.mouse.up();
      await p.waitForFunction(()=>window.settingsOpened);
      const toggle=p.locator('[data-k="coverAccent"]');
      await toggle.waitFor();
      const flip=()=>toggle.evaluate(b=>{
        b.click();
        return document.querySelector('[data-k="coverAccent"] i').getAnimations().some(a=>a.effect.getKeyframes().some(k=>k.transform?.includes('translateX')));
      });
      assert(await flip());
      const choose=value=>p.locator('[data-k="playerFont"][data-v="'+value+'"]').evaluate(b=>{
        b.click();
        const active=document.querySelector('[data-k="playerFont"].on');
        return getComputedStyle(active,'::before').animationName;
      });
      assert.equal(await choose('serif'),'choice-glide');
      await p.locator('.sliding-choice').waitFor({state:'detached'});
      await p.emulateMedia({reducedMotion:'reduce'});
      assert.equal(await choose('system'),'none');
      assert.equal(await flip(),false);
      await p.emulateMedia({reducedMotion:'no-preference'});
      await p.locator('[data-k="anim"]').click();
      assert.equal(await choose('serif'),'none');
    });
    await check('mobile settings directory, search and deep links', async ctx=>{
      ctx.setDefaultTimeout(6000);
      const p=await ctx.newPage();
      await p.setViewportSize({width:360,height:740});
      await p.goto(base+'/app/#/settings');
      const search=p.locator('#pref-query');
      await search.fill('шрифт');
      assert.equal(await p.locator('[data-pref]:visible').count(),1);
      await search.fill('неттакого');
      await p.locator('.pref-empty').waitFor();
      await search.fill('');
      const links=await p.locator('[data-pref]').evaluateAll(nodes=>nodes.map(n=>n.hash));
      assert.equal(links.length,8);
      for(const hash of links){
        await p.locator('[href="'+hash+'"]').first().click();
        await p.locator('.pref-grid a[aria-current][href="'+hash+'"]').waitFor();
        await p.locator('.settings-page .setting').first().waitFor();
        if(hash.endsWith('/appearance')){
          await p.locator('[data-k="playerFont"][data-v="serif"]').click();
          await p.reload();
          await p.locator('[data-k="playerFont"]').first().waitFor();
        }
        assert.equal(await p.evaluate(()=>location.hash),hash);
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),hash);
        assert.equal(await p.locator('.pref-grid [aria-current]').getAttribute('href'),hash);
        assert.equal(await p.locator('.pref-grid').evaluate(el=>new Set([...el.children].map(c=>c.offsetTop)).size),1);

      }
    });
    await check('web updates on empty home and settings',async ctx=>{
      ctx.setDefaultTimeout(7500);
      const p=await ctx.newPage();await p.goto(base+'/app/#/home');
      await p.locator('.news-link').click();
      await p.locator('.news-grid article').first().waitFor();
      assert.equal(await p.locator('.news-grid article').count(),6);
      await p.locator('.news-actions a[href="#/settings"]').click();
      await p.locator('[href="#/settings/account"]').click();
      await p.locator('[data-action="connect-player"]').first().waitFor();
    });
    await check('listening device profiles and custom playlist covers',async ctx=>{
      ctx.setDefaultTimeout(7500);
      const p=await ctx.newPage();await p.goto(base+'/app/#/settings/audio');
      await p.evaluate(()=>{__puro.state.settings.deviceEQ=true;window.__puroOutput('headset1','A',false)});
      await p.locator('[data-k="eq"][data-v="bass"]').click();
      await p.evaluate(()=>window.__puroOutput('headset2','B',false));
      assert.notEqual(await p.evaluate(()=>__puro.state.settings.eq),'bass');
      await p.locator('[data-k="eq"][data-v="vocal"]').click();
      await p.evaluate(()=>window.__puroOutput('headset1','A',false));
      assert.equal(await p.evaluate(()=>__puro.state.settings.eq),'bass');
      await p.evaluate(()=>{__puro.state.playlists.push({id:'cover-test',name:'Test',ids:[],created:Date.now()});location.hash='#/playlist/cover-test'});
      await p.locator('[data-action="playlist-menu"][data-id="cover-test"]').first().click();
      const chooser=p.waitForEvent('filechooser');
      await p.getByRole('menuitem',{name:'Выбрать обложку'}).click();
      await (await chooser).setFiles(path.join(root,'icons/icon-192.png'));
      await p.waitForFunction(()=>__puro.state.covers.a['playlist:cover-test']?.startsWith('data:image/'));
      await p.locator('[data-action="playlist-menu"][data-id="cover-test"]').first().click();
      await p.getByRole('menuitem',{name:'Вернуть коллаж'}).click();
      await p.waitForFunction(()=>!__puro.state.covers.a['playlist:cover-test']);
    });
    await check('listening modes, word gaps, bookmarks, tabs and swipe', async ctx=>{
      ctx.setDefaultTimeout(6000);
      const p=await ctx.newPage();await p.setViewportSize({width:390,height:844});
      await p.goto(base+'/app/#/settings/home');
      await p.locator('[data-action="edit-tabs"]').click();
      await p.locator('.pc-select select').first().selectOption('stats');
      await p.locator('.modal-body button').last().click();
      assert.equal(await p.locator('#tabbar a').first().getAttribute('href'),'#/stats');
      await p.goto(base+'/app/#/settings/appearance');
      await p.locator('[data-k="playerFont"][data-v="serif"]').click();
      assert.equal(await p.evaluate(()=>document.documentElement.dataset.font),'serif');
      await p.evaluate(()=>Object.assign(__puro.state.settings,{autoLyrics:false,autoCovers:false,normalize:false}));
      const wav=sampleAudio();
      await p.locator('#file-input').setInputFiles([{name:'Singer - Verse.wav',mimeType:'audio/wav',buffer:wav},{name:'Singer - Chorus.wav',mimeType:'audio/wav',buffer:Buffer.concat([wav,Buffer.alloc(10)])}]);
      await p.evaluate(()=>location.hash='#/library/songs');
      await p.waitForFunction(()=>__puro.state.tracks.size===2);
      await p.locator('.row[data-track]').first().click();await p.locator('#mini-cover').click();
      await p.waitForFunction(()=>__puro.audio.readyState>1);
      const menu=async name=>{await p.locator('#np-more').click();await p.getByRole('menuitem',{name,exact:true}).click()};
      await menu('Закладки трека');await p.locator('[data-add]').click();
      assert.equal(await p.locator('[data-seek]').count(),1);await p.locator('[data-seek]').click();
      await menu('Во весь экран');await p.locator('#leave-special').click();
      await p.evaluate(()=>{const a=__puro.audio;a.pause();a.currentTime=1.5; const t=__puro.state.tracks.get(__puro.P.queue[__puro.P.idx]);t.lyrics={type:'synced',lines:[{t:0,text:'Мой мир',words:[{t:0,b:1},{t:2,b:3}]},{t:4,text:'Другая строка'}]}});
      await p.emulateMedia({reducedMotion:'no-preference'});
      await menu('Караоке');
      assert.equal(await p.locator('#np-lyrics [data-ly="timing"]').count(),0);
      assert.equal(await p.locator('#np-lyrics button').filter({hasText:'Настроить синхронизацию'}).count(),0);
      await p.locator('.sing-mode .ly.active').waitFor();
      assert.equal(await p.locator('.ly.active .cur').count(),0);
      await p.evaluate(()=>__puro.audio.currentTime=2.3);
      await p.waitForFunction(()=>document.querySelector('.ly.active .cur')?.textContent==='мир');
      assert.equal(await p.locator('.ly.active .cur').evaluate(e=>getComputedStyle(e).animationName),'wordLift');
      await p.emulateMedia({reducedMotion:'reduce'});
      assert.equal(await p.locator('.ly.active .cur').evaluate(e=>getComputedStyle(e).animationName),'none');
      await p.evaluate(()=>__puro.audio.currentTime=4.2);
      await p.waitForFunction(()=>document.querySelector('.ly.active:not(.wordsync)'));
      await p.locator('#leave-special').click();
      await menu('Настроить синхронизацию');
      await p.locator('[data-source-duration]').waitFor({state:'attached'});
      await p.keyboard.press('Escape');
      await p.evaluate(()=>{const el=document.querySelector('#np-art');for(const [type,x] of [['touchstart',300],['touchend',40]]){const t=new Touch({identifier:1,target:el,clientX:x,clientY:120});el.dispatchEvent(new TouchEvent(type,{bubbles:true,touches:type==='touchstart'?[t]:[],changedTouches:[t]}))}});
      assert.equal(await p.evaluate(()=>__puro.P.idx),1);
    });
    function sampleAudio(){
      const wav=Buffer.alloc(44+32000*30);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
      wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);return wav;
    }
    await check('listening Connect mock transport, volume and transfer',async ctx=>{
      ctx.setDefaultTimeout(8000);
      await ctx.addInitScript(()=>{
        localStorage.setItem('puro-sync-test','1');
        const snap=k=>({exists:()=>!!localStorage.getItem(k),data:()=>JSON.parse(localStorage.getItem(k))});
        window.__puroFirebase=[{initializeApp:()=>({})},{getAuth:()=>({}),onAuthStateChanged:(_,fn)=>fn({uid:'test'})},{
          getFirestore:()=>({}),doc:(_, ...parts)=>parts.join('/'),getDoc:async k=>snap(k),
          setDoc:async(k,v)=>{if(k.includes('connect-v1-'))localStorage.setItem(k,JSON.stringify(v))},
          onSnapshot:(k,fn)=>{const h=e=>{if(e.key===k)fn(snap(k))};window.addEventListener('storage',h);fn(snap(k));return ()=>window.removeEventListener('storage',h)},
          runTransaction:async(_,fn)=>fn({get:async k=>snap(k),delete:k=>localStorage.removeItem(k)})
        }];
      });
      const p=await ctx.newPage();await p.goto(base+'/app/#/settings');
      await p.evaluate(()=>Object.assign(__puro.state.settings,{autoLyrics:false,autoCovers:false,normalize:false}));
      await p.locator('#file-input').setInputFiles({name:'Singer - Radio.wav',mimeType:'audio/wav',buffer:sampleAudio()});
      await p.evaluate(()=>location.hash='#/library/songs');await p.locator('.row[data-track]').first().click();
      await p.waitForFunction(()=>!__puro.audio.paused);
      await p.evaluate(()=>{__puro.audio.currentTime=8;location.hash='#/settings/account'});
      await p.locator('[data-action="connect-player"]').click();await p.locator('[data-op="host"]').click();
      const q=await ctx.newPage();await q.goto(base+'/app/#/settings/account');await q.waitForFunction(()=>__puro.state.tracks.size===1);
      await q.locator('[data-action="connect-player"]').click();
      await q.locator('[data-op="toggle"]').waitFor();
      await q.locator('.pc-panel input').evaluate(el=>{el.value='.37';el.dispatchEvent(new Event('change',{bubbles:true}))});
      await p.waitForFunction(()=>Math.abs(__puro.audio.volume-.37)<.01);
      if(await q.evaluate(()=>[...__puro.state.tracks.values()][0]._audioMissing)){
        await q.locator('[data-op="take"]').click();
        assert.equal(await p.evaluate(()=>__puro.audio.paused),false);
        await q.locator('#file-input').setInputFiles({name:'Singer - Radio.wav',mimeType:'audio/wav',buffer:sampleAudio()});
        await q.waitForFunction(()=>![...__puro.state.tracks.values()][0]._audioMissing);
      }
      await q.locator('[data-op="take"]').click();await q.waitForFunction(()=>!__puro.audio.paused&&__puro.audio.currentTime>=7);
      await p.waitForFunction(()=>__puro.audio.paused);
      await p.locator('[data-op="stop"]').click();
    });

    await check('standard cover, player menu and appearance settings', async ctx=>{
      ctx.setDefaultTimeout(7500);
      const p = await ctx.newPage(); await p.goto(base + '/app/#/settings');
      await p.evaluate(() => Object.assign(__puro.state.settings, { autoLyrics: false, autoCovers: false, normalize: false }));
      const wav = Buffer.alloc(44 + 32000 * 20); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
      await p.locator('#file-input').setInputFiles({ name: 'Artist - Performance.wav', mimeType: 'audio/wav', buffer: wav });
      await p.evaluate(() => location.hash = '#/library/songs');
      await p.locator('.row[data-track]').first().click(); await p.locator('#m-expand').click();

      await p.setViewportSize({width:390,height:844});
      await p.locator('#np.open #np-cover').waitFor();
      assert.equal(await p.locator('#np').evaluate(e=>getComputedStyle(e).clipPath),'none');
      await p.locator('#np-more').click();
      await p.getByText('Звуковые профили', {exact:true}).first().waitFor();
      assert.equal(await p.locator('.menu-item[role=menuitemcheckbox]').count(),0);
      await p.locator('#np-close').click();
      await p.evaluate(()=>location.hash='#/profile');
      await p.locator('.profile-banner').waitFor();
      assert.equal(await p.locator('.profile-banner').evaluate(e=>getComputedStyle(e,'::before').animationName),'none');
      await p.evaluate(()=>location.hash='#/settings/appearance');
      for(const name of ['aurora','midnight','sunset','ocean','sakura','amoled','classic']){
        await p.locator('[data-swatch="'+name+'"]').click();
        assert.equal(await p.evaluate(()=>document.documentElement.dataset.palette),name);
      }
    });
    await check('folder audio uses handles, relinks verified copies and survives reload without audio blobs', async ctx=>{
      const p=await ctx.newPage(); await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const db=await import('/web/js/db.js'),im=await import('/web/js/importer.js'),local=await import('/web/js/local-files.js'),st=await import('/web/js/state.js');
        const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('album',{create:true});
        const bytes=new Uint8Array(16044), v=new DataView(bytes.buffer);
        for(const [offset,str] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) bytes.set(new TextEncoder().encode(str),offset);
        for(const [off,n] of [[4,16036],[16,16],[24,8000],[28,16000],[40,16000]]) v.setUint32(off,n,true);
        for(const [off,n] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(off,n,true);
        const write=async(name,data)=>{const h=await dir.getFileHandle(name,{create:true}),w=await h.createWritable();await w.write(data);await w.close();return h;};
        const h=await write('one.wav',bytes);
        await write('one.lrc','[00:00.00]First line');
        const first=await h.getFile(),id=im.trackId(first);
        await im.importDownloadedAudio(new File([bytes],first.name,{type:'audio/wav'}));
        st.toggleLike(id); st.createPlaylist('List',[id]);
        const old=await db.getFileChecked(id);
        const other=bytes.slice();other[other.length-1]=1;
        const different=await local.sameAudio(old.blob,new Blob([other]));
        await im.importFiles(await local.readSelection([root]));
        const saved=await db.getFileChecked(id),sum=await db.storageSummary();
        window.showDirectoryPicker=async()=>dir;
        await local.chooseDestination(false);
        await im.importDownloadedAudio(new File([bytes],'two.wav',{type:'audio/wav'}));
        const second=await db.getFileChecked('two.wav|16044');
        let refused=false;
        try { await local.saveDownload(dir,new File([other],'two.wav')); } catch { refused=true; }
        return [!!old.blob,different,!!saved.blob,saved.handle.kind,saved.meta.hasLrc,st.state.likes.has(id),st.state.playlists[0].ids[0],sum.music,sum.referenced,!!second.blob,second.handle.kind,refused,await local.sameAudio(await second.handle.getFile(),first)];
      });
      assert.deepEqual(result,[true,false,false,'file',true,true,'one.wav|16044',0,16044,false,'file',true,true]);
      await p.reload();
      const restored=await p.evaluate(async()=>{
        const im=await import('/web/js/importer.js'),st=await import('/web/js/state.js');
        await im.restoreLibrary();
        const t=st.getTrack('one.wav|16044'),a=new Audio(t.url);
        await a.play();a.pause();
        const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('album');
        await dir.removeEntry('two.wav');
        await im.restoreLibrary();
        return [t.hasLrc,a.duration,st.getTrack('two.wav|16044')._audioMissing,st.state.tracks.size];
      });
      assert.deepEqual(restored,[true,1,true,2]);
    });
    await check('SoundCloud QR uses an independent challenge and profiles keep separate edits',async ctx=>{
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const {prepareLogin}=await import('/web/js/soundcloud-login.js');
        const {selectSoundCloud}=await import('/web/js/music-accounts.js');
        const one={id:'1',slug:'one',verified:true},two={id:'2',slug:'two',verified:false};
        const original={soundcloud:one,display:'SoundCloud',edits:{SoundCloud:{name:'Alice'}}};
        const next=selectSoundCloud(original,two),back=selectSoundCloud(next,one);
        const box=document.createElement('div');document.body.append(box);
        box.innerHTML='<a></a><button data-sc-qr>QR</button>';
        const a=box.querySelector('a');
        await prepareLogin(a,'https://broker.example');
        const challenge=new URL(a.href).searchParams.get('challenge');
        box.querySelector('button').click();
        const img=document.querySelector('.modal img');await img.decode();
        const code=document.querySelector('.modal-body h2').textContent;
        document.querySelector('[data-close]').click();
        return [img.naturalWidth>200,code===challenge.slice(0,8),next.display,next.edits.SoundCloud.name||'',back.edits.SoundCloud.name,back.savedSC[0].profile.slug];
      });
      assert.deepEqual(result,[true,true,null,'','Alice','two']);
    });
    await check('SoundCloud OAuth links only the initiating profile and respects cancellation', async ctx=>{
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      await p.evaluate(async()=>{
        const {prepareLogin}=await import('/web/js/soundcloud-login.js');
        window.start=async()=>{
          const a=document.createElement('a');a.textContent='Войти в SoundCloud';document.body.append(a);
          await prepareLogin(a,'https://broker.example');
          a.addEventListener('click',e=>e.preventDefault());a.click();
        };
        window.fetch=async()=>Response.json({id:'42',permalink:'alice',username:'Alice',session:'a'.repeat(43)});
        await start();
      });
      const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('puro-music-services:guest')));
      await p.locator('[data-close]').click();
      await p.waitForTimeout(1700);assert.equal(await read(),null);
      await p.evaluate(async()=>{await start();(await import('/web/js/sync.js')).sync.user={uid:'other'};});
      await p.waitForTimeout(1700);assert.equal(await read(),null);
      await p.evaluate(async()=>{(await import('/web/js/sync.js')).sync.user=null;await start();});
      await p.waitForFunction(()=>localStorage.getItem('puro-music-services:guest'));
      assert.equal((await read()).soundcloud.name,'Alice');
      assert.equal((await read()).display,'SoundCloud');
    });
    await check('service profile remains editable and restores the independent local identity', async ctx => {
      await ctx.route('https://www.gstatic.com/**',r=>r.abort());
      const wav = Buffer.alloc(44 + 16000); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
      wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(16000,40);
      const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Disposition, X-Puro-Artwork' };
      let downloads=0, holdPage=false;
      const prefix='https://soundcloud.com/artist/';
      await ctx.route('https://purocielo-audio-service.pipeddahlia1.chatgpt.site/**', async r=>{
        const route=new URL(r.request().url()).pathname;
        if(route.startsWith('/lyrics/'))return r.fulfill({headers,json:[]});
        const data=r.request().postDataJSON();
        if(route==='/library'){
          if(holdPage) await new Promise(resolve=>setTimeout(resolve,300));
          const items={likes:data.offset?['b']:['a','sets/album'],playlists:['sets/list'],albums:['sets/album'],tracks:['c']}[data.section];
          return r.fulfill({headers,json:{items:items.map(x=>({url:prefix+x,album:x==='sets/album'})),next:data.section==='likes'&&!data.offset?'2':null}});
        }
        if(route==='/resolve'){
          const album=data.url.endsWith('album');
          return r.fulfill({headers,json:{kind:'album',title:album?'Album':'Mix',artist:'Artist',tracks:(album?['a','b']:['b','c']).map(x=>({url:prefix+x}))}});
        }
        downloads++;
        const name=data.url.split('/').pop();
        return r.fulfill({body:wav,contentType:'audio/wav',headers:{...headers,'content-disposition':'attachment; filename="Artist - '+name+'.wav"'}});
      });
      let proof='';
      await ctx.route('https://soundcloud.com/oembed**',r=>r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{
        author_url:'https://soundcloud.com/test-user',author_name:'Artist',description:proof,
        thumbnail_url:'https://i1.sndcdn.com/avatars-123.jpg',html:'<iframe width="100%" src="https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Fusers%2F123&"></iframe>'}}));
      await ctx.route('https://i1.sndcdn.com/**',r=>r.fulfill({path:path.join(root,'app/icons/icon-192.png')}));
      const p=await ctx.newPage();await p.setViewportSize({width:390,height:844});p.setDefaultTimeout(6000);
      await p.goto(base+'/app/#/profile');
      const click=id=>p.locator('[data-service="'+id+'"]').click();
      const close=async()=>{await p.locator('.modal-wrap.in [data-close]').click();await p.locator('.modal-wrap').waitFor({state:'detached'});};
      const open=()=>p.locator('[data-action=music-accounts]').click();
      const name=()=>p.locator('.profile-id h1').innerText();
      const original=await name();
      await open();await p.locator('[data-slug]').fill('test-user');await click('connect');await click('proof');
      assert.equal(await name(),original);
      proof=await p.locator('[data-proof] input[readonly]').inputValue();await click('check');await p.locator('[data-service=local]').waitFor();await close();
      await p.waitForFunction(()=>__puro.state.playlists.length===2);
      assert.equal(downloads,3);
      assert.deepEqual(await p.evaluate(()=>{const s=__puro.state;return [s.likes.size,s.tracks.size,s.playlists.map(l=>[l.name,l.ids.map(id=>s.tracks.get(id).album)])]}),[2,3,[['Album',['Album','Album']],['Mix',['Album','']]]]);
      assert.equal(await name(),'Artist');
      assert.equal(await p.locator('.profile-avatar img').getAttribute('src'),'https://i1.sndcdn.com/avatars-123.jpg');
      await p.locator('[data-action=edit-profile]').click();await p.locator('#pe-name').fill('My mix');await p.locator('.modal-foot [data-act="1"]').click();
      await p.reload();await p.locator('.profile-id h1').waitFor();assert.equal(await name(),'My mix');
      assert.equal(await p.evaluate(()=>__puro.state.profile.name),original);
      if(process.env.PURO_PROFILE_QA){await p.waitForTimeout(3000);await p.screenshot({path:'/tmp/profile1191.png'});}
      await open();await click('transfer');
      await p.waitForFunction(()=>document.querySelector('[data-transfer] p').textContent.includes('уже было 3'));
      assert.equal(downloads,3);
      assert.deepEqual(await p.evaluate(()=>[__puro.state.likes.size,__puro.state.playlists.length]),[2,2]);
      holdPage=true;
      await click('transfer');await click('transfer');
      await p.waitForFunction(()=>document.querySelector('[data-transfer] p').textContent.includes('Остановлено'));
      assert.equal(downloads,3);
      await click('local');assert.equal(await name(),original);await click('use-sc');await p.locator('[data-service=local]').waitFor();
      assert.equal(await name(),'My mix');await click('unlink');assert.equal(await name(),original);
    });
    await check('music services validate profiles, isolate credentials and unlink', async ctx => {
      const p=await ctx.newPage(); await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const m=await import('/web/js/music-accounts.js');
        let calls=0, header;
        window.fetch=async(url,options)=>{
          calls++;
          if (url.endsWith('validate-token')) {
            header=options.headers.Authorization;
            return Response.json({valid:true,user_name:'Tester'});
          }
          return Response.json({author_url:'https://soundcloud.com/test',html:'<iframe src="https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Fusers%2F123&"></iframe>',description:'Puro-abc'});
        };
        let rejected=0;
        for (const value of ['https://soundcloud.com.evil.example/test','https://soundcloud.com/test/track','javascript:alert(1)']) {
          try { await m.soundcloudProfile(value); } catch { rejected++; }
        }
        const invalidCalls=calls;
        try { await m.soundcloudProfile('test','Puro-wrong'); } catch { rejected++; }
        const verified=await m.soundcloudProfile('@test','Puro-abc');
        m.musicAccounts();
        document.querySelector('[data-token]').value='fake-test-token';
        document.querySelector('[data-service=validate]').click();
        await new Promise(resolve=>setTimeout(resolve,30));
        const linked=localStorage.getItem('puro-music-services:guest');
        document.querySelector('[data-service=forget]').click();
        return {verified,rejected,invalidCalls,header,linked,removed:JSON.parse(localStorage.getItem('puro-music-services:guest')).listenbrainz};
      });
      assert.equal(result.invalidCalls,0); assert.equal(result.rejected,4);
      assert.equal(result.verified.id,'123'); assert.equal(result.verified.verified,true);
      assert.equal(result.header,'Token fake-test-token'); assert.equal(result.linked.includes('fake-test-token'),false);
      assert.equal(JSON.parse(result.linked).listenbrainz,'Tester'); assert.equal(result.removed,null);
    });
    await check('library extras: lyrics cache, later list, profiles and safe queue restoration', async ctx => {
      const page = await ctx.newPage(); await page.goto(base + '/__fixture');
      const result = await page.evaluate(async () => {
        const st = await import('/web/js/state.js'), ex = await import('/web/js/library-extras.js'), p = await import('/web/js/player.js'), db = await import('/web/js/db.js');
        st.state.tracks.set('a', {id:'a',title:'Alpha',artist:'Singer',duration:120,url:'/a.wav',lyrics:{type:'plain',text:'Old embedded lyrics'}});
        st.state.tracks.set('b', {id:'b',title:'Beta',artist:'Singer',duration:120,url:'/b.wav'});
        await db.lySetChecked('manual:a',{text:'[00:10.00]Find the silver moon\n[00:20.00]Another line'});
        await ex.warmLyricsSearch(); const hits=ex.lyricMatches('silver moon');
        ex.addLater(['a','b'],'Album'); ex.addLater(['a','b'],'Album');
        st.setSetting('eq','bass'); p.setVolume(.35); ex.saveAudioProfile('Headphones');
        st.setSetting('eq','flat'); p.setVolume(.8); ex.applyAudioProfile('Headphones');
        p.P.queue=['a','b'];p.P.idx=1;p.P.shuffle=true;p.P.repeat='all'; p.rememberQueue();
        const saved=p.queueHistory()[0];p.P.queue=['a'];p.P.idx=0;
        const restored=p.restoreQueue(saved);
        const queue=p.P.queue.slice(), idx=p.P.idx;
        p.restoreQueue({...saved,queue:['a','b','a'],idx:2});const duplicateIdx=p.P.idx;
        p.playList(['a','b','a'],2,{shuffle:false});const playDuplicateIdx=p.P.idx;p.audio.pause();
        return {duplicateIdx,playDuplicateIdx,hits,later:ex.laterItems(),likes:[...st.state.likes],gains:p.eqGains(),volume:st.state.volume,restored,queue,idx,paused:p.audio.paused,repeat:p.P.repeat};
      });
      assert.equal(result.hits[0].t,10); assert.equal(result.hits[0].id,'a');
      assert.equal(result.later.length,1); assert.deepEqual(result.likes,[]);
      assert.equal(result.volume,.35);assert.notDeepEqual(result.gains,[0,0,0,0,0,0]);
      assert.equal(result.duplicateIdx,2);assert.equal(result.playDuplicateIdx,2);assert.equal(result.restored,true);assert.deepEqual(result.queue,['a','b']);assert.equal(result.idx,1);assert.equal(result.paused,true);assert.equal(result.repeat,'all');
      await page.reload();
      assert.equal(await page.evaluate(async()=> (await import('/web/js/library-extras.js')).laterItems().length),1);
    });
    await check('library extras: audio eviction preserves identifiers, playlists and reload restoration', async ctx => {
      const page=await ctx.newPage();await page.goto(base+'/__fixture');
      const result=await page.evaluate(async()=>{
        const st=await import('/web/js/state.js'),db=await import('/web/js/db.js'),cache=await import('/web/js/music-cache.js');
        const file=new File(['audio bytes'],'Singer - Song.wav',{type:'audio/wav'}),id=file.name+'|'+file.size;
        const track={id,name:file.name,size:file.size,title:'Song',artist:'Singer',album:'Album',duration:120,url:URL.createObjectURL(file),lyrics:{type:'plain',text:'My lyrics'}};
        st.state.tracks.set(id,track);st.state.playlists=[{id:'p',name:'P',ids:[id]}];st.state.likes.add(id);
        await db.putFileChecked({id,blob:file,name:file.name,addedAt:123});
        await cache.evictAudio(id);st.flushSave();
        const r=await db.getFileChecked(id);
        return {id,hasBlob:!!r.blob,missing:track._audioMissing,playlist:st.state.playlists[0].ids,liked:st.state.likes.has(id),lyrics:track.lyrics.text};
      });
      assert.equal(result.hasBlob,false);assert.equal(result.missing,true);assert.deepEqual(result.playlist,[result.id]);assert.equal(result.liked,true);assert.equal(result.lyrics,'My lyrics');
      await page.reload();
      const restored=await page.evaluate(async()=>{
        const st=await import('/web/js/state.js'),im=await import('/web/js/importer.js'),db=await import('/web/js/db.js'),cache=await import('/web/js/music-cache.js');
        await st.load();await im.restoreLibrary();const t=[...st.state.tracks.values()][0];
        const wasMissing=t._audioMissing, lyrics=t.lyrics.text;
        let wrongRejected=false;try{await cache.restoreEvictedAudio(t.id,new File(['wrong'],'wrong.wav'));}catch{wrongRejected=true;}
        const result=await im.importDownloadedAudio(new File(['audio bytes'],'Singer - Song.wav',{type:'audio/wav'}));
        return {wasMissing,lyrics,wrongRejected,added:result.added,missing:t._audioMissing,url:t.url,blob:!!(await db.getFileChecked(t.id)).blob,playlist:st.state.playlists[0].ids,liked:st.state.likes.has(t.id)};
      });
      assert.equal(restored.wasMissing,true);assert.equal(restored.wrongRejected,true);assert.equal(restored.added,true);assert.equal(restored.missing,false);assert.ok(restored.url.startsWith('blob:'));assert.equal(restored.blob,true);assert.equal(restored.liked,true);assert.deepEqual(restored.playlist,[result.id]);assert.equal(restored.lyrics,'My lyrics');
    });
    await check('library extras: download diagnostic distinguishes HTTP, network and timeout', async ctx => {
      const page=await ctx.newPage();await page.goto(base+'/__fixture');
      const codes=await page.evaluate(async()=>{
        const {probeDownloadService}=await import('/web/js/link-download.js');
        const old=window.fetch, results=[];
        try{
          window.fetch=async()=>new Response(JSON.stringify({kind:'track'}),{status:200});results.push((await probeDownloadService()).code);
          window.fetch=async()=>new Response('',{status:429});results.push((await probeDownloadService()).code);
          window.fetch=async()=>{throw new TypeError('network');};results.push((await probeDownloadService()).code);
          window.fetch=(_,o)=>new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(new DOMException('abort','AbortError'))));results.push((await probeDownloadService({timeout:10})).code);
        }finally{window.fetch=old;}return results;
      });
      assert.deepEqual(codes,['reachable','http','network','timeout']);
    });
    await check('library extras: failed eviction and native references retain audio; LRC attaches without fetching removed audio', async ctx => {
      const page=await ctx.newPage();await page.goto(base+'/__fixture');
      const result=await page.evaluate(async()=>{
        const st=await import('/web/js/state.js'),db=await import('/web/js/db.js'),cache=await import('/web/js/music-cache.js'),im=await import('/web/js/importer.js'),p=await import('/web/js/player.js');
        const file=new File(['audio'],'Singer - Song.wav');const id=file.name+'|'+file.size;
        st.state.tracks.set(id,{id,name:file.name,size:file.size,title:'Song',artist:'Singer',duration:30,url:URL.createObjectURL(file)});
        await db.putFileChecked({id,blob:file,name:file.name});
        const put=IDBObjectStore.prototype.put;let rejected=false;
        IDBObjectStore.prototype.put=function(){throw new DOMException('Full','QuotaExceededError');};
        try{await cache.evictAudio(id);}catch{rejected=true;}finally{IDBObjectStore.prototype.put=put;}
        const retained=!!(await db.getFileChecked(id)).blob && !st.state.tracks.get(id)._audioMissing;
        await db.putFileChecked({id:'native',native:true,blob:file});st.state.tracks.set('native',{id:'native'});
        const nativeSkipped=!(await cache.evictAudio('native'));
        await cache.evictAudio(id);
        let fetches=0;const fetch=window.fetch;window.fetch=async()=>{fetches++;throw new Error('Should not fetch');};
        try{await im.importFiles([new File(['[00:02.00]New line\n[00:04.00]Last line'],'Singer - Song.lrc')]);}finally{window.fetch=fetch;}
        const saved=await db.getFileChecked(id);
        p.playList([id]);
        return {rejected,retained,nativeSkipped,fetches,lyrics:saved.meta.lyrics.lines[0].text,hasBlob:!!saved.blob,queue:p.P.queue};
      });
      assert.equal(result.rejected,true);assert.equal(result.retained,true);assert.equal(result.nativeSkipped,true);assert.equal(result.fetches,0);assert.equal(result.lyrics,'New line');assert.equal(result.hasBlob,false);assert.deepEqual(result.queue,[]);
    });
    await check('browser connects to real local bridge, refines, cancels and detects app closure', async ctx => {
      const { startBridge } = require('../../windows/lyrics-bridge.cjs');
      let cancelled = false;
      const bridge = startBridge({ run: async (refine, payload, signal) => {
        assert.equal(payload.wav.length, 44);
        if (payload.text === 'wait') {
          await new Promise(resolve => signal.addEventListener('abort', () => { cancelled = true; resolve(); }, { once: true }));
        }
        return refine ? payload.lines : [{ t: 0, text: payload.text }];
      } });
      await bridge.ready;
      try {
        await ctx.grantPermissions(['local-network-access'], { origin: 'https://purocielo.github.io' });
        await ctx.route('https://purocielo.github.io/**', async route => {
          const response = await route.fetch({ url: base + new URL(route.request().url()).pathname });
          await route.fulfill({ response });
        });
        const p = await ctx.newPage(); await p.goto('https://purocielo.github.io/__fixture');
        const result = await p.evaluate(async () => {
          const c = await import('/web/js/lyrics-connection.js');
          const l = await import('/web/js/lyrics-align.js');
          const before = l.canAlignLocally();
          await c.connectDesktop();
          const after = l.canAlignLocally();
          const aligned = await c.alignmentAPI().alignLyrics({ wav: new Uint8Array(44), text: 'Hello', duration: 2 });
          const refined = await c.alignmentAPI().forceAlign({ wav: new Uint8Array(44), lines: aligned.lines, duration: 2 });
          window.connection = c;
          return { before, after, aligned, refined };
        });
        assert.equal(result.before, false); assert.equal(result.after, true);
        assert.deepEqual(result.aligned, result.refined);
        await p.evaluate(() => { window.pending = connection.alignmentAPI().alignLyrics({ wav: new Uint8Array(44), text: 'wait', duration: 2 }).catch(e => e.message); });
        await p.waitForTimeout(100);
        await p.evaluate(() => connection.alignmentAPI().cancelAlignment());
        await p.waitForFunction(async () => (await window.pending).includes('отменена'));
        for (let i = 0; i < 50 && !cancelled; i++) await new Promise(r => setTimeout(r, 20));
        assert.equal(cancelled, true);
        await p.evaluate(() => connection.disconnectDesktop());
        await ctx.route('https://www.gstatic.com/firebasejs/**', route => route.abort());
        const ui = await ctx.newPage();
        await ui.goto('https://purocielo.github.io/app/#/settings/lyrics');
        const connect = ui.locator('[data-action="connect-desktop"]');
        assert.match(await connect.textContent(), /Подключить/);
        await connect.click();
        await ui.waitForFunction(() => document.querySelector('[data-action="connect-desktop"]')?.textContent.includes('Отключиться'));
        assert.equal(await ui.locator('[data-action="toggle-local-alignment"]').count(), 1);
        await connect.click();
        assert.equal(await ui.locator('[data-action="toggle-local-alignment"]').count(), 0);
        await ui.close();
        await p.evaluate(() => connection.connectDesktop());
        bridge.close();
        const disconnected = await p.evaluate(async () => {
          try { await connection.alignmentAPI().alignLyrics({ wav: new Uint8Array(44), text: 'Hello', duration: 2 }); } catch {}
          return !connection.desktopConnected();
        });
        assert.equal(disconnected, true);
      } finally { bridge.close(); }
    });
    await check('approved desktop connection recovers after app restart and page reload but respects disconnect', async ctx => {
      const { startBridge } = require('../../windows/lyrics-bridge.cjs');
      let bridge = startBridge({ origin: base, run: async () => [] }); await bridge.ready;
      try {
        await ctx.grantPermissions(['local-network-access'], { origin: base });
        const p = await ctx.newPage(); await p.clock.install(); await p.goto(base + '/__fixture');
        await p.evaluate(async () => { window.c = await import('/web/js/lyrics-connection.js'); await c.connectDesktop(); });
        await bridge.close();
        await p.clock.fastForward(16000); await p.waitForFunction(() => !c.desktopConnected());
        bridge = startBridge({ origin: base, run: async () => [] }); await bridge.ready;
        await p.clock.fastForward(31000); await p.waitForFunction(() => c.desktopConnected());
        await p.reload();
        await p.evaluate(async () => { window.c = await import('/web/js/lyrics-connection.js'); });
        await p.clock.fastForward(2000); await p.waitForFunction(() => c.desktopConnected());
        await p.evaluate(() => c.disconnectDesktop()); await p.reload();
        await p.evaluate(async () => { window.c = await import('/web/js/lyrics-connection.js'); });
        await p.clock.fastForward(31000); assert.equal(await p.evaluate(() => c.desktopConnected()), false);
      } finally { await bridge.close(); }
    });
    await check('cache cleanup keeps music, manual lyrics, offsets and alignment', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const db = await import('/web/js/db.js');
        await db.putFileChecked({ id: 'song', blob: new Blob(['music']), name: 'song.wav', size: 5 });
        for (const key of ['manual:song', 'off:song', 'local-alignment-v1:song', 'bad|song', 'search-cache']) await db.lySet(key, { text: 'saved' });
        const before = await db.storageSummary(); await db.clearLyricsCache();
        return { before, after: await db.storageSummary(), keys: await db.lyKeys(), music: (await db.getFileChecked('song')).blob.size };
      });
      assert.equal(result.music, 5); assert(result.before.lyrics > 0); assert.equal(result.after.lyrics, 0);
      assert.equal(result.after.savedLyrics, result.before.savedLyrics); assert.equal(result.keys.length, 4);
    });
    await check('metadata review does not apply changes until selected and protects manual and stale edits', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const { state, setTagEdit } = await import('/web/js/state.js');
        const { metadataProposal, applyProposal } = await import('/web/js/library-review.js');
        const track = { id: 'review', title: 'Song', artist: '', album: 'Album' };
        state.tracks.set(track.id, track); state.tagEdits.review = { title: 'My title' };
        const p = metadataProposal(track, { title: 'Changed title', artist: 'New artist' });
        const unchanged = track.artist === '' && track.title === 'Song';
        const applied = applyProposal(p);
        const saved = { ...state.tagEdits.review };
        const next = metadataProposal(track, { album: 'New album' });
        setTagEdit(track.id, { ...state.tagEdits.review, album: 'My album' });
        const stale = applyProposal(next);
        return { unchanged, applied, saved, stale, album: state.tagEdits.review.album };
      });
      assert(result.unchanged); assert(result.applied); assert.equal(result.saved.title, 'My title');
      assert.equal(result.saved.artist, 'New artist'); assert.equal(result.stale, false); assert.equal(result.album, 'My album');
    });
    await check('economy mode removes expensive effects, persists and restores normal preferences', async ctx => {
      await ctx.route('https://www.gstatic.com/firebasejs/**', route => route.abort());
      const p = await ctx.newPage(); await p.goto(base + '/app/#/settings/appearance');
      const button = p.locator('[data-k="ecoMode"]');
      await button.click();
      const check = () => p.evaluate(() => ({ eco: document.documentElement.classList.contains('eco-mode'),
        blur: getComputedStyle(document.querySelector('.sidebar')).backdropFilter,
        background: getComputedStyle(document.querySelector('.np-bg')).display,
        preferences: [__puro.state.settings.anim, __puro.state.settings.bgAnim, __puro.state.settings.visualizer] }));
      let result = await check(); assert(result.eco); assert.equal(result.blur, 'none'); assert.equal(result.background, 'none');
      assert.deepEqual(result.preferences, [true, true, true]);
      await p.reload();
      await p.locator('[data-k="ecoMode"]').waitFor({ state: 'visible' });
      assert((await check()).eco);
      await p.locator('[data-k="ecoMode"]').click(); result = await check(); assert(!result.eco); assert.notEqual(result.blur, 'none');
      await p.goto(base+'/app/#/settings/storage');
      await p.locator('[data-action="storage-info"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-body')?.textContent.includes('Кэш поиска текстов'));
    });
    await check('economy mode stops spectrum drawing while audio keeps playing', async ctx => {
      await ctx.route('https://www.gstatic.com/firebasejs/**', route => route.abort());
      await ctx.addInitScript(() => {
        window.spectrumDraws = 0;
        const original = CanvasRenderingContext2D.prototype.clearRect;
        CanvasRenderingContext2D.prototype.clearRect = function(...args) { if (this.canvas.id === 'np-viz') window.spectrumDraws++; return original.apply(this, args); };
      });
      const p = await ctx.newPage(); await p.goto(base + '/app/#/settings');
      await p.evaluate(() => Object.assign(__puro.state.settings, { autoLyrics: false, autoCovers: false, normalize: false }));
      const wav = Buffer.alloc(44 + 32000 * 20); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
      await p.locator('#file-input').setInputFiles({ name: 'Artist - Performance.wav', mimeType: 'audio/wav', buffer: wav });
      await p.evaluate(() => location.hash = '#/library/songs');
      await p.locator('.row[data-track]').first().click(); await p.locator('#m-expand').click();
      await p.waitForFunction(() => spectrumDraws > 4 && __puro.audio.currentTime > 0);
      await p.evaluate(() => location.hash = '#/settings/appearance');
      await p.waitForFunction(() => !!document.querySelector('[data-k="ecoMode"]'));
      await p.evaluate(() => document.querySelector('[data-k="ecoMode"]').click());
      await p.waitForTimeout(150);
      const before = await p.evaluate(() => ({ draws: spectrumDraws, t: __puro.audio.currentTime }));
      await p.waitForTimeout(500);
      const after = await p.evaluate(() => ({ draws: spectrumDraws, t: __puro.audio.currentTime }));
      assert.equal(after.draws, before.draws); assert(after.t > before.t);
      console.log('Spectrum draws in economy mode over 500ms:', after.draws - before.draws);
    });
    await check('Windows update automatically offers a verified restart and respects Later', async ctx=>{
      await ctx.addInitScript(()=>{
        window.installs=0;
        window.PuroDesktop={checkUpdate:async()=>({version:'1.24.0',notes:'Release',ready:true}),
          installUpdate:async()=>{window.installs++;return {ok:true}}};
      });
      const p=await ctx.newPage();
      await p.goto(base+'/app/#/settings/app');
      await p.getByRole('button',{name:'Позже',exact:true}).click({timeout:22000});
      await p.getByRole('dialog').waitFor({state:'detached'});
      assert.equal(await p.evaluate(()=>installs),0);
      await p.locator('[data-action="check-update"]').click();
      await p.getByRole('button',{name:'Обновить и перезапустить'}).click();
      assert.equal(await p.evaluate(()=>installs),1);
    });
    await check('Windows update requires an install click and exposes a retry after failure', async ctx => {
      await ctx.route('https://www.gstatic.com/firebasejs/**', route => route.abort());
      await ctx.addInitScript(() => {
        window.installs = 0;
        window.PuroDesktop = { checkUpdate: async () => ({ version: '1.17.0', notes: '<script>unsafe</script> Fixes' }), installUpdate: async () => { installs++; return { error: 'Проверка обновления не пройдена' }; } };
      });
      const p = await ctx.newPage(); await p.goto(base + '/app/#/settings/app');
      await p.locator('[data-action="check-update"]').click();
      await p.getByRole('dialog').waitFor(); assert.equal(await p.evaluate(() => installs), 0);
      assert.equal(await p.locator('.modal-body script').count(), 0);
      await p.getByRole('button', { name: 'Скачать и установить', exact: true }).click();
      await p.getByRole('button', { name: 'Повторить', exact: true }).waitFor(); assert.equal(await p.evaluate(() => installs), 1);
    });
    await check('local Genius alignment preserves text and reuses cached timestamps', async ctx => {
      const p = await ctx.newPage();
      await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        let calls = 0;
        window.PuroDesktop = { alignLyrics: async ({ wav, text }) => {
          calls++;
          if (!(wav instanceof Uint8Array) || text !== 'Hello world\nGood morning') throw new Error('Invalid payload');
          return { lines: [{ t: 0, text: 'Hello world' }, { t: 1, text: 'Good morning' }] };
        }, cancelAlignment: () => {} };
        const { state, emit } = await import('/web/js/state.js');
        const { P } = await import('/web/js/player.js');
        const { toggleLocalAlignment } = await import('/web/js/lyrics-align.js');
        const bytes = new Uint8Array(44 + 64000), v = new DataView(bytes.buffer);
        const text = (at, value) => { for (let i = 0; i < value.length; i++) v.setUint8(at + i, value.charCodeAt(i)); };
        text(0, 'RIFF'); v.setUint32(4, bytes.length - 8, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true);
        v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
        v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, 64000, true);
        const plain = { type: 'plain', text: 'Hello world\nGood morning', source: 'genius' };
        const track = { id: 'alignment-test', url: URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })), duration: 2, size: bytes.length, lyrics: plain };
        state.tracks.set(track.id, track); P.queue = [track.id]; P.idx = 0;
        toggleLocalAlignment();
        const wait = async predicate => { for (let i = 0; i < 100 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 20)); if (!predicate()) throw new Error('Alignment timeout'); };
        await wait(() => track.lyrics.type === 'synced');
        const original = track.lyrics.originalText;
        const restored = { ...track, lyrics: { ...plain } };
        state.tracks.set(track.id, restored); emit('track', restored);
        await wait(() => restored.lyrics.type === 'synced');
        let finish, cancelled = false;
        window.PuroDesktop.alignLyrics = () => new Promise(resolve => { finish = resolve; });
        window.PuroDesktop.cancelAlignment = () => { cancelled = true; };
        const pending = { ...track, id: 'cancel-test', lyrics: { ...plain } };
        state.tracks.set(pending.id, pending); P.queue = [pending.id]; P.idx = 0; emit('track', pending);
        await wait(() => !!finish);
        toggleLocalAlignment();
        finish({ lines: [{ t: 0, text: 'Hello world' }, { t: 1, text: 'Good morning' }] });
        await new Promise(resolve => setTimeout(resolve, 50));
        const pendingType = pending.lyrics.type;
        pending.lyrics = { type: 'synced', source: 'manual', lines: [{ t: 0, text: 'Hello world' }, { t: 1, text: 'Good morning' }] };
        window.PuroDesktop.forceAlign = async () => ({ lines: [{ t: 0.1, text: 'Hello world', words: [{ t: 0.1, text: 'Hello' }, { t: 0.5, text: 'world' }] }, { t: 1, text: 'Good morning' }] });
        await (await import('/web/js/lyrics-align.js')).refineCurrentLyrics();
        const refinedLrc = (await (await import('/web/js/db.js')).lyGet('manual:' + pending.id)).text;
        return { calls, original, lines: restored.lyrics.lines, cancelled, pendingType, refinedLrc };
      });
      assert.match(result.refinedLrc, /<00:00.10>Hello <00:00.50>world/);
      assert.equal(result.cancelled, true);
      assert.equal(result.pendingType, 'plain');
      assert.equal(result.calls, 1);
      assert.equal(result.original, 'Hello world\nGood morning');
      assert.deepEqual(result.lines, [{ t: 0, text: 'Hello world' }, { t: 1, text: 'Good morning' }]);
    });
    await check('enhanced LRC export preserves refined word timestamps', async ctx => {
      const page = await ctx.newPage();
      await page.goto(base + '/__fixture');
      const result = await page.evaluate(async () => {
        const { rawLyrics } = await import('/web/js/lyrics-auto.js');
        const { parseLrc } = await import('/web/js/lrc.js');
        const lines = [{ t: 1.25, text: 'Hello world', words: [{ t: 1.25, text: 'Hello' }, { t: 2.5, text: 'world' }] }, { t: 4, text: 'Good morning' }];
        return parseLrc(rawLyrics({ lyrics: { type: 'synced', lines } })).lines;
      });
      assert.deepEqual(result, [{ t: 1.25, text: 'Hello world', words: [{ t: 1.25, text: 'Hello' }, { t: 2.5, text: 'world' }] }, { t: 4, text: 'Good morning' }]);
    });
    await check('shared and bare audio links reach the download form; ambiguous links are rejected', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const parsed = await p.evaluate(async () => {
        const { audioLink } = await import('/web/js/link-download.js');
        const values = ['soundcloud.com/artist/song', 'Слушайте трек (https://on.soundcloud.com/test).', 'http://m.soundcloud.com/artist/song', "https://music.example/artist's-song.mp3", 'https://music.example/audio.mp3?source=https://example.com/song'];
        const urls = values.map(value => audioLink(value).href);
        let ambiguous = false, credentials = false;
        try { audioLink('https://soundcloud.com/a/b https://soundcloud.com/c/d'); } catch { ambiguous = true; }
        try { audioLink('https://user:pass@example.com/a.mp3'); } catch { credentials = true; }
        return { urls, ambiguous, credentials };
      });
      assert.deepEqual(parsed, { urls: ['https://soundcloud.com/artist/song', 'https://on.soundcloud.com/test', 'https://soundcloud.com/artist/song', "https://music.example/artist's-song.mp3", 'https://music.example/audio.mp3?source=https://example.com/song'], ambiguous: true, credentials: true });
      await ctx.route('https://www.gstatic.com/firebasejs/**', route => route.abort());
      let requested;
      await ctx.route('https://purocielo-audio-service.pipeddahlia1.chatgpt.site/download', route => {
        requested = route.request().postDataJSON().url;
        return route.fulfill({ status: 404, json: { error: 'Fixture received' }, headers: { 'access-control-allow-origin': '*' } });
      });
      await p.goto(base + '/app/'); const form = p.locator('#side-link-import form');
      await form.locator('input').fill('Слушайте песню: https://soundcloud.com/artist/song'); await form.locator('[type=submit]').click();
      await p.waitForFunction(() => document.querySelector('.link-import-status')?.textContent === 'Fixture received');
      assert.equal(requested, 'https://soundcloud.com/artist/song');
    });
    await check('temporary gateway failures retry once; service failures stop album requests', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const { downloadAudio } = await import('/web/js/link-download.js');
        let calls = 0, retries = 0;
        window.fetch = async () => ++calls === 1 ? new Response('Bad gateway', { status: 502 }) : new Response(new Uint8Array([1,2]), { headers: { 'content-type': 'audio/mpeg' } });
        const file = await downloadAudio('https://soundcloud.com/a/b', { onRetry: () => retries++ });
        const recovered = { calls, retries, size: file.size };
        window.fetch = async () => new Response('Forbidden', { status: 403 });
        let blocked; try { await downloadAudio('https://soundcloud.com/a/b'); } catch (e) { blocked = e.code; }
        return { recovered, blocked };
      });
      assert.deepEqual(result, { recovered: { calls: 2, retries: 1, size: 2 }, blocked: 'DOWNLOAD_BLOCKED' });
      await ctx.route('https://www.gstatic.com/firebasejs/**', route => route.abort());
      let calls = 0;
      await ctx.route('https://purocielo-audio-service.pipeddahlia1.chatgpt.site/**', route => {
        const headers = { 'access-control-allow-origin': '*' };
        if (new URL(route.request().url()).pathname === '/resolve') return route.fulfill({ json: { kind: 'album', tracks: [1,2,3].map(i => ({url:'https://soundcloud.com/a/'+i})) }, headers });
        calls++; return route.fulfill({ status: 503, body: 'Unavailable', headers });
      });
      await p.goto(base + '/app/'); const form = p.locator('#side-link-import form');
      await form.locator('input').fill('https://soundcloud.com/a/sets/album'); await form.locator('[type=submit]').click();
      await p.waitForFunction(() => document.querySelector('.link-import-status')?.textContent.includes('временно недоступен'));
      assert.equal(calls, 2); assert.equal(await form.getAttribute('aria-busy'), 'false');
    });
    await check('closing metadata rescan cancels queued file reads without changing the library', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        document.body.insertAdjacentHTML('beforeend', '<div id="modal-root"></div>');
        const { state } = await import('/web/js/state.js');
        const { putFileChecked } = await import('/web/js/db.js');
        const { reviewLibrary } = await import('/web/js/library-review.js');
        for (let i = 0; i < 8; i++) {
          const id = 'cancel-scan-' + i;
          state.tracks.set(id, { id, title: 'Title', artist: 'Artist' });
          await putFileChecked({ id, name: id + '.mp3', blob: new Blob([new Uint8Array(1024)]) });
        }
        const original = Blob.prototype.arrayBuffer; let reads = 0;
        Blob.prototype.arrayBuffer = function() { reads++; return original.call(this); };
        try {
          const pending = reviewLibrary(); document.querySelector('[data-close]').click(); await pending;
          return { reads, count: state.tracks.size, edits: Object.keys(state.tagEdits).length };
        } finally { Blob.prototype.arrayBuffer = original; }
      });
      assert.deepEqual(result, { reads: 0, count: 8, edits: 0 });
    });
    await check('streaming audio duration is measured before importing instead of rejecting Infinity', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        class StreamingAudio {
          duration = Infinity;
          set src(value) { queueMicrotask(() => this.onloadedmetadata?.()); }
          set currentTime(value) { queueMicrotask(() => { this.duration = 12; this.ondurationchange?.(); }); }
          removeAttribute() {} load() {}
        }
        window.Audio = StreamingAudio;
        const { buildTrack } = await import('/web/js/importer.js');
        const track = await buildTrack({ id: 'stream', name: 'stream.webm', blob: new Blob(['fixture']) });
        URL.revokeObjectURL(track.url); return track.duration;
      });
      assert.equal(result, 12);
    });
    await check('SoundCloud transport retries connection and stream failures without partial audio', async ctx=>{
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const {downloadAudio}=await import('/web/js/link-download.js');let calls=0,retries=0,contentType='',body='';
        window.fetch=async (url,options)=>{calls++;contentType=options.headers['Content-Type'];body=JSON.parse(options.body).url;if(calls===1)throw new TypeError('Network reset');return new Response(new Uint8Array([2,3]),{headers:{'content-type':'audio/mp4'}});};
        let f=await downloadAudio('https://soundcloud.com/x/y',{onRetry:()=>retries++});const initial={calls,retries,contentType,body,bytes:[...new Uint8Array(await f.arrayBuffer())]};
        calls=0;retries=0;
        window.fetch=async()=>++calls===1?new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([9,9]));setTimeout(()=>c.error(new TypeError('Stream interrupted')),0);}}),{headers:{'content-type':'audio/mp4'}}):new Response(new Uint8Array([4,5]),{headers:{'content-type':'audio/mp4'}});
        f=await downloadAudio('https://soundcloud.com/x/y',{onRetry:()=>retries++});const stream={calls,retries,bytes:[...new Uint8Array(await f.arrayBuffer())]};
        calls=0;window.fetch=async()=>{calls++;throw new TypeError('Offline');};let code;
        try{await downloadAudio('https://soundcloud.com/x/y');}catch(e){code=e.code;}
        const failed={calls,code};calls=0;const ctl=new AbortController();let cancelled;
        try{await downloadAudio('https://soundcloud.com/x/y',{signal:ctl.signal,onRetry:()=>ctl.abort()});}catch(e){cancelled=e.name;}
        return {initial,stream,failed,cancel:{calls,cancelled}};
      });
      assert.deepEqual(result,{initial:{calls:2,retries:1,contentType:'text/plain;charset=UTF-8',body:'https://soundcloud.com/x/y',bytes:[2,3]},stream:{calls:2,retries:1,bytes:[4,5]},failed:{calls:2,code:'DOWNLOAD_NETWORK'},cancel:{calls:1,cancelled:'AbortError'}});
    });
    await check('album stops after connection retry fails without blaming the source site', async ctx=>{
      const p=await ctx.newPage();await p.route('https://www.gstatic.com/firebasejs/**',r=>r.abort());let calls=0;
      await p.route('https://purocielo-audio-service.pipeddahlia1.chatgpt.site/**',r=>{
        if(new URL(r.request().url()).pathname==='/resolve')return r.fulfill({json:{kind:'album',title:'Album',artist:'Artist',tracks:[1,2,3].map(n=>({url:'https://soundcloud.com/x/'+n}))},headers:{'access-control-allow-origin':'*'}});
        calls++;return r.abort('connectionreset');
      });
      await p.goto(base+'/app/');const form=p.locator('#side-link-import form');await form.locator('input').fill('https://soundcloud.com/x/sets/album');await form.locator('[type=submit]').click();
      await p.waitForFunction(()=>document.querySelector('#side-link-import .link-import-status').textContent.includes('Автоматический повтор не помог'));
      assert.equal(calls,2);assert.equal(await form.getAttribute('aria-busy'),'false');assert(!/запрещает/.test(await form.locator('.link-import-status').innerText()));
    });
    await check('lyrics transport recovers from blocked browser access through the fixed relay', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        let direct=0,relay=0;
        window.fetch=async url=>{if(String(url).startsWith('https://lrclib.net')){direct++;throw new TypeError('CORS blocked');}relay++;const u=new URL(url);if(!u.pathname.startsWith('/lyrics/'))throw Error('Unexpected URL');return Response.json({id:50,trackName:'Relay Song',artistName:'Artist',duration:10,plainLyrics:'Recovered through relay'});};
        const t={id:'relay',title:'Relay Song',artist:'Artist',duration:10};await (await import('/web/js/lyrics-auto.js')).ensureLyrics(t);
        return {direct,relay,text:t.lyrics?.text};
      });
      assert.deepEqual(result,{direct:1,relay:1,text:'Recovered through relay'});
    });
    await check('planner balances artists and recognizes combined artist-title metadata', async ctx=>{
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const {searchLyrics}=await import('/web/js/lyrics-search.js');let active=0,peak=0;
        const record={id:1,trackName:'Long Song Title',artistName:'Real Artist',duration:200,plainLyrics:'Fixture text'};
        window.fetch=async url=>{const u=new URL(url);peak=Math.max(peak,++active);await new Promise(r=>setTimeout(r,10));active--;return u.searchParams.get('artist_name')==='Real Artist'?Response.json([record]):Response.json([]);};
        const extracted=(await import('/web/js/lyrics-auto.js')).candidates({artist:'Uploader',title:'Long Song Title',name:'Real Artist - Long Song Title.mp3'});
        const balanced=await searchLyrics({candidates:[{artist:'Uploader',title:'Song (Part II)'},{artist:'Uploader',title:'Song'},{artist:'Uploader',title:'More Noise'},{artist:'Real Artist',title:'Long Song Title'}],duration:200});
        window.fetch=async url=>new URL(url).searchParams.has('q')?Response.json([record]):Response.json([]);
        const combined=await searchLyrics({candidates:[{artist:'Uploader',title:'Real Artist Long Song Title'}],duration:200});
        return {filename:extracted.some(c=>c.artist==='Real Artist'&&c.title==='Long Song Title'),balanced:balanced.record?.id,combined:combined.record?.artistName,inferred:combined.record?._inferred,peak};
      });
      assert(result.filename);assert.equal(result.balanced,1);assert.equal(result.combined,'Real Artist');assert.equal(result.inferred,true);assert(result.peak<=2);
    });
    await check('plain provider lyrics need not contain the song title and failures are not cached as misses', async ctx=>{
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const auto=await import('/web/js/lyrics-auto.js'),db=await import('/web/js/db.js');
        window.fetch=async url=>String(url).includes('api.lyrics.ovh')?Response.json({lyrics:'First fixture line with words\nSecond fixture line with words\nThird fixture line with words\nFourth fixture line with words'}):new Response('',{status:404});
        const t={id:'no-title',title:'Different Song Title',artist:'Artist',duration:10};await auto.ensureLyrics(t);
        window.fetch=async url=>String(url).includes('lrclib.net')?Response.json([]):new Response('Service down',{status:503});
        const failed={id:'failed',title:'Failed Song',artist:'Artist',duration:10};await auto.ensureLyrics(failed);
        return {source:t.lyrics?.source,state:failed._ly,miss:!!(await db.lyGet('v10|artist|failed song|10'))?.miss};
      });
      assert.deepEqual(result,{source:'lyrics.ovh',state:'error',miss:false});
    });
    await check('background search retries a temporary failure without a new import',async ctx=>{
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      await p.evaluate(async()=>{
        const s=await import('/web/js/state.js');s.state.settings.autoLyrics=true;
        window.fetch=async url=>String(url).includes('lrclib.net')?Response.json([]):new Response('Down',{status:503});
        const t={id:'retry-job',title:'Retry Song',artist:'Artist',duration:10};s.state.tracks.set(t.id,t);window.retryTrack=t;
        (await import('/web/js/lyrics-background.js')).initBackgroundLyrics();
      });
      await p.waitForFunction(()=>retryTrack._ly==='error',{},{timeout:20000});
      await p.evaluate(()=>{window.fetch=async()=>Response.json({id:99,trackName:'Retry Song',artistName:'Artist',duration:10,plainLyrics:'Recovered automatically'});});
      await p.waitForFunction(()=>retryTrack.lyrics?.text==='Recovered automatically',{},{timeout:20000});
      assert.equal(await p.locator('#toasts').innerText(),'');
    });
    await check('catalog resolves TBK and uploader colin, persists identity and preserves manual edits', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const s = await import('/web/js/state.js'), db = await import('/web/js/db.js');
        const auto = await import('/web/js/lyrics-auto.js'), search = await import('/web/js/lyrics-search.js');
        const record = {id:10780734,trackName:'Schachter',artistName:'TIEFBASSKOMMANDO',duration:223,syncedLyrics:'[00:00.00]Test line one\n[00:10.00]Test line two'};
        let rows = [record], calls = 0;
        window.fetch = async url => { calls++; const u = new URL(url); return u.pathname.endsWith('/search') && !u.searchParams.has('artist_name') ? Response.json(rows) : new Response('',{status:404}); };
        const t = {id:'tbk',artist:'colin',title:'Tbk - Schachter',duration:223};
        s.state.tracks.set(t.id,t);s.touchLibrary();s.derived();
        await db.lySet('v8|colin|tbk - schachter|223',{miss:true,at:Date.now()});
        await auto.ensureLyrics(t);
        const first = {artist:t.artist,title:t.title,lines:t.lyrics?.lines.length,sure:t.lyrics?.sure};
        const options={candidates:[{artist:'TBK',title:'Schachter'}],duration:223};
        rows=[record,{...record,id:2,artistName:'Other artist'}]; const ambiguous=await search.searchLyrics(options);
        rows=[record]; const unknownDuration=await search.searchLyrics({...options,duration:0});
        const wrongVersion=await search.searchLyrics({...options,variant:'fast'});
        s.state.tagEdits.tbk={artist:'My Artist'};s.touchLibrary();s.derived();
        return {first,ambiguous:!!ambiguous.record,unknownDuration:!!unknownDuration.record,wrongVersion:!!wrongVersion.record,manual:t.artist};
      });
      assert.deepEqual(result,{first:{artist:'TIEFBASSKOMMANDO',title:'Schachter',lines:2,sure:false},ambiguous:false,unknownDuration:false,wrongVersion:false,manual:'My Artist'});
      await p.reload();
      const restored = await p.evaluate(async () => {
        const s=await import('/web/js/state.js');await (await import('/web/js/track-identity.js')).loadCatalogIdentities();
        const t={id:'tbk',artist:'colin',title:'Tbk - Schachter',duration:223};s.state.tracks.set(t.id,t);s.touchLibrary();s.derived();
        let requests=0;window.fetch=async()=>{requests++;throw Error('Must use cache');};
        await (await import('/web/js/lyrics-auto.js')).ensureLyrics(t);
        return {artist:t.artist,title:t.title,lines:t.lyrics?.lines.length,requests};
      });
      assert.deepEqual(restored,{artist:'TIEFBASSKOMMANDO',title:'Schachter',lines:2,requests:0});
    });
    await check('SoundCloud retries 429 once, respects long cooldowns and cancels waiting', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const {downloadAudio}=await import('/web/js/link-download.js');let calls=0,waits=[];
        window.fetch=async()=>++calls===1?Response.json({error:'Limited'},{status:429,headers:{'Retry-After':'1'}}):new Response(new Uint8Array([1,2]),{headers:{'content-type':'audio/mp4'}});
        const file=await downloadAudio('https://soundcloud.com/x/y',{onWait:n=>waits.push(n)});const recovered={calls,waits,size:file.size};
        calls=0;window.fetch=async()=>{calls++;return Response.json({error:'Limited'},{status:429,headers:{'Retry-After':'120'}});};
        let status;try{await downloadAudio('https://soundcloud.com/x/y');}catch(e){status=e.status;}
        const long={calls,status};
        calls=0;window.fetch=async()=>{calls++;return Response.json({error:'Limited'},{status:429,headers:{'Retry-After':'1'}});};
        let exhausted;try{await downloadAudio('https://soundcloud.com/x/y');}catch(e){exhausted=e.status;}
        const bounded={calls,status:exhausted};
        calls=0;const ctl=new AbortController();setTimeout(()=>ctl.abort(),100);let cancelled=false;
        try{await downloadAudio('https://soundcloud.com/x/y',{signal:ctl.signal});}catch(e){cancelled=e.name==='AbortError';}
        return {recovered,long,bounded,cancelled,cancelCalls:calls};
      });
      assert.deepEqual(result,{recovered:{calls:2,waits:[1],size:2},long:{calls:1,status:429},bounded:{calls:2,status:429},cancelled:true,cancelCalls:1});
    });
    await check('album download stops on a service cooldown instead of hitting remaining tracks', async ctx => {
      const p=await ctx.newPage();await p.route('https://www.gstatic.com/firebasejs/**',r=>r.abort());let calls=0;
      await p.route('https://purocielo-audio-service.pipeddahlia1.chatgpt.site/**',r=>{
        const headers={'access-control-allow-origin':'*','access-control-expose-headers':'Retry-After'};
        if(new URL(r.request().url()).pathname==='/resolve')return r.fulfill({json:{kind:'album',title:'Album',artist:'Artist',tracks:[1,2,3].map(n=>({url:'https://soundcloud.com/x/'+n}))},headers});
        calls++;return r.fulfill({status:429,json:{error:'Limited',retryAfter:120},headers:{...headers,'Retry-After':'120'}});
      });
      await p.goto(base+'/app/');const form=p.locator('#side-link-import form');await form.locator('input').fill('https://soundcloud.com/x/sets/album');await form.locator('[type=submit]').click();
      await p.waitForFunction(()=>document.querySelector('#side-link-import .link-import-status').textContent.includes('ограничил'));
      assert.equal(calls,1);assert.equal(await form.getAttribute('aria-busy'),'false');
    });
    await check('background lyrics queue is silent, serial and respects offline and disabled settings', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      await p.evaluate(async () => {
        const s = await import('/web/js/state.js');
        let online = false, active = 0, peak = 0, calls = [];
        Object.defineProperty(navigator, 'onLine', {configurable:true,get:()=>online});
        window.fetch = async url => {
          const title = new URL(url).searchParams.get('track_name');
          calls.push(title); peak = Math.max(peak, ++active);
          await new Promise(r => setTimeout(r, 120)); active--;
          return Response.json({id:title,trackName:title,artistName:'Artist',duration:10,plainLyrics:'Lyrics for '+title});
        };
        s.state.settings.autoLyrics = false;
        (await import('/web/js/lyrics-background.js')).initBackgroundLyrics();
        const add = (id, lyrics) => s.state.tracks.set(id,{id,artist:'Artist',title:id,duration:10,lyrics});
        add('First'); add('Second'); add('Own',{type:'plain',text:'My lyrics',source:'manual'}); add('Removed');
        s.touchLibrary(); s.state.tracks.delete('Removed');
        window.bg = {s,calls,peak:()=>peak,online:()=>{online=true;window.dispatchEvent(new Event('online'));}};
      });
      await p.waitForTimeout(400); assert.equal(await p.evaluate(()=>bg.calls.length),0);
      await p.evaluate(()=>{bg.s.state.settings.autoLyrics=true;bg.s.emit('settings','autoLyrics');});
      await p.waitForTimeout(400); assert.equal(await p.evaluate(()=>bg.calls.length),0);
      await p.evaluate(()=>bg.online());
      await p.waitForFunction(()=>bg.s.state.tracks.get('Second').lyrics);
      assert.deepEqual(await p.evaluate(()=>({calls:bg.calls,peak:bg.peak(),own:bg.s.state.tracks.get('Own').lyrics.text})),{calls:['First','Second'],peak:1,own:'My lyrics'});
      await p.evaluate(()=>bg.s.touchLibrary()); await p.waitForTimeout(400);
      assert.equal(await p.evaluate(()=>bg.calls.length),2);
      assert.equal(await p.locator('.modal').count(),0);
      assert.equal(await p.locator('#toasts').innerText(),'');
      assert.equal(await p.evaluate(async()=>!!(await (await import('/web/js/db.js')).lyGet('ok|artist|first|10'))?.ly),true);
    });
    await check('mini-player recovers the same track after stop and refreshes metadata', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      await p.evaluate(async () => {
        const s = await import('/web/js/state.js'), player = await import('/web/js/player.js'), mini = await import('/web/js/miniwin.js');
        Object.defineProperty(window, 'documentPictureInPicture', { value: undefined, configurable: true });
        const buffer = new ArrayBuffer(44 + 16000), v = new DataView(buffer), bytes = new Uint8Array(buffer);
        const text = (at, s) => [...s].forEach((c, i) => bytes[at + i] = c.charCodeAt(0));
        text(0, 'RIFF'); v.setUint32(4, buffer.byteLength - 8, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true);
        v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
        v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, 16000, true);
        Object.assign(s.state.settings, { autoLyrics: false, normalize: false });
        s.state.tracks.set('song', { id: 'song', title: 'Before', artist: 'Artist', url: URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' })), duration: 1 });
        window.fixture = { s, player }; player.playList(['song']);
        document.querySelector('#open').onclick = () => mini.toggleMiniWindow();
      });
      const popupPromise = ctx.waitForEvent('page'); await p.locator('#open').click(); const popup = await popupPromise;
      await popup.locator('.pp').waitFor();
      await p.evaluate(() => fixture.player.stop()); await popup.locator('.empty').waitFor();
      await p.evaluate(() => fixture.player.playList(['song'])); await popup.locator('.pp').waitFor({ timeout: 3000 });
      await p.evaluate(() => { fixture.s.state.tracks.get('song').title = 'After edit'; fixture.s.emit('track-meta'); });
      assert.equal(await popup.locator('.t b').innerText(), 'After edit');
    });
    await check('repeated media play/pause commands are idempotent', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const handlers = {};
        Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: { setActionHandler: (name, fn) => handlers[name] = fn, setPositionState() {} } });
        const s = await import('/web/js/state.js'), player = await import('/web/js/player.js');
        s.state.tracks.set('song', { id: 'song' }); player.P.queue = ['song']; player.P.idx = 0;
        let paused = true;
        Object.defineProperty(player.audio, 'paused', { get: () => paused });
        player.audio.play = async () => { paused = false; }; player.audio.pause = () => { paused = true; };
        handlers.play(); handlers.play(); const afterPlay = paused;
        handlers.pause(); handlers.pause(); return { afterPlay, afterPause: paused };
      });
      assert.deepEqual(result, { afterPlay: false, afterPause: true });
    });
    await check('downloaded artwork survives reload, duplicate import and lyrics attachment', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const s = await import('/web/js/state.js'), db = await import('/web/js/db.js');
        const importer = await import('/web/js/importer.js'), dl = await import('/web/js/link-download.js');
        const buffer = new ArrayBuffer(44 + 16000), v = new DataView(buffer), bytes = new Uint8Array(buffer);
        const text = (at, s) => [...s].forEach((c, i) => bytes[at + i] = c.charCodeAt(0));
        text(0, 'RIFF'); v.setUint32(4, buffer.byteLength - 8, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true);
        v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
        v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, 16000, true);
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8;
        canvas.getContext('2d').fillRect(0, 0, 8, 8);
        const art = await new Promise(r => canvas.toBlob(r));
        const realFetch = window.fetch;
        let artMode = 'good';
        window.fetch = async (url, options) => {
          if (String(url).startsWith('blob:')) return realFetch(url, options);
          if (String(url).includes('/download')) return new Response(buffer, { headers: { 'Content-Type': 'audio/wav', 'Content-Disposition': 'attachment; filename="Cover test.wav"', 'X-Puro-Artwork': '/artwork?url=fixture' } });
          if (artMode === 'bad') return new Response('unavailable', { status: 503 });
          if (artMode === 'oversize') return new Response(new Uint8Array(2 * 1024 * 1024 + 1), { headers: { 'Content-Type': 'image/png' } });
          return new Response(art, { headers: { 'Content-Type': 'image/png' } });
        };
        let artworkURL;
        const file = await dl.downloadAudio('https://soundcloud.com/artist/track', { onArtworkURL: u => { artworkURL = u; } });
        const first = await importer.importDownloadedAudio(file);
        const coverBlob = await dl.downloadArtwork(artworkURL);
        const updated = await importer.importDownloadedAudio(file, { coverBlob });
        s.derived(); const track = [...s.state.tracks.values()][0];
        const rendered = await createImageBitmap(await (await realFetch(track.cover)).blob()); rendered.close();
        await importer.importFiles([new File(['[00:00.00]Lyrics'], 'Cover test.lrc')]);
        const saved = await db.getFileChecked(track.id);
        s.state.covers.t[track.id] = 'data:image/png;base64,custom';
        await importer.importDownloadedAudio(file, { coverBlob }); s.derived();
        const customPreserved = track.cover === s.state.covers.t[track.id];
        delete s.state.covers.t[track.id]; s.touchLibrary(); s.derived();
        const before = track.cover;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function () { throw new DOMException('Full', 'QuotaExceededError'); };
        let storageRejected = false;
        try { await importer.importDownloadedAudio(file, { coverBlob }); } catch { storageRejected = true; }
        finally { IDBObjectStore.prototype.put = put; }
        artMode = 'bad'; const failed = await dl.downloadArtwork(artworkURL);
        artMode = 'oversize'; const oversized = await dl.downloadArtwork(artworkURL);
        const controller = new AbortController(); controller.abort(); let aborted = false;
        try { await dl.downloadArtwork(artworkURL, { signal: controller.signal }); } catch (e) { aborted = e.name === 'AbortError'; }
        window.fetch = realFetch;
        return { first, updated, count: s.state.tracks.size, savedCover: saved.coverBlob?.size, lyrics: saved.lrc,
          customPreserved, storageRejected, unchanged: track.cover === before, failed, oversized, aborted };
      });
      assert.equal(result.first.added, true); assert.equal(result.updated.coverUpdated, true); assert.equal(result.count, 1);
      assert(result.savedCover > 0); assert.equal(result.lyrics, '[00:00.00]Lyrics');
      assert(result.customPreserved && result.storageRejected && result.unchanged && result.aborted);
      assert.equal(result.failed, null); assert.equal(result.oversized, null);
      await p.reload();
      const restored = await p.evaluate(async () => {
        const s = await import('/web/js/state.js'), importer = await import('/web/js/importer.js');
        const original = window.fetch;
        window.fetch = (url, options) => { if (!String(url).startsWith('blob:')) throw new Error('Offline'); return original(url, options); };
        await importer.restoreLibrary(); s.derived(); const track = [...s.state.tracks.values()][0];
        const image = await createImageBitmap(await (await fetch(track.cover)).blob());
        const result = { count: s.state.tracks.size, width: image.width, lyrics: track.hasLrc }; image.close(); return result;
      });
      assert.deepEqual(restored, { count: 1, width: 8, lyrics: true });
    });
    await check('lyrics search enters loading immediately, retries cached misses and keeps one request', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const { ensureLyrics, candidates } = await import('/web/js/lyrics-auto.js');
        const { state } = await import('/web/js/state.js'), { lySet } = await import('/web/js/db.js');
        const t = { id: 'lyrics-test', title: 'Song', artist: 'Artist', duration: 10 };
        await lySet('v10|artist|song|10', { miss: true, at: Date.now() });
        let calls = 0, release;
        const gate = new Promise(r => { release = r; });
        window.fetch = async () => { calls++; await gate; return Response.json({ id: 1, trackName: 'Song', artistName: 'Artist', duration: 10, syncedLyrics: '[00:00.00]Hello\n[00:05.00]World' }); };
        const first = ensureLyrics(t), loading = t._ly;
        const second = ensureLyrics(t, { retryMiss: true });
        await new Promise(r => setTimeout(r, 50)); release();
        const found = await first; await second;
        state.settings.autoLyrics = false;
        const disabled = { id: 'disabled', title: 'No lookup', artist: 'Artist' }; await ensureLyrics(disabled, { retryMiss: true });
        state.settings.autoLyrics = true;
        await lySet('manual:manual', { text: 'My own lyrics' });
        const manual = { id: 'manual', title: 'Manual', artist: 'Artist' }; await ensureLyrics(manual, { retryMiss: true });
        const beforeError = calls; window.fetch = async () => { throw new TypeError('Network unavailable'); };
        const err = { id: 'error', title: 'Error', artist: 'Artist' }; await ensureLyrics(err);
        return { loading, same: first === second, found, calls: beforeError, lyrics: t.lyrics?.lines?.length, disabled: disabled._ly,
          manual: manual.lyrics?.text, error: err._ly, candidate: candidates({ title: 'Real Artist - Song [remix]', artist: 'Upload Channel' })[0] };
      });
      assert.deepEqual(result, { loading: 'loading', same: true, found: true, calls: 1, lyrics: 2, disabled: 'none', manual: 'My own lyrics', error: 'error', candidate: { artist: 'Real Artist', title: 'Song' } });
    });
    await check('SoundCloud albums keep covers and ordering, deduplicate and preserve partial cancellation', async ctx => {
      const p = await ctx.newPage(); await p.route('https://www.gstatic.com/firebasejs/**', r => r.abort());
      const wav = Buffer.alloc(44 + 16000); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
      wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(16000,40);
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
      const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Disposition, X-Puro-Artwork' };
      let mode = 'normal', hold, held;
      await p.route('https://purocielo-audio-service.pipeddahlia1.chatgpt.site/**', async r => {
        if (mode === 'offline') return r.abort();
        const path = new URL(r.request().url()).pathname;
        if (path.startsWith('/lyrics/')) return r.fulfill({ json: [], headers });
        if (path === '/resolve') return r.fulfill({ json: { kind: 'album', title: 'Test Album', artist: 'Artist', artwork: '/artwork?url=fixture', tracks: [1,2,3].map(i => ({ url: `https://soundcloud.com/artist/${mode === 'cancel' ? 'new' : 'song'}${i}` })).concat([{ url: null }]) }, headers });
        if (path === '/artwork') return r.fulfill({ body: png, contentType: 'image/png', headers });
        const name = r.request().postDataJSON().url.split('/').pop();
        if (mode === 'cancel' && name === 'new2') { held(); await new Promise(resolve => { hold = resolve; }); return r.abort().catch(() => {}); }
        return r.fulfill({ body: wav, contentType: 'audio/wav', headers: { ...headers, 'content-disposition': `attachment; filename="Artist - ${name}.wav"` } });
      });
      await p.goto(base + '/app/'); const form = p.locator('#side-link-import form');
      const submit = async () => { await form.locator('input').fill('https://soundcloud.com/artist/sets/album'); await form.locator('[type=submit]').click(); };
      const done = () => p.waitForFunction(() => document.querySelector('#side-link-import form').getAttribute('aria-busy') === 'false');
      await submit(); await done(); assert.match(await form.locator('.link-import-status').innerText(), /добавлено 3, уже в медиатеке 0, недоступно 1/);
      await submit(); await done(); assert.match(await form.locator('.link-import-status').innerText(), /добавлено 0, уже в медиатеке 3/);
      mode = 'offline'; await p.reload(); await p.evaluate(() => { location.hash = '#/library/albums'; });
      await p.waitForFunction(() => document.querySelector('#view').textContent.includes('Test Album'));
      const records = await p.evaluate(async () => (await (await import('/web/js/db.js')).allFiles()).map(r => ({ title: r.albumInfo?.title, position: r.albumInfo?.position, cover: r.coverBlob?.size > 0 })));
      assert.deepEqual(records.map(r => r.position).sort(), [1,2,3]); assert(records.every(r => r.title === 'Test Album' && r.cover));
      mode = 'cancel'; const waiting = new Promise(r => { held = r; }); await submit(); await waiting;
      await form.locator('[data-link-cancel]').click(); hold(); await done();
      assert.match(await form.locator('.link-import-status').innerText(), /Загрузка отменена.*Сохранено: 1/);
      assert.equal(await p.evaluate(async () => (await (await import('/web/js/db.js')).allFiles()).length), 4);
    });
    await check('lyrics matching rejects wrong artists and unsafe timing while preserving real titles', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const { cleanTitle, pickBest, searchLyrics, recordingVariant } = await import('/web/js/lyrics-search.js');
        const { candidates } = await import('/web/js/lyrics-auto.js');
        const record = { id: 1, trackName: 'Song', artistName: 'Artist', duration: 10, syncedLyrics: '[00:00.00]One\n[00:05.00]Two', _sure: true };
        const normal = pickBest([record], 10), remix = pickBest([record], 10, 'remix'), unknown = pickBest([record], 0);
        const far = pickBest([{ ...record, syncedLyrics: '[00:00.00]One\n[09:00.00]Too late' }], 10);
        let calls = 0;
        window.fetch = async url => {
          calls++;
          if (String(url).includes('/get?')) return new Response('Unavailable', { status: 503 });
          return Response.json([{ ...record, id: 2, artistName: 'Someone Else' }, record]);
        };
        const recovered = await searchLyrics({ candidates: [{ artist: 'Artist', title: 'Song' }], duration: 10 });
        window.fetch = async () => Response.json([{ ...record, id: 2, artistName: 'Someone Else' }]);
        const wrong = await searchLyrics({ candidates: [{ artist: 'Artist', title: 'Song' }], duration: 10 });
        window.fetch = async () => Response.json(record);
        const rejected = await searchLyrics({ candidates: [{ artist: 'Artist', title: 'Song' }], duration: 10, bad: [1] });
        return { title: cleanTitle('Song (Part II) [Official Audio]'), candidates: candidates({ title: 'Artist - Song (Part II) [Official Audio]', artist: 'Upload Channel' }).slice(0,2),
          variant: recordingVariant('Song (sped up remix)'), normal: !!normal?.syncedLyrics, remix: remix?.syncedLyrics, unknown: unknown?.syncedLyrics,
          far: far?.syncedLyrics, recovered: recovered.record?.id, calls, wrong: wrong.record, rejected: rejected.record };
      });
      assert.equal(result.title, 'Song (Part II)'); assert.equal(result.variant, 'fast+remix');
      assert.deepEqual(result.candidates, [{ artist: 'Artist', title: 'Song (Part II)' }, { artist: 'Artist', title: 'Song' }]);
      assert(result.normal); assert.equal(result.remix, null); assert.equal(result.unknown, null); assert.equal(result.far, null);
      assert.equal(result.recovered, 1); assert(result.calls >= 2 && result.calls <= 5); assert.equal(result.wrong, null); assert.equal(result.rejected, null);
    });
    await check('lyrics fallback survives provider failure and late responses preserve manual edits', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const { ensureLyrics, setManualLyrics } = await import('/web/js/lyrics-auto.js');
        let aborted = 0;
        window.fetch = async (url, options = {}) => {
          if (String(url).includes('lrclib.net')) throw new TypeError('First provider down');
          if (String(url).includes('lyrist.vercel.app')) return Response.json({ title: 'Fallback Song', artist: 'Artist', lyrics: 'Fallback Song\nTest lyric line' });
          if (String(url).includes('api.lyrics.ovh')) return new Response('', { status: 404 });
          return new Promise((resolve, reject) => { options.signal?.addEventListener('abort', () => { aborted++; reject(new DOMException('Cancelled', 'AbortError')); }, { once: true }); });
        };
        const t = { id: 'fallback', title: 'Fallback Song', artist: 'Artist', duration: 10 };
        const found = await ensureLyrics(t), fallback = t.lyrics?.source;
        let release, started;
        const waiting = new Promise(r => { started = r; });
        window.fetch = async () => { started(); await new Promise(r => { release = r; }); return Response.json({ id: 3, trackName: 'Edited Song', artistName: 'Artist', duration: 10, plainLyrics: 'Stale result' }); };
        const edited = { id: 'manual-race', title: 'Edited Song', artist: 'Artist', duration: 10 };
        const search = ensureLyrics(edited); await waiting; await setManualLyrics(edited, 'My own words'); release(); await search;
        let external = 0, primary = 0;
        window.fetch = async url => { if (!String(url).includes('lrclib.net')) external++; else primary++; return Response.json([]); };
        const next = { id: 'prefetch', title: 'Next Song', artist: 'Artist', duration: 10 };
        await ensureLyrics(next, { prefetch: true });
        return { found, fallback, aborted, manual: edited.lyrics?.text, source: edited.lyrics?.source, external, primary, prefetchState: next._ly || null };
      });
      assert(result.found); assert.equal(result.fallback, 'lyrist'); assert(result.aborted > 0);
      assert.equal(result.manual, 'My own words'); assert.equal(result.source, 'manual'); assert.equal(result.external, 0);
      assert.equal(result.prefetchState, null); // A provider cooldown may skip network requests altogether.
    });
    await check('verified plain lyrics display without slow providers and persist offline', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const found = await p.evaluate(async () => {
        const { ensureLyrics } = await import('/web/js/lyrics-auto.js');
        let other = 0;
        window.fetch = async url => {
          if (!String(url).includes('lrclib.net')) { other++; throw new Error('Must not wait for another source'); }
          return Response.json({ id: 91, trackName: 'Plain Song', artistName: 'Artist', duration: 10, plainLyrics: 'Saved lyric line' });
        };
        const t = { id: 'plain-test', title: 'Plain Song', artist: 'Artist', duration: 10 };
        await ensureLyrics(t); await new Promise(r => setTimeout(r, 50));
        return { text: t.lyrics?.text, other };
      });
      assert.deepEqual(found, { text: 'Saved lyric line', other: 0 });
      await p.reload();
      const saved = await p.evaluate(async () => {
        window.fetch = async () => { throw new Error('Offline'); };
        const { ensureLyrics } = await import('/web/js/lyrics-auto.js');
        const t = { id: 'plain-test', title: 'Plain Song', artist: 'Artist', duration: 10 };
        await ensureLyrics(t); return t.lyrics?.text;
      });
      assert.equal(saved, 'Saved lyric line');
    });
    await check('imported songs get lyrics before playback without opening the player', async ctx => {
      const p = await ctx.newPage(); await p.route('https://www.gstatic.com/firebasejs/**', r => r.abort());
      const wav = Buffer.alloc(44 + 160000); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
      wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(160000,40);
      await p.route('https://music.example/**', r => r.fulfill({ body: wav, contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' } }));
      let secondReady, calls = 0;
      const prefetched = new Promise(r => { secondReady = r; });
      await p.route('https://lrclib.net/api/**', async r => {
        calls++;
        const title = new URL(r.request().url()).searchParams.get('track_name');
        await r.fulfill({ json: { id: title === 'First Song' ? 101 : 102, trackName: title, artistName: 'Artist', duration: 10, syncedLyrics: `[00:00.00]${title}\n[00:05.00]Second line` }, headers: { 'access-control-allow-origin': '*' } });
        if (calls === 2) secondReady();
      });
      await p.goto(base + '/app/'); const form = p.locator('#side-link-import form');
      for (const name of ['First Song', 'Second Song']) {
        await form.locator('input').fill('https://music.example/' + encodeURIComponent('Artist - ' + name + '.wav'));
        await form.locator('[type=submit]').click();
        await p.waitForFunction(() => document.querySelector('#side-link-import form').getAttribute('aria-busy') === 'false');
      }
      await p.evaluate(() => { location.hash = '#/library/songs'; });
      let timeout;
      try { await Promise.race([prefetched, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Next song was not prepared')), 6000); })]); }
      finally { clearTimeout(timeout); }
      assert.equal(calls, 2);
      assert.equal(await p.locator('#np').evaluate(el => el.classList.contains('open')), false);
      await p.locator('.row[data-track]').filter({ hasText: 'Second Song' }).click();
      await p.locator('#m-expand').click();
      await p.waitForFunction(() => document.querySelector('#np-lyrics').textContent.includes('Second Song'));
      assert.equal(calls, 2);
    });
    await check('Genius widget runs in isolation and cancellation preserves the player document', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        // Serve the same widget protocol locally: sandboxed opaque-origin frames
        // can bypass Playwright's network interception in Chromium.
        const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
        Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', { ...descriptor, set(value) {
          descriptor.set.call(this, value.replace(/https:\/\/genius\.com\/songs\/(123|124)\/embed\.js/g, (_, id) => location.origin + '/__genius-' + id + '.js'));
        } });
        const { geniusEmbed } = await import('/web/js/genius.js');
        const write = document.write, text = await geniusEmbed(123);
        const controller = new AbortController(), pending = geniusEmbed(124, 1000, controller.signal);
        const frame = document.querySelector('iframe');
        const sandbox = frame.getAttribute('sandbox');
        controller.abort(); const cancelled = await pending;
        await new Promise(r => setTimeout(r, 250));
        return { text, sandbox, cancelled, writeUnchanged: document.write === write, alive: !!document.querySelector('#open'), frames: document.querySelectorAll('iframe').length };
      });
      assert.deepEqual(result, { text: 'One\nTwo\nThree\nFour', sandbox: 'allow-scripts', cancelled: '', writeUnchanged: true, alive: true, frames: 0 });
    });
    await check('T and lyrics buttons hide and restore lyrics across layouts and saved settings', async ctx => {
      const p = await ctx.newPage(); await p.setViewportSize({ width: 1280, height: 900 });
      await p.route('https://www.gstatic.com/firebasejs/**', r => r.abort());
      await p.route('https://lrclib.net/api/**', r => r.fulfill({ json: { id: 501, trackName: 'Toggle Song', artistName: 'Artist', duration: 30, syncedLyrics: '[00:00.00]One\n[00:20.00]Two' }, headers: { 'access-control-allow-origin': '*' } }));
      const wav = Buffer.alloc(44 + 480000); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
      wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(480000,40);
      await p.route('https://music.example/**', r => r.fulfill({ body: wav, contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' } }));
      await p.goto(base + '/app/'); const form = p.locator('#side-link-import form');
      await form.locator('input').fill('https://music.example/Artist%20-%20Toggle%20Song.wav'); await form.locator('[type=submit]').click();
      await p.waitForFunction(() => document.querySelector('#side-link-import form').getAttribute('aria-busy') === 'false');
      await p.evaluate(() => { location.hash = '#/library/songs'; }); await p.locator('.row[data-track]').click(); await p.locator('#m-expand').click();
      await p.keyboard.press('KeyT');
      await p.waitForFunction(() => document.querySelector('.np').classList.contains('nolyr') && +getComputedStyle(document.querySelector('.np-side')).opacity < .01);
      assert.equal(await p.locator('#np-lyr-toggle').getAttribute('aria-pressed'), 'false');
      await p.keyboard.press('KeyT');
      await p.waitForFunction(() => !document.querySelector('.np').classList.contains('nolyr') && +getComputedStyle(document.querySelector('.np-side')).opacity > .99);
      await p.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', key: 't', repeat: true, bubbles: true })));
      assert.equal(await p.locator('#np-lyr-toggle').getAttribute('aria-pressed'), 'true');
      await p.locator('#np-lyr-toggle').click(); assert.equal(await p.locator('#np-lyr-toggle').getAttribute('aria-pressed'), 'false');
      await p.reload(); await p.locator('.row[data-track]').click(); await p.locator('#m-expand').click();
      assert.equal(await p.locator('#np-lyr-toggle').getAttribute('aria-pressed'), 'false');
      await p.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', key: 'е', bubbles: true })));
      assert.equal(await p.locator('#np-lyr-toggle').getAttribute('aria-pressed'), 'true');
      await p.keyboard.press('KeyQ'); await p.keyboard.press('KeyT');
      assert.equal(await p.locator('.np').getAttribute('data-pane'), 'lyrics');
      await p.locator('#np-close').click(); await form.locator('input').fill(''); await form.locator('input').press('t');
      assert.equal(await p.locator('.np').getAttribute('aria-hidden'), 'true'); assert.equal(await form.locator('input').inputValue(), 't');
      await p.locator('h1').first().click(); await p.keyboard.press('KeyT'); assert.equal(await p.locator('.np').getAttribute('aria-hidden'), 'false');
      await p.setViewportSize({ width: 390, height: 844 });
      await p.locator('#np-pane-toggle').click(); assert.equal(await p.locator('.np').getAttribute('data-pane'), 'player');
      await p.locator('#np-pane-toggle').click(); assert.equal(await p.locator('.np').getAttribute('data-pane'), 'lyrics');
      await p.keyboard.press('KeyT'); assert.equal(await p.locator('.np').getAttribute('data-pane'), 'player');
      await p.keyboard.press('KeyT'); assert.equal(await p.locator('.np').getAttribute('data-pane'), 'lyrics');
    });
    await check('repost channels become performers without changing IDs or manual edits', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const result = await p.evaluate(async () => {
        const s = await import('/web/js/state.js');
        const a = {id:'existing',artist:'☁ Slump Audios Station ☁',title:'lumioe - hating (toca) [slump]',album:'Mix',albumArtist:'Slump Audios Station'};
        const b = {id:'other',artist:'Slump Audios Station',title:'Other - Song',album:'Mix',albumArtist:'Slump Audios Station'};
        const c = {id:'real',artist:'Audioslave',title:'Like a Stone'};
        [a,b,c].forEach(t => s.state.tracks.set(t.id,t)); s.touchLibrary(); s.derived();
        const first = {artist:a.artist,title:a.title,id:a.id,sameAlbum:a._albumKey===b._albumKey,real:c.artist};
        s.state.tagEdits[a.id] = {artist:'My artist',title:'My title'}; s.touchLibrary(); s.derived();
        return {first,manual:[a.artist,a.title]};
      });
      assert.deepEqual(result,{first:{artist:'lumioe',title:'hating (toca)',id:'existing',sameAlbum:true,real:'Audioslave'},manual:['My artist','My title']});
    });
    await check('incomplete audio is rejected instead of entering the library', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      const message = await p.evaluate(async () => {
        window.fetch = async () => new Response(new Uint8Array(10), {headers:{'content-type':'audio/mpeg','content-length':'100'}});
        try { await (await import('/web/js/link-download.js')).downloadAudio('https://example.com/test.mp3'); return ''; }
        catch(e) { return e.message; }
      });
      assert.match(message,/не полностью/);
    });
    await check('late account lyrics are applied after the foreground deadline', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      await p.evaluate(async () => {
        const s = await import('/web/js/state.js'); s.state.settings.autoLyrics = false;
        const snap = data => ({ exists: () => !!data, data: () => data });
        const fs = { getFirestore: () => ({}), doc: (_, ...parts) => parts.join('/'),
          getDoc: async ref => {
            if (!ref.includes('/blobs/ly_')) return snap(null);
            await new Promise(r => setTimeout(r, 1800));
            return snap({kind:'ly',key:'artist|saved song|10',data:JSON.stringify({type:'plain',text:'Saved in account',source:'manual',sure:true})});
          }, onSnapshot: () => () => {}, setDoc: async () => {}, deleteDoc: async () => {} };
        window.__puroFirebase = [{ initializeApp: () => ({}) }, { getAuth: () => ({}),
          onAuthStateChanged: (_, cb) => queueMicrotask(() => cb({ uid: 'user' })), signInWithEmailAndPassword: async () => {} }, fs];
        const sync = await import('/web/js/sync.js'); await sync.signInEmail('test@example.com','test-only');
        window.fixture = { sync, t: {id:'late',artist:'Artist',title:'Saved Song',duration:10} };
      });
      await p.waitForFunction(() => fixture.sync.cloudReady());
      await p.evaluate(async () => { await (await import('/web/js/lyrics-auto.js')).ensureLyrics(fixture.t); });
      await p.waitForFunction(() => fixture.t.lyrics?.text === 'Saved in account');
      assert.equal(await p.evaluate(() => fixture.t.lyrics.source), 'manual');
    });
    await check('cloud covers persist and late Android files inherit all synced track data', async ctx => {
      const p = await ctx.newPage(); await p.goto(base + '/__fixture');
      await p.evaluate(async () => {
        window.PuroNative = {};
        const s = await import('/web/js/state.js'); const db = await import('/web/js/db.js');
        const key = 'Track.wav|100';
        const remote = { likes: [key], playlists: [{ id: 'p', name: 'Mix', ids: [key] }], plays: { [key]: 4 },
          tagEdits: { [key]: { title: 'Edited remotely' } }, blobs: { ct_test: 'cover-hash' }, updatedAt: 100, device: 'other' };
        const snap = data => ({ exists: () => !!data, data: () => data });
        const fs = { getFirestore: () => ({}), doc: (_, ...parts) => parts.join('/'),
          getDoc: async ref => snap(ref === 'sync/user' ? remote : ref.endsWith('/ct_test') ? { kind: 'ct', key, data: 'data:image/png;base64,aGVsbG8=' } : null),
          onSnapshot: () => () => {}, setDoc: async () => {}, deleteDoc: async () => {} };
        window.__puroFirebase = [{ initializeApp: () => ({}) }, { getAuth: () => ({}),
          onAuthStateChanged: (_, cb) => queueMicrotask(() => cb({ uid: 'user' })), signInWithEmailAndPassword: async () => {} }, fs];
        const sync = await import('/web/js/sync.js'); window.fixture = { s, db, key, sync };
        await sync.signInEmail('test@example.com', 'test-only');
      });
      await p.waitForFunction(() => !!window.fixture.s.state.covers.t[window.fixture.key]);
      assert(await p.evaluate(async () => !!(await fixture.db.kvGet('covers'))?.t[fixture.key]));
      const result = await p.evaluate(async () => {
        const { s, db } = fixture; const id = 'n:primary:Music/Track.wav';
        s.state.tracks.set(id, { id, name: 'Track.wav', size: 100, title: 'Original', artist: 'Artist', addedAt: 1, duration: 1 });
        s.touchLibrary();
        const result = { liked: s.state.likes.has(id), playlist: s.state.playlists[0].ids[0], plays: s.state.plays[id],
          edit: s.state.tagEdits[id]?.title, cover: s.state.covers.t[id], derived: s.derived().all[0].title };
        s.state.covers = { t: {}, a: {} }; await s.load(); result.restored = s.state.covers.t[id]; return result;
      });
      assert.equal(result.liked, true); assert.equal(result.playlist, 'n:primary:Music/Track.wav'); assert.equal(result.plays, 4);
      assert.equal(result.edit, 'Edited remotely'); assert.equal(result.derived, 'Edited remotely'); assert(result.cover); assert.equal(result.restored, result.cover);
    });
    await check('failed SDK hides inactive authentication controls and loading prevents native form navigation', async ctx => {
      let release; const gate = new Promise(r => release = r);
      await ctx.route('https://www.gstatic.com/firebasejs/**', async r => { await gate; await r.abort(); });
      const p = await ctx.newPage(); await p.goto(base + '/', { waitUntil: 'domcontentloaded' });
      assert(await p.locator('#auth-go').isDisabled());
      assert(await p.locator('#auth-form').evaluate(form => { const e = new Event('submit', { bubbles: true, cancelable: true }); form.dispatchEvent(e); return e.defaultPrevented; }));
      release(); await p.locator('#auth-off').waitFor({ state: 'visible' }); assert.equal(await p.locator('#auth-on').isVisible(), false);
    });
    await check('newly registered username appears without a reload', async ctx => {
      await ctx.addInitScript(() => window.authTest = { docs: {}, user: null, callback: null });
      await ctx.route('https://www.gstatic.com/firebasejs/**', r => {
        const file = r.request().url().split('/').pop();
        const code = file === 'firebase-app.js' ? 'export const initializeApp=()=>({});' : file === 'firebase-auth.js' ? `
          const t=window.authTest; export const getAuth=()=>({get currentUser(){return t.user}});
          export const onAuthStateChanged=(_,cb)=>{t.callback=cb;cb(null)};
          export const createUserWithEmailAndPassword=async(_,email)=>{t.user={uid:'new',email};t.callback(t.user);return {user:t.user}};
          export const updateProfile=async(u,p)=>Object.assign(u,p); export const sendEmailVerification=async()=>{};
          export class GoogleAuthProvider{} export class GithubAuthProvider{} export class OAuthProvider{}
        ` : `
          const t=window.authTest; export const getFirestore=()=>({}); export const doc=(_, ...p)=>p.join('/');
          const snap=k=>({exists:()=>!!t.docs[k],data:()=>t.docs[k]}); export const getDoc=async k=>snap(k);
          export const runTransaction=async(_,fn)=>fn({get:async k=>snap(k),set:(k,v)=>{t.docs[k]=v}});
        `;
        return r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: code });
      });
      const p = await ctx.newPage(); await p.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => !document.querySelector('#auth-go').disabled);
      await p.locator('#tab-up').click(); await p.locator('#auth-user').fill('listener_test'); await p.locator('#auth-name').fill('Listener');
      await p.locator('#auth-email').fill('test@example.com'); await p.locator('#auth-pass').fill('test-only-password'); await p.locator('#auth-go').click();
      await p.waitForFunction(() => document.querySelector('#me-nick').textContent === '@listener_test', undefined, { timeout: 3000 });
      assert.equal(await p.locator('#claim-box').isVisible(), false);
    });
    await check('session restores queue and seek position without autoplay', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const s=await import('/web/js/state.js'), player=await import('/web/js/player.js');
        const bytes=new Uint8Array(44+32000*20),v=new DataView(bytes.buffer);
        const txt=(o,t)=>[...t].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
        txt(0,'RIFF');v.setUint32(4,bytes.length-8,true);txt(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);txt(36,'data');v.setUint32(40,bytes.length-44,true);
        const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
        s.state.tracks.set('a',{id:'a',title:'A',url});s.state.tracks.set('b',{id:'b',title:'B',url});
        localStorage.setItem('puro-playback-v1',JSON.stringify({queue:['gone','a','b'],idx:2,position:8,shuffle:true,orig:['a','b'],repeat:'all'}));
        const ready=new Promise(r=>player.audio.addEventListener('seeked',r,{once:true}));
        const restored=player.restorePlayback();await ready;
        return {restored,queue:player.P.queue,idx:player.P.idx,paused:player.audio.paused,position:player.audio.currentTime};
      });
      assert.deepEqual(result,{restored:true,queue:['a','b'],idx:1,paused:true,position:8});
    });
    await check('two-point lyrics correction removes growing drift and survives reload', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const m=await import('/web/js/lyrics-timing.js'),db=await import('/web/js/db.js');
        const t={id:'drift'},correction=m.timingFromAnchors({lyric:10,audio:10},{lyric:110,audio:108});
        await db.lySet('off:drift',correction);await m.loadTiming(t);
        let invalid=false;try{m.timingFromAnchors({lyric:10,audio:5},{lyric:11,audio:100});}catch{invalid=true;}
        return {early:m.lyricTime(t,10),late:m.lyricTime(t,108),seek:m.audioTime(t,110),invalid};
      });
      assert.ok(Math.abs(result.early - 10) < 1e-8); assert.equal(result.late,110); assert.equal(result.seek,108); assert.equal(result.invalid,true);
    });
    await check('late timing cache read does not overwrite a new correction', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const db=await import('/web/js/db.js'),m=await import('/web/js/lyrics-timing.js');
        await db.lySet('off:race',{off:3,scale:1});const track={id:'race'};
        const pending=m.loadTiming(track);track._timing={off:.2,scale:.98};await pending;return track._timing;
      });
      assert.deepEqual(result,{off:.2,scale:.98});
    });
    await check('corrected LRC exports word and line times without applying the correction twice', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      const result=await p.evaluate(async()=>{
        const a=await import('/web/js/lyrics-auto.js'),t=await import('/web/js/lyrics-timing.js'),l=await import('/web/js/lrc.js');
        const track={id:'export-calibration',artist:'Artist',title:'Title',_timing:{scale:.98,off:.2},lyrics:{type:'synced',lines:[{t:10,text:'Hello world',words:[{text:'Hello',t:10},{text:'world',t:11}]},{t:110,text:'The end'}]}};
        const raw=a.rawLyrics(track),parsed=l.parseLrc(raw);await a.setManualLyrics(track,raw);
        return {first:parsed.lines[0].t,last:parsed.lines[1].t,word:parsed.lines[0].words[1].t,seek:t.audioTime(track,track.lyrics.lines[1].t)};
      });
      assert.deepEqual(result,{first:10,last:108,word:10.98,seek:108});
    });
    await check('batch metadata undo survives restart and protects later edits; diagnostics omit content', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      await p.evaluate(async()=>{
        const s=await import('/web/js/state.js');s.state.tracks.set('a',{id:'a',title:'PRIVATE SONG',artist:'Old',album:'Old album',year:'2000'});s.state.tracks.set('b',{id:'b',title:'B',artist:'Old'});
        (await import('/web/js/batch-tags.js')).openBatchTags();
      });
      await p.locator('[data-all]').check();await p.locator('[data-enable=artist]').check();await p.locator('[data-field=artist]').fill('New artist');await p.getByRole('button',{name:'Сохранить',exact:true}).click();
      await p.waitForFunction(()=>!document.querySelector('[data-all]'));
      await p.evaluate(async()=>{(await import('/web/js/state.js')).flushSave();});
      await p.reload();
      const result=await p.evaluate(async()=>{
        const s=await import('/web/js/state.js'),m=await import('/web/js/batch-tags.js'),d=await import('/web/js/diagnostics.js');
        await s.load();s.state.tracks.set('a',{id:'a',title:'PRIVATE SONG',artist:'Old'});s.state.tracks.set('b',{id:'b',title:'B',artist:'Old'});
        const before=s.state.tagEdits.a.artist;s.setTagEdit('b',{artist:'Later'});await m.undoBatchTags();
        d.recordDiagnostic('download-failed');d.recordDiagnostic('PRIVATE SONG');
        return {before,a:s.state.tagEdits.a||null,b:s.state.tagEdits.b.artist,report:JSON.stringify(d.diagnosticReport())};
      });
      assert.equal(result.before,'New artist');assert.equal(result.a,null);assert.equal(result.b,'Later');assert.ok(!result.report.includes('PRIVATE'));assert.ok(result.report.includes('download-failed'));
    });
    await check('persistent download queue does not auto-download after restart and retries explicitly', async ctx => {
      const p=await ctx.newPage();await p.goto(base+'/__fixture');
      await p.evaluate(()=>localStorage.setItem('puro-download-queue-v1',JSON.stringify([{id:'interrupted',url:'https://example.test/song.mp3',status:'active'}])));
      let calls=0;await ctx.route('https://example.test/**',r=>{calls++;return r.fulfill({status:503,body:'unavailable'});});
      await p.evaluate(async()=>{(await import('/web/js/link-import.js')).openDownloadQueue();});
      await p.waitForTimeout(300);assert.equal(calls,0);await p.getByRole('button',{name:'Повторить',exact:true}).click();
      await p.waitForFunction(()=>JSON.parse(localStorage.getItem('puro-download-queue-v1'))[0].status==='failed');assert.equal(calls,1);
      await p.reload();await p.evaluate(async()=>{(await import('/web/js/link-import.js')).openDownloadQueue();});await p.waitForTimeout(300);assert.equal(calls,1);
      assert.equal(await p.getByRole('button',{name:'Повторить',exact:true}).count(),1);
    });
  } finally { await browser.close(); await new Promise(r => server.close(r)); }
  assert.deepEqual(failures, [], 'Regressions failed: ' + failures.join(', '));
})().catch(e => { console.error(e); server.close(); process.exit(1); });
