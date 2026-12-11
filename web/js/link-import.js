import { checkDownloadConnection } from './download-check.js';
import { downloadAudio, downloadArtwork, resolveAudioLink } from './link-download.js';
import { importDownloadedAudio } from './importer.js';
import { icon } from './icons.js';
import { isEn } from './i18n.js';
import { esc } from './util.js';
import { recordDiagnostic } from './diagnostics.js';
import { openModal, toast } from './ui.js';

let job = null, message = '', error = false, received = 0, total = 0, phase = '', lastURL = '';
let modal = null, formNumber = 0;
const QUEUE_KEY = 'puro-download-queue-v1';
let queue = [], queueRunning = false, queueModal;
try { queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]').filter(x => typeof x.url === 'string').slice(-100).map(x => ({ id: x.id, url: x.url, status: x.status === 'done' ? 'done' : x.status === 'failed' ? 'failed' : 'paused', detail: typeof x.detail === 'string' ? x.detail.slice(0,400) : '' })); } catch {}
function saveQueue() {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch { recordDiagnostic('storage-failed'); toast('Очередь не удалось сохранить. После закрытия она может потеряться.', 'warn'); }
    paintQueue();
}
function paintQueue() {
    const host = queueModal?.el.querySelector('[data-queue-items]');
    if (!host) return;
    host.innerHTML = queue.map(item => `<div class="setting"><div><p style="overflow-wrap:anywhere">${esc(item.url)}</p><p>${({pending:'Ожидает', active:'Загружается', paused:'Приостановлено', failed:'Ошибка — можно повторить', done:'Сохранено'})[item.status]}</p>${item.detail ? `<p>${esc(item.detail)}</p>` : ''}</div>${['failed','paused'].includes(item.status) ? `<button class="btn btn-soft sm" data-retry="${esc(item.id)}">Повторить</button>` : ''}</div>`).join('') || '<p>Очередь пуста</p>';
}
async function runQueue() {
    if (queueRunning || job) return;
    queueRunning = true;
    try {
        let item;
        while ((item = queue.find(x => x.status === 'pending'))) {
            item.status = 'active'; saveQueue();
            const result = await runDownload(item.url);
            item.status = result.cancelled ? 'paused' : result.failed ? 'failed' : 'done'; item.detail = message.slice(0,400); saveQueue();
            if (result.cancelled) break;
        }
    } finally { queueRunning = false; }
}
export function openDownloadQueue() {
    queueModal = openModal({ title: 'Очередь загрузок', wide: true, html: '<p>Одна ссылка на строку. После перезапуска нажмите «Продолжить». Уже сохранённые треки не дублируются.</p><textarea class="input" rows="4" data-queue-input aria-label="Ссылки на музыку"></textarea><div data-queue-items></div>', actions: [
        {label:'Закрыть'},
        {label:'Пауза', keep:true, onClick:() => { queue.forEach(x => { if (x.status === 'pending') x.status = 'paused'; }); if (phase !== 'saving') job?.abort(); saveQueue(); }},
        {label:'Очистить завершённые', keep:true, onClick:() => { queue = queue.filter(x => x.status !== 'done'); saveQueue(); }},
        {label:'Продолжить / добавить', primary:true, keep:true, onClick: api => {
            const input = api.el.querySelector('[data-queue-input]');
            for (const url of input.value.split(/\n/).map(x => x.trim()).filter(Boolean)) {
                if (queue.length >= 100) break;
                if (!queue.some(x => x.url === url && x.status !== 'done')) queue.push({id:crypto.randomUUID(),url,status:'pending'});
            }
            input.value = '';
            queue.forEach(x => { if (x.status === 'paused') x.status = 'pending'; }); saveQueue(); runQueue();
        }}
    ], onMount:api => { api.el.addEventListener('click', e => { const b = e.target.closest('[data-retry]'); if (!b) return; const item = queue.find(x => x.id === b.dataset.retry); if (item) { item.status='pending'; saveQueue(); runQueue(); } }); } });
    paintQueue();
}
const forms = () => [...document.querySelectorAll('.link-import')];
function markup() {
    const id = 'audio-link-' + (++formNumber);
    return `<form class="link-import"><label for="${id}">Загрузить по ссылке</label><div class="link-import-entry"><input id="${id}" name="audio-url" type="text" inputmode="url" placeholder="https://soundcloud.com/…" required autocomplete="off" spellcheck="false" aria-describedby="${id}-hint"><button class="icon-btn" type="submit" title="Скачать в медиатеку" aria-label="Скачать в медиатеку">${icon('download')}</button><button class="icon-btn" type="button" data-link-cancel title="Отменить загрузку" aria-label="Отменить загрузку" hidden>${icon('close')}</button></div><small id="${id}-hint">SoundCloud или прямая ссылка на аудио · до 100 МБ</small><progress max="100" hidden aria-label="Загрузка аудио"></progress><p class="link-import-status" role="status" aria-live="polite" hidden></p><button class="btn btn-soft sm" type="button" data-link-check hidden>Проверить соединение</button><button class="btn btn-soft sm" type="button" data-link-queue>Очередь загрузок</button></form>`;
}
function paint() {
    for (const form of forms()) {
        form.setAttribute('aria-busy', String(!!job));
        form.querySelector('input').disabled = !!job;
        form.querySelector('[type=submit]').hidden = !!job;
        const cancel = form.querySelector('[data-link-cancel]');
        cancel.hidden = !job;
        cancel.disabled = phase === 'saving';
        const progress = form.querySelector('progress');
        progress.hidden = !job;
        if (total) progress.value = Math.min(100, received / total * 100); else progress.removeAttribute('value');
        const status = form.querySelector('.link-import-status');
        status.hidden = !message;
        status.classList.toggle('error', error);
        status.textContent = message;
        form.querySelector('[data-link-check]').hidden = !error || !!job;
    }
}
function bind(form) {
    form.querySelector('input').value = lastURL;
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (job) return;
        lastURL = form.querySelector('input').value.trim();
        if (queue.length >= 100) { toast('В очереди уже 100 ссылок. Очистите завершённые загрузки.', 'info'); return; }
        queue.push({ id: crypto.randomUUID(), url: lastURL, status: 'pending' });
        saveQueue(); await runQueue();    });
    form.querySelector('[data-link-check]').onclick = checkDownloadConnection;
    form.querySelector('[data-link-queue]').onclick = openDownloadQueue;
    form.querySelector('[data-link-cancel]').addEventListener('click', () => { if (phase !== 'saving') job?.abort(); });
    paint();
}
export function initLinkImport() {
    const host = document.getElementById('side-link-import');
    host.innerHTML = markup();
    bind(host.querySelector('form'));
}
export function openLinkImport() {
    if (modal?.el.isConnected && !modal.el.inert) { modal.el.querySelector('input')?.focus(); return; }
    modal = openModal({ title: 'Загрузить по ссылке', html: markup(), onMount: api => bind(api.el.querySelector('form')) });
}

