import { derived, getTrack, state, setTagEdit } from './state.js';
import { rescanMetadata } from './importer.js';
import { identifyArtist } from './lyrics-auto.js';
import { trackIdentity, isUploadChannel, catalogIdentity } from './track-identity.js';
import { openModal, toast } from './ui.js';
import { esc } from './util.js';
const fields = { title: 'Название', artist: 'Исполнитель', album: 'Альбом', albumArtist: 'Исполнитель альбома', year: 'Год' };
export function metadataProposal(track, tags, own = state.tagEdits[track.id] || {}) {
    const candidate = { ...track, ...tags };
    Object.assign(candidate, trackIdentity(candidate), catalogIdentity(track.id, { ...track, ...tags }));
    const changes = {};
    for (const key of Object.keys(fields)) if (!(key in own) && candidate[key] && String(candidate[key]) !== String(track[key] || '')) changes[key] = candidate[key];
    return { id: track.id, track, before: Object.fromEntries(Object.keys(changes).map(key => [key, track[key] || ''])), changes };
}
export function applyProposal(proposal) {
    const track = getTrack(proposal.id);
    if (!track || track !== proposal.track) return false;
    const own = state.tagEdits[track.id] || {}, changes = {};
    for (const [key, value] of Object.entries(proposal.changes))
        if (!(key in own) && String(track[key] || '') === String(proposal.before[key])) changes[key] = value;
    if (!Object.keys(changes).length) return false;
    setTagEdit(track.id, { ...own, ...changes }); return true;
}
let scanning = false;
export async function reviewLibrary() {
    if (scanning) return;
    scanning = true;
    const controller = new AbortController();
    const progress = openModal({ title: 'Пересканирование', html: '<p>Читаю теги и ищу исполнителей. До вашего выбора изменения не применяются.</p>', actions: [{ label: 'Отменить', onClick: () => controller.abort() }], onMount: modal => {
        const close = modal.close; modal.close = () => { controller.abort(); close(); };
    } });
    const valid = () => !controller.signal.aborted && !progress.el.inert && progress.el.isConnected;
    try {
        const records = new Map((await rescanMetadata(controller.signal)).map(r => [r.id, r.tags]));
        const proposals = [];
        for (const track of derived().all) {
            if (!valid()) return;
            const tags = { ...records.get(track.id) };
            const candidate = { ...track, ...tags };
            Object.assign(candidate, trackIdentity(candidate), catalogIdentity(track.id, { ...track, ...tags }));
            if (!('artist' in (state.tagEdits[track.id] || {})) && (!candidate.artist || isUploadChannel(candidate.artist)) && navigator.onLine !== false) {
                const artist = await identifyArtist(candidate); if (artist) tags.artist = artist;
            }
            const proposal = metadataProposal(track, tags);
            if (Object.keys(proposal.changes).length) proposals.push(proposal);
        }
        if (!valid()) return;
        progress.close();
        if (!proposals.length) { toast('Новых исправлений не найдено. Ручные правки сохранены.', 'info'); return; }
        openModal({ title: `Найдено исправлений: ${proposals.length}`, wide: true,
            html: '<p>Выберите изменения. Ручные правки не затрагиваются.</p>' + proposals.map((p, i) => `<label class="review-row"><input type="checkbox" data-proposal="${i}" checked><span><b>${esc(p.track.title)}</b>${Object.entries(p.changes).map(([key, value]) => `<small>${fields[key]}: ${esc(p.before[key] || 'Не указан')} → ${esc(value)}</small>`).join('')}</span></label>`).join(''),
            actions: [{ label: 'Отмена' }, { label: 'Применить выбранное', primary: true, onClick: modal => {
                let count = 0;
                for (const input of modal.el.querySelectorAll('[data-proposal]:checked')) if (applyProposal(proposals[Number(input.dataset.proposal)])) count++;
                toast(`Обновлено песен: ${count}`, 'info');
            } }],
        });
    } catch (error) { progress.close(); toast(error.message || 'Не удалось пересканировать библиотеку', 'warn'); }
    finally { scanning = false; }
}
