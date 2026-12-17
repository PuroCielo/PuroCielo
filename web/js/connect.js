import {state,on,getTrack} from './state.js';
import {P,audio,current,isPlaying,playList,playTrackInQueue,removeFromQueue,next,prev,toggle,seek,setVolume} from './player.js';
import {connectStore,pkeyOf,sync} from './sync.js';
import {openModal,toast} from './ui.js';
import {esc,fmtTime} from './util.js';

let host=null, remote=null;
const fresh = x => x && Math.abs(Date.now()-x.at)<30000;
function stopHost(){
    const h=host;
    if(!h)return;
    host=null; h.off(); clearInterval(h.timer); clearTimeout(h.pending);
    h.api.clear(h.session).catch(()=>{});
}
function publish(){
    if(!host)return;
    const h=host;
    clearTimeout(h.pending);
    h.pending=setTimeout(()=>{
        if(host!==h)return;
        const t=current(), start=Math.max(0,P.idx);
        h.api.put('host',{session:h.session,at:Date.now(),playing:isPlaying(),position:audio.currentTime||0,
            volume:audio.muted?0:audio.volume, key:t?pkeyOf(t):'',title:t?t.artist+' — '+t.title:'Нет трека',
            queue:P.queue.slice(start,start+25).map((id,i)=>{const a=getTrack(id);return {index:start+i,key:a?pkeyOf(a):'',title:a?a.artist+' — '+a.title:'—'};})})
            .catch(()=>{if(host===h){stopHost();toast('Нет связи с Puro Connect','warn')}});
    },180);
}
function startHost(api){
    const session=crypto.randomUUID();
    let seen='';
    const h=host={api,session,off:()=>{},timer:setInterval(publish,12000)};
    h.off=api.watch('cmd',c=>{
        if(host!==h||!fresh(c)||c.session!==session||!c.id||c.id===seen)return;
        seen=c.id;
        const t=getTrack(P.queue[c.index]);
        if(c.op==='pause' && current() && c.key===pkeyOf(current()))audio.pause();
        if(c.op==='toggle')toggle();
        if(c.op==='next')next();
        if(c.op==='prev')prev();
        if(c.op==='volume' && Number.isFinite(c.value))setVolume(Math.min(1,Math.max(0,c.value)));
        if(t && Number.isInteger(c.index) && pkeyOf(t)===c.key){
            if(c.op==='select')playTrackInQueue(c.index);
            if(c.op==='remove' && c.index>P.idx)removeFromQueue(c.index);
        }
        publish();
    },()=>{if(host===h){stopHost();toast('Проверьте доступ к синхронизации','warn')}});
    publish();
}
for(const event of ['state','queue','track','volume'])on(event,publish);
audio.addEventListener('seeked',publish);
on('sync',()=>{if(host && host.api.uid!==sync.user?.uid)stopHost();if(remote && remote.uid!==sync.user?.uid)remote.close()});
window.addEventListener('pagehide',stopHost);

export function openConnect(){
    const api=connectStore();
    if(!api)return toast('Войдите в один аккаунт на обоих устройствах','info');
    const modal=openModal({title:'Puro Connect',html:'<div class="pc-panel"></div>'});
    const box=modal.el.querySelector('.pc-panel');
    let latest=null,off=()=>{},timer;
    const end=()=>{off();clearInterval(timer);observer.disconnect();if(remote?.close===close)remote=null};
    const close=()=>{end();modal.close()};
    const observer=new MutationObserver(()=>{if(modal.el.inert||!modal.el.isConnected)end()});
    observer.observe(modal.el,{attributes:true,attributeFilter:['inert']});
    remote={uid:api.uid,close};
    function draw(){
        if(host){box.innerHTML='<p>Это устройство принимает команды. Откройте Puro Connect на втором устройстве.</p><button data-op="stop">Отключить приём</button>';return}
        const r=latest;
        if(!fresh(r)){box.innerHTML='<p>Включите приём на устройстве, где играет музыка. Войдите в тот же аккаунт на втором устройстве и откройте этот экран.</p><p>Пока приём включён, через Firebase передаются названия, идентификаторы до 25 треков, позиция и громкость. Аудио остаётся на устройстве.</p><button data-op="host">Принимать команды здесь</button>';return}
        box.innerHTML='<b>'+esc(r.title)+'</b><p>'+fmtTime(r.position)+'</p><div><button data-op="prev">Назад</button> <button data-op="toggle">'+(r.playing?'Пауза':'Играть')+'</button> <button data-op="next">Далее</button></div><label>Громкость <input type="range" min="0" max="1" step=".01" value="'+Number(r.volume)+'"></label><button data-op="take">Продолжить здесь</button><h3>Очередь</h3>'+r.queue.map((q,i)=>'<div><button data-op="select" data-i="'+i+'">'+esc(q.title)+'</button>'+(i?'<button data-op="remove" aria-label="Убрать из очереди" data-i="'+i+'">×</button>':'')+'</div>').join('');
    }
    function send(op,q={},value=null){
        if(!fresh(latest))return draw();
        api.put('cmd',{op,session:latest.session,id:crypto.randomUUID(),at:Date.now(),key:q.key||'',index:q.index??-1,value}).catch(()=>toast('Команда не отправлена','warn'));
    }
    box.onchange=e=>send('volume',{},Number(e.target.value));
    box.onclick=e=>{
        const b=e.target.closest('button');if(!b)return;
        const op=b.dataset.op;
        if(op==='stop'){stopHost();latest=null;draw();return}
        if(op==='host'){
            if(!current())return toast('Выберите трек на этом устройстве','info');
            startHost(api);draw();return
        }
        if(!fresh(latest))return draw();
        if(op!=='take')return send(op,latest.queue[b.dataset.i]);
        const r=latest, map=new Map([...state.tracks.values()].filter(t=>!t._audioMissing).map(t=>[pkeyOf(t),t.id]));
        const id=map.get(r.key);
        if(!id)return toast('Добавьте этот файл в местную медиатеку','warn');
        const ready=()=>{
            clearTimeout(timeout);
            if(current()?.id!==id)return;
            seek(r.position+(r.playing?(Date.now()-r.at)/1000:0));
            if(latest?.session===r.session)send('pause',r);
            close();
        };
        const timeout=setTimeout(()=>audio.removeEventListener('playing',ready),12000);
        audio.addEventListener('playing',ready,{once:true});
        playList([id,...r.queue.slice(1).map(q=>map.get(q.key)).filter(Boolean)],0,{shuffle:false});
    };
    draw();
    off=api.watch('host',data=>{latest=data;if(!box.querySelector('input:active'))draw()},()=>{box.textContent='Не удалось подключиться. Проверьте сеть и аккаунт.'});
    timer=setInterval(()=>{if(latest&&!fresh(latest)){latest=null;draw()}},4000);
}