async function runDownload(url) {
        const controller = new AbortController();
        job = controller; phase = 'download'; error = false; received = total = 0;
        message = 'Подключаюсь…'; paint();
        let timedOut = false, timer, lastPaint = 0, album = false, completed = 0, added = 0, skipped = 0, failed = 0, missingCovers = 0;
        const armTimer = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; controller.abort(); }, 120000); };
        const savedMessage = () => isEn() ? `Saved: ${completed}` : `Сохранено: ${completed}`;
        const onWait = seconds => { armTimer(); message = isEn() ? `SoundCloud limit. Retrying in ${seconds}s…` : `Пауза SoundCloud. Повтор через ${seconds} с…`; paint(); };
        const onRetry = () => { armTimer(); message = isEn() ? 'Connection interrupted. Retrying download…' : 'Соединение прервалось. Повторяю загрузку…'; paint(); };
        armTimer();
        try {
            const source = await resolveAudioLink(url, { signal: controller.signal, onWait, onRetry });
            album = source.kind === 'album';
            let albumCover = null;
            if (album && source.artwork) {
                phase = 'artwork'; message = 'Загружаю обложку…'; paint();
                albumCover = await downloadArtwork(source.artwork, { signal: controller.signal });
            }
            const entries = album ? source.tracks : [{ url: source.url }];
            let albumBytes = 0;
            for (const [index, entry] of entries.entries()) {
                if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
                if (!entry.url) { failed++; continue; }
                armTimer();
                const prefix = album ? `${index + 1}/${entries.length} · ` : '';
                phase = 'download'; received = total = 0; message = prefix + (isEn() ? 'Connecting…' : 'Подключаюсь…'); paint();
                let artworkURL = null;
                try {
                    const file = await downloadAudio(entry.url, { signal: controller.signal, onWait, onRetry, onArtworkURL: url => { artworkURL = url; }, onProgress: (bytes, size) => {
                        armTimer(); // Timeout means no progress, not a limit on a healthy slow download.
                        received = bytes; total = size;
                        if (Date.now() - lastPaint < 160) return;
                        lastPaint = Date.now();
                        message = prefix + (total ? `${isEn() ? 'Downloading' : 'Загрузка'}: ${Math.min(100,Math.round(received / total * 100))}%` : `${isEn() ? 'Downloaded' : 'Загружено'}: ${(received / 1048576).toFixed(1)} ${isEn() ? 'MB' : 'МБ'}`);
                        paint();
                    } });
                    albumBytes += file.size;
                    if (albumBytes > 1024 * 1024 * 1024) throw new Error('Альбом превышает 1 ГБ. Уже загруженные треки сохранены.');
                    let coverBlob = albumCover;
                    if (!coverBlob && artworkURL) {
                        phase = 'artwork'; message = prefix + (isEn() ? 'Downloading artwork…' : 'Загружаю обложку…'); received = total = 0; paint();
                        coverBlob = await downloadArtwork(artworkURL, { signal: controller.signal });
                    }
                    clearTimeout(timer);
                    if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
                    phase = 'saving'; message = prefix + (isEn() ? 'Saving to library…' : 'Сохраняю в медиатеку…'); paint();
                    const result = await importDownloadedAudio(file, { coverBlob, albumInfo: album ? { title: source.title, artist: source.artist, position: entry.position } : null });
                    completed++; result.added ? added++ : skipped++;
                    if ((artworkURL || source.artwork) && !coverBlob) missingCovers++;
                    message = result.coverUpdated ? 'Обложка сохранена' : result.added ? 'Трек добавлен в медиатеку' : 'Этот файл уже есть в медиатеке';
                    if (artworkURL && !coverBlob) message = result.added ? 'Трек добавлен. Обложка временно недоступна.' : 'Трек уже есть. Обложка временно недоступна.';
                } catch (e) {
                    if (!album || controller.signal.aborted || e.status === 429 || ['DOWNLOAD_NETWORK', 'DOWNLOAD_SERVICE', 'DOWNLOAD_BLOCKED'].includes(e.code) || phase === 'saving' || albumBytes > 1024 * 1024 * 1024) throw e;
                    failed++;
                }
            }
            if (album) {
                message = isEn() ? `Album: added ${added}, already in library ${skipped}, unavailable ${failed}.` : `Альбом: добавлено ${added}, уже в медиатеке ${skipped}, недоступно ${failed}.`;
                if (missingCovers) message += isEn() ? ` Without artwork: ${missingCovers}.` : ` Без обложки: ${missingCovers}.`;
                error = failed > 0;
            }
        } catch (e) {
            error = e.name !== 'AbortError' || timedOut;
            if (error) recordDiagnostic('download-failed');
            message = timedOut ? 'Загрузка заняла слишком много времени. Попробуйте ещё раз.' : e.name === 'AbortError' ? 'Загрузка отменена' : e instanceof TypeError ? (phase === 'saving' ? 'Не удалось обработать аудиофайл. Попробуйте добавить его с устройства.' : 'Не удалось установить соединение с источником аудио. Проверьте подключение.') : e.message;
            if (album && completed) message += ` ${savedMessage()}.`;
        } finally { clearTimeout(timer); job = null; phase = ''; paint(); }
        return { failed: error, cancelled: controller.signal.aborted && !timedOut };

}
