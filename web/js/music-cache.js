export { restoreEvictedAudio } from './audio-storage.js';
import { allFiles, getFileChecked, putFileChecked } from './db.js';
import { state, derived, touchLibrary } from './state.js';
import { rememberQueue, purge } from './player.js';
import { openModal, confirmBox, toast } from './ui.js';
import { esc } from './util.js';
const size = n => (n / 1024 / 1024).toFixed(1) + ' МБ';
export async function evictAudio(id) {
    const record = await getFileChecked(id), track = state.tracks.get(id);
    if (!record?.blob || record.native || !track) return false;
    // Keep metadata and identifiers: playlists, likes and lyric corrections still reference this ID.
    const {url, cover, _tagCover, _coverBlob, ...meta} = track;
    const saved = {...record, blob:undefined, audioMissing:true, meta, coverBlob:record.coverBlob || _coverBlob};
    await putFileChecked(saved);
    rememberQueue(); purge([id]);
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    track.url = ''; track._audioMissing = true; track._unavailable = true;
    touchLibrary(); return true;
}
export async function showMusicCache() {
    const api=openModal({title:'Скачанная музыка',wide:true,html:'<p>Подсчитываю размер…</p>'});
    const paint=async()=>{
        const records=new Map((await allFiles() || []).map(x=>[x.id,x]));
        const groups=[...derived().groups.values()].map(g=>({...g,bytes:g.tracks.reduce((n,t)=>n+(records.get(t.id)?.blob?.size || 0),0)})).filter(g=>g.bytes);
        api.el.querySelector('.modal-body').innerHTML='<p>Удаляется только аудио из хранилища приложения. Обложки, тексты, лайки и плейлисты останутся. Для повторного прослушивания добавьте тот же файл или скачайте трек по прежней ссылке. Файлы в выбранной папке не затрагиваются.</p>'+ (groups.map(g=>`<div class="setting"><div><h3>${esc(g.name)}</h3><p>${esc(g.artist || '')} · ${size(g.bytes)}</p></div><button class="btn btn-soft sm" data-evict="${esc(g.key)}">Удалить аудио</button></div>`).join('') || '<p>Аудиофайлов в хранилище приложения нет.</p>');
    };
    api.el.addEventListener('click',async e=>{
        const b=e.target.closest('[data-evict]');if(!b || b.disabled)return;
        const g=derived().groups.get(b.dataset.evict);if(!g)return;
        if(!await confirmBox({title:'Удалить аудио с устройства?',text:`«${g.name}»: записи треков и плейлисты останутся. Чтобы слушать снова, потребуется исходный файл или повторное скачивание.`,ok:'Удалить аудио',danger:true}))return;
        b.disabled=true;
        try{for(const t of g.tracks) await evictAudio(t.id); await paint();toast('Аудио удалено, записи в медиатеке сохранены');}catch{b.disabled=false;toast('Не удалось удалить часть аудио. Проверьте доступ к хранилищу.','warn');await paint();}
    });
    try{await paint();}catch{api.el.querySelector('.modal-body').textContent='Не удалось прочитать хранилище';}
}
