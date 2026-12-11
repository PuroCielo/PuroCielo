import { state, getTrack, setSetting } from './state.js';
import { playList, queueHistory, restoreQueue, audio, current, seek, toggle, eqGains, setVolume } from './player.js';
import { openModal, toast, promptText } from './ui.js';
import { esc, norm, fmtTime } from './util.js';
import { peekLyrics } from './lyrics-auto.js';
import { loadTiming, audioTime } from './lyrics-timing.js';

const read = key => { try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { toast('Не удалось сохранить данные на устройстве', 'warn'); return false; } };
const LATER = 'puro-listen-later-v1', PROFILES = 'puro-audio-profiles-v1';
export function laterItems() { return read(LATER).filter(x => Array.isArray(x.ids)); }
export function addLater(ids, title) {
    ids = [...new Set(ids)].filter(getTrack); if (!ids.length) return;
    const items = laterItems();
    if (items.some(x => JSON.stringify(x.ids) === JSON.stringify(ids))) return toast('Уже в «Послушать позже»', 'info');
    if (write(LATER, [...items, { id: crypto.randomUUID(), ids, title, at: Date.now() }])) toast('Добавлено в «Послушать позже»');
}
export function showLater() {
    const api = openModal({title:'Послушать позже', html:'<div data-later-items></div>'});
    const paint = () => { api.el.querySelector('[data-later-items]').innerHTML = laterItems().map(x => `<div class="setting"><div><h3>${esc(x.title)}</h3><p>${x.ids.filter(getTrack).length} треков</p></div><div class="row-btns"><button class="btn btn-soft sm" data-later-play="${esc(x.id)}">Слушать</button><button class="btn btn-soft sm" data-later-remove="${esc(x.id)}">Убрать</button></div></div>`).join('') || '<p>Здесь появятся треки и альбомы, которые вы отложите через меню песни или кнопку на странице альбома.</p>'; };
    api.el.addEventListener('click', e => {
        const b = e.target.closest('[data-later-play],[data-later-remove]'); if (!b) return;
        if (b.dataset.laterRemove) { write(LATER, laterItems().filter(x => x.id !== b.dataset.laterRemove)); paint(); }
        else { const item = laterItems().find(x => x.id === b.dataset.laterPlay); if (item) { playList(item.ids); api.close(); } }
    }); paint();
}
export function showQueueHistory() {
    const entries = queueHistory();
    openModal({title:'История очереди', html:'<p>Последние 10 очередей. Восстановление не запускает музыку автоматически.</p>' + (entries.map((x,i) => `<div class="setting"><div><h3>${esc(getTrack(x.queue[x.idx])?.title || 'Очередь')}</h3><p>${x.queue.length} треков · ${esc(new Date(x.at).toLocaleString())} · ${fmtTime(x.position)}</p></div><button class="btn btn-soft sm" data-history="${i}">Восстановить</button></div>`).join('') || '<p>История появится после переключения на другой список песен.</p>'), onMount:api => api.el.addEventListener('click', e => { const b=e.target.closest('[data-history]'); if (!b) return; if (restoreQueue(entries[+b.dataset.history])) { api.close(); toast('Очередь восстановлена. Нажмите воспроизведение.'); } else toast('Аудиофайлы этой очереди недоступны', 'info'); })});
}
export function audioProfiles() { return read(PROFILES).filter(x => typeof x.name === 'string' && Array.isArray(x.gains) && x.gains.length === 6 && x.gains.every(v => Number.isFinite(v) && Math.abs(v) <= 12) && Number.isFinite(x.volume) && x.volume >= 0 && x.volume <= 1); }
export function saveAudioProfile(name) {
    name = String(name || '').trim().slice(0,60); if (!name) return false;
    return write(PROFILES, [...audioProfiles().filter(x => x.name !== name), {name, gains:eqGains().slice(), normalize:!!state.settings.normalize, volume:state.volume}].slice(-20));
}
export function applyAudioProfile(name) {
    const p = audioProfiles().find(x => x.name === name); if (!p) return false;
    setSetting('eqCustom', p.gains.slice()); setSetting('eq','custom'); setSetting('normalize',p.normalize); setVolume(p.volume); return true;
}
export function showAudioProfiles() {
    const api = openModal({title:'Звуковые профили', html:'<p>Настройте эквалайзер, нормализацию и громкость, затем сохраните профиль, например «Наушники» или «Колонки». Переключение — вручную, отдельно на каждом устройстве.</p><div data-profiles></div>', actions:[{label:'Закрыть'},{label:'Сохранить текущий звук',primary:true,keep:true,onClick:async()=>{const name=await promptText({title:'Название профиля',label:'Название',value:'Наушники'}); if (name && saveAudioProfile(name)) {paint();toast('Профиль сохранён');}}}]});
    const paint = () => { api.el.querySelector('[data-profiles]').innerHTML=audioProfiles().map((p,i)=>`<div class="setting"><div><h3>${esc(p.name)}</h3><p>Громкость ${Math.round(p.volume*100)}% · нормализация ${p.normalize?'вкл.':'выкл.'}</p></div><div class="row-btns"><button class="btn btn-soft sm" data-profile="${i}">Применить</button><button class="btn btn-soft sm" data-profile-delete="${i}">Удалить</button></div></div>`).join('') || '<p>Сохранённых профилей пока нет.</p>'; };
    api.el.addEventListener('click',e=>{ const b=e.target.closest('[data-profile],[data-profile-delete]'); if (!b) return; const profiles=audioProfiles(); if (b.dataset.profile!==undefined) { applyAudioProfile(profiles[+b.dataset.profile]?.name); toast('Звуковой профиль применён'); } else { profiles.splice(+b.dataset.profileDelete,1); write(PROFILES,profiles);paint(); } });paint();
}
let warming;
const searchedLyrics = new WeakSet();
export function warmLyricsSearch() {
    if (warming) return warming;
    warming = (async()=> { const tracks=[...state.tracks.values()].filter(t=>!searchedLyrics.has(t)); for(let i=0;i<tracks.length;i+=8) await Promise.all(tracks.slice(i,i+8).map(async t=>{await peekLyrics(t);searchedLyrics.add(t);})); })().finally(()=>{warming=null;}); return warming;
}
export function lyricMatches(query) {
    const q=norm(query).trim(); if(q.length<2) return [];
    const results=[];
    for (const t of state.tracks.values()) {
        const lines=t.lyrics?.lines || String(t.lyrics?.plain || t.lyrics?.text || '').split('\n').map(text=>({text}));
        for (const line of lines) if (norm(line.text || '').includes(q)) { results.push({id:t.id,title:t.title,text:line.text,t:t.lyrics?.type === 'synced' && Number.isFinite(line.t)?line.t:null}); if(results.length>=50) return results; }
    } return results;
}
export async function playLyricMatch(id,time) {
    const t=getTrack(id); if(!t || t._audioMissing) { toast('Сначала добавьте аудиофайл заново','info'); return false; }
    await loadTiming(t);
    const jump=()=>{if(current()?.id===id && time!==null) seek(audioTime(t,time));};
    if(current()?.id===id && audio.readyState>=1) { jump(); if(audio.paused) toggle(); }
    else { if(time!==null) audio.addEventListener('loadedmetadata',jump,{once:true}); playList([id]); }
    return true;
}
