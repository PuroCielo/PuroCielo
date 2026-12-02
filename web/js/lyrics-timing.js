import { lyricsJSON } from './lyrics-http.js';
import { lyGet, lySetChecked } from './db.js';
import { emit } from './state.js';
import { openModal, toast } from './ui.js';
import { audio, current, seek, toggle } from './player.js';
import { esc, fmtTime } from './util.js';
export function timingFromAnchors(a, b) {
    if (![a.lyric,a.audio,b.lyric,b.audio].every(Number.isFinite) || b.lyric - a.lyric < 15 || b.audio <= a.audio) throw new Error('Выберите две строки с интервалом не менее 15 секунд и укажите время их начала в аудио.');
    const scale = (b.audio - a.audio) / (b.lyric - a.lyric), off = a.audio - a.lyric * scale;
    if (scale < .5 || scale > 2 || a.audio < 0 || b.audio < 0) throw new Error('Слишком большая разница. Проверьте выбранные строки и время.');
    return { scale, off };
}
export async function loadTiming(track) {
    if (track._timingLoaded) return;
    track._timingLoaded = true;
    const previous = track._timing;
    const timing = await lyGet('off:' + track.id);
    if (track._timing !== previous) return;
    track._timing = { off: Number.isFinite(timing?.off) ? timing.off : 0, scale: Number.isFinite(timing?.scale) && timing.scale >= .5 && timing.scale <= 2 ? timing.scale : 1 };
    emit('lyrics-timing', track);
}
export const lyricTime = (track, time) => (time - (track?._timing?.off || 0)) / (track?._timing?.scale || 1);
export const audioTime = (track, time) => time * (track?._timing?.scale || 1) + (track?._timing?.off || 0);
export function openLyricsTiming(track) {
    const originalLyrics = track?.lyrics;
    const lines = originalLyrics?.lines?.filter(l => l.text);
    if (!lines?.length) return;
    const options = lines.map((l,i) => `<option value="${i}">${fmtTime(l.t)} · ${esc(l.text)}</option>`).join('');
    const field = (k,title) => `<label class="sm-field wide"><span>${title}</span><select class="input" data-line="${k}">${options}</select></label><label class="sm-field"><span>Начало строки в аудио, секунды</span><input class="input" type="number" min="0" step="0.01" data-time="${k}" value="0"></label><div class="row-btns"><button class="btn btn-soft sm" data-preview="${k}">Прослушать перед строкой</button><button class="btn btn-soft sm" data-now="${k}">Взять текущее время</button></div>`;
    openModal({title:'Настроить синхронизацию', wide:true, html:`<p>Если отставание растёт: выберите строку ближе к началу и строку ближе к концу. Укажите, когда каждая реально начинается в аудио. Поправка сохраняется только для этого файла.</p><p data-source-duration></p><button class="btn btn-soft sm" data-duration-fit hidden>Подогнать по длительности записи</button><div class="sm-form">${field('a','Ранняя строка')}${field('b','Поздняя строка')}</div>`,actions:[
        {label:'Сбросить',keep:true,onClick:async api=>{try {const timing={off:0,scale:1};await lySetChecked('off:'+track.id,{...timing,at:Date.now()});track._timing=timing;emit('lyrics-timing',track);api.close();}catch {toast('Не удалось сохранить поправку','warn');}}},
        {label:'Отмена'},
        {label:'Сохранить',primary:true,keep:true,onClick:async api=>{
            if (track.lyrics !== originalLyrics) return toast('Текст изменился. Откройте настройку синхронизации заново.', 'info');
            const anchor=k=>({lyric:lines[+api.el.querySelector(`[data-line="${k}"]`).value].t,audio:Number(api.el.querySelector(`[data-time="${k}"]`).value)});
            try { const timing=timingFromAnchors(anchor('a'),anchor('b'));if (track.duration && anchor('b').audio > track.duration) throw new Error('Время выходит за длительность песни');await lySetChecked('off:'+track.id,{...timing,at:Date.now()});track._timing=timing;emit('lyrics-timing',track);api.close();toast('Синхронизация сохранена'); } catch(e){toast(e.message,'warn');}
        }}],onMount:api=>{
            const showDuration = () => {
                const source = track.lyrics?.sourceDuration, actual = track.duration;
                if (!Number.isFinite(source) || source <= 0 || !actual || Math.abs(source - actual) < .75) return;
                const label = api.el.querySelector('[data-source-duration]');
                label.textContent = `Длительность записи в базе: ${source.toFixed(1)} с; ваш файл: ${actual.toFixed(1)} с. Подгонка по длительности — приблизительная: она не учитывает разное вступление или обрезанный конец. Точнее задать две точки ниже.`;
                const button = api.el.querySelector('[data-duration-fit]');button.hidden=false;
                button.onclick = () => {
                    const factor=actual/source;
                    for (const k of ['a','b']) api.el.querySelector(`[data-time="${k}"]`).value=(lines[+api.el.querySelector(`[data-line="${k}"]`).value].t*factor).toFixed(2);
                    toast('Время рассчитано. Проверьте две точки и нажмите «Сохранить».','info');
                };
            };
            showDuration();
            // Old cache entries predate sourceDuration. Read metadata only; never replace the user's lyrics.
            if (track.lyrics?.source === 'lrclib' && !track.lyrics.sourceDuration && Number.isInteger(track.lyrics.ref)) {
                const lyrics=track.lyrics;
                lyricsJSON('https://lrclib.net/api/get/'+lyrics.ref,{timeout:5000}).then(result=>{
                    if (track.lyrics===lyrics && api.el.isConnected && Number.isFinite(result.data?.duration)) { lyrics.sourceDuration=result.data.duration;showDuration(); }
                }).catch(()=>{});
            }
            api.el.querySelector('[data-line="b"]').value=String(lines.length-1);
            for(const k of ['a','b']) {
                const select=api.el.querySelector(`[data-line="${k}"]`),input=api.el.querySelector(`[data-time="${k}"]`);
                const set=()=>{input.value=audioTime(track,lines[+select.value].t).toFixed(2);};set();select.onchange=set;
                api.el.querySelector(`[data-preview="${k}"]`).onclick=()=>{if(current()!==track)return toast('Сначала включите этот трек','info');seek(Math.max(0,Number(input.value)-4));if(audio.paused)toggle();};
                api.el.querySelector(`[data-now="${k}"]`).onclick=()=>{if(current()===track)input.value=audio.currentTime.toFixed(2);else toast('Сначала включите этот трек','info');};
            }
        }});
}
