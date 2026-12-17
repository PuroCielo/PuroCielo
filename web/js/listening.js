import {state,setSetting,on,getTrack} from './state.js';
import {P,current,audio,seek,addToQueue,toggle} from './player.js';
import {openModal,toast} from './ui.js';
import {esc,fmtTime} from './util.js';

export const tabs = {
 home:['home','Главная','#/home'],search:['search','Поиск','#/search'],library:['library','Библиотека','#/library/media'],
 profile:['user','Профиль','#/profile'],stats:['chart','Итоги','#/stats'],settings:['edit','Настройки','#/settings'],
 lists:['playlist','Плейлисты','#/library/playlists'],liked:['heart','Избранное','#/liked']
};
export function bottomTabs(){
 const keys=state.settings.bottomTabs;
 const chosen=Array.isArray(keys)&&keys.length===4&&new Set(keys).size===4&&keys.every(k=>Object.prototype.hasOwnProperty.call(tabs,k))?keys:['home','search','library','profile'];
 return chosen.map(k=>[k,...tabs[k]]);
}
export function editTabs(){
 const keys=bottomTabs().map(r=>r[0]);
 const m=openModal({title:'Нижняя панель',html:keys.map((key,i)=>'<label class="pc-select">Место '+(i+1)+'<select>'+Object.entries(tabs).map(([k,v])=>'<option value="'+k+'" '+(k===key?'selected':'')+'>'+v[1]+'</option>').join('')+'</select></label>').join('')+'<button class="btn btn-soft">Сохранить</button>'});
 m.el.querySelector('.modal-body button').onclick=()=>{
 const order=[...m.el.querySelectorAll('select')].map(e=>e.value);
 if(new Set(order).size!==4)return toast('Выберите четыре разных раздела','warn');
 setSetting('bottomTabs',order);m.close()};
}
export function markers(t){
 const key='puro:marks:'+t.name+':'+t.size;
 let times=JSON.parse(localStorage.getItem(key)||'[]');
 const m=openModal({title:'Закладки',html:'<div class="pc-panel"></div>'});
 const panel=m.el.querySelector('.pc-panel');
 const render=()=>{panel.innerHTML='<b>'+esc(t.title)+'</b><button data-add>＋ Запомнить позицию</button>'+times.map((s,i)=>'<div><button data-seek="'+i+'">'+fmtTime(s)+'</button><button aria-label="Удалить" data-del="'+i+'">×</button></div>').join('')};
 panel.onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 if(t!==current()){m.close();return}
 if(b.hasAttribute('data-add'))times=[...new Set([...times,Math.floor(audio.currentTime)])].sort((a,b)=>a-b);
 else if(b.hasAttribute('data-del'))times.splice(Number(b.dataset.del),1);
 else {seek(times[b.dataset.seek]);m.close();return}
 localStorage.setItem(key,JSON.stringify(times));render()};
 render();
}
export function similar(t){
 const queued=new Set(P.queue.slice(P.idx)),rank=x=>(x.artist&&x.artist===t.artist?5:0)+(x.genre&&x.genre===t.genre?4:0)+(x.album&&x.album===t.album?3:0)+(state.likes.has(x.id)?1:0);
 const ids=[...state.tracks.values()].filter(x=>!queued.has(x.id)&&!x._audioMissing&&rank(x)>=3).sort((a,b)=>rank(b)-rank(a)||(state.plays[a.id]||0)-(state.plays[b.id]||0)).slice(0,15).map(x=>x.id);
 if(!ids.length)return toast('Нет похожих треков вне очереди','info');
 addToQueue(ids);toast('В очередь добавлено: '+ids.length);
}
let route='', baseline;
function keyFor(key){return 'puro:output:'+key}
function remember(){
 if(route && state.settings.deviceEQ)localStorage.setItem(keyFor(route),JSON.stringify({eq:state.settings.eq,eqCustom:state.settings.eqCustom}));
}
function apply(profile){
 if(!profile)return;
 if(Array.isArray(profile.eqCustom))setSetting('eqCustom',profile.eqCustom);
 setSetting('eq',profile.eq||'flat');
}
export function initOutputs(){
 window.__puroOutput=(id,label,connected)=>{
    if(id===route)return;
    const was=route;remember();route='';
    if(!was)baseline={eq:state.settings.eq,eqCustom:state.settings.eqCustom};
    if(state.settings.deviceEQ){
      const saved=id&&JSON.parse(localStorage.getItem(keyFor(id))||'null');
      apply(saved||baseline);
      if(id)toast('Эквалайзер · '+label,'info');
    }
    route=id;
    if(connected&&id&&state.settings.autoBT&&current()&&audio.paused)toggle();
 };
 on('settings',k=>{if(k==='eq'||k==='eqCustom')remember();if(k==='deviceEQ'&&route){if(state.settings.deviceEQ){baseline={eq:state.settings.eq,eqCustom:state.settings.eqCustom};apply(JSON.parse(localStorage.getItem(keyFor(route))||'null'))}else apply(baseline)}if(k==='volumeHold'||k==='all')window.PuroNative?.volumeHold?.(!!state.settings.volumeHold)});
 window.PuroNative?.volumeHold?.(!!state.settings.volumeHold);
 window.PuroNative?.reportOutput?.();
}
