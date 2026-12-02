import { derived, getTrack, state, setTagEdit, setTrackCover } from './state.js';
import { kvGet, kvSetChecked } from './db.js';
import { openModal, toast, pickImage } from './ui.js';
import { esc } from './util.js';
const KEY = 'tag-edit-undo-v1';
export async function undoBatchTags() {
    const saved = await kvGet(KEY);
    if (!Array.isArray(saved)) return false;
    let n = 0;
    for (const row of saved) {
        if (!getTrack(row.id)) continue;
        // A later edit must not be overwritten by undoing an older batch.
        if (JSON.stringify(state.tagEdits[row.id] || null) !== JSON.stringify(row.after) || (state.covers.t[row.id] || null) !== row.coverAfter) continue;
        setTagEdit(row.id, row.before); setTrackCover(row.id, row.coverBefore); n++;
    }
    await kvSetChecked(KEY, null); toast(n ? `Отменены изменения: ${n}` : 'Данные уже изменены — отменять нечего', 'info');
    return !!n;
}
export function openBatchTags() {
    derived();
    const tracks = [...state.tracks.values()];
    let cover = null;
    openModal({ title: 'Изменить данные треков', wide: true,
        html: `<p>Выберите треки и отметьте поля, которые хотите изменить. Исходные файлы сохраняются.</p><div class="sm-form">${['artist','album','year'].map((k,i) => `<label class="sm-field"><span><input type="checkbox" data-enable="${k}"> ${['Артист','Альбом','Год'][i]}</span><input class="input" data-field="${k}" aria-label="${['Артист','Альбом','Год'][i]}"></label>`).join('')}<button class="btn btn-soft" type="button" data-cover>Выбрать обложку</button></div><p><label><input type="checkbox" data-all> Выбрать все (${tracks.length})</label></p><div style="max-height:35vh;overflow:auto">${tracks.map(t => `<label class="review-row"><input type="checkbox" data-track="${esc(t.id)}"><span>${esc(t.title)} · ${esc(t.artist)}</span></label>`).join('')}</div>`,
        actions: [{ label: 'Отменить прошлую правку', keep: true, onClick: undoBatchTags }, { label: 'Закрыть' }, { label: 'Сохранить', primary: true, keep: true, onClick: async api => {
            const fields = {};
            api.el.querySelectorAll('[data-enable]:checked').forEach(el => { fields[el.dataset.enable] = api.el.querySelector(`[data-field="${el.dataset.enable}"]`).value.trim(); });
            const selected = [...api.el.querySelectorAll('[data-track]:checked')].map(el => getTrack(el.dataset.track)).filter(Boolean);
            if (!selected.length || (!Object.keys(fields).length && !cover)) return toast('Выберите треки и поля для изменения', 'info');
            const undo = selected.map(t => ({id:t.id, before:state.tagEdits[t.id] ? {...state.tagEdits[t.id]} : null, after:{...(state.tagEdits[t.id] || {}), ...fields}, coverBefore:state.covers.t[t.id] || null, coverAfter:cover || state.covers.t[t.id] || null}));
            try { await kvSetChecked(KEY, undo); } catch { return toast('Не удалось сохранить отмену правки. Освободите место и повторите.', 'warn'); }
            for (const row of undo) { setTagEdit(row.id, row.after); if (cover) setTrackCover(row.id, cover); const t=getTrack(row.id); t.lyrics=null; t._ly=undefined; t._lyRevision=(t._lyRevision || 0)+1; }
            toast(`Изменены треки: ${undo.length}`); api.close();
        } }], onMount: api => {
            api.el.querySelector('[data-all]').onchange = e => api.el.querySelectorAll('[data-track]').forEach(x => { x.checked = e.target.checked; });
            api.el.querySelector('[data-cover]').onclick = async e => { const url = await pickImage(); if (url) { cover = url; e.target.textContent = 'Обложка выбрана'; } };
        } });
}
