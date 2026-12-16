import { on, emit } from './state.js';
import { openModal, toast } from './ui.js';
import { esc } from './util.js';
const KEY = 'puro-diagnostics-v1';
const codes = new Set(['playback-network', 'playback-format', 'playback-local', 'download-failed', 'alignment-failed', 'storage-failed', 'online', 'offline']);
let events = [];
try { events = JSON.parse(localStorage.getItem(KEY) || '[]').filter(x => codes.has(x.code) && Number.isFinite(x.at)).slice(-30).map(({code,at}) => ({code,at})); } catch {}
export function recordDiagnostic(code) {
    if (!codes.has(code)) return;
    events.push({ code, at: Date.now() }); events = events.slice(-30);
    try { localStorage.setItem(KEY, JSON.stringify(events)); } catch {}
}
export function availability(t) {
    if (t?._local && t._audioMissing) return 'Нужен доступ к файлу';
    if (t?._audioMissing) return 'Аудио удалено с устройства';
    if (t?._unavailable) return 'Файл недоступен';
    if (t?.url?.startsWith('blob:')) return 'На устройстве';
    if (t?.id?.startsWith('n:')) return 'В папке устройства';
    return navigator.onLine ? 'Нужен интернет' : 'Нет интернета';
}
export function playbackFailure(t, code) {
    const local = t?.url?.startsWith('blob:') || t?.id?.startsWith('n:');
    if (code === 3 || code === 4) {
        recordDiagnostic('playback-format');
        return 'Не удалось прочитать аудио. Файл повреждён, недоступен или его формат не поддерживается.';
    }
    recordDiagnostic(local ? 'playback-local' : 'playback-network');
    if (local) { if (t) t._unavailable = true; emit('availability'); return 'Файл недоступен. Проверьте доступ к папке или добавьте его заново.'; }
    return navigator.onLine ? 'Источник аудио недоступен. Повторите попытку позже.' : 'Нет интернета. Сохранённые на устройстве треки доступны.';
}
export function initDiagnostics() {
    for (const type of ['online','offline']) addEventListener(type, () => { recordDiagnostic(type); emit('availability'); toast(type === 'online' ? 'Подключение восстановлено' : 'Нет интернета. Музыка на устройстве доступна.', 'info'); });
}
export function diagnosticReport() {
    return { version: '__APP_VERSION__', platform: window.PuroDesktop ? 'Windows' : window.PuroNative ? 'Android' : 'Web', online: navigator.onLine, events: events.map(x => ({ ...x })) };
}
export function showDiagnostics() {
    const text = JSON.stringify(diagnosticReport(), null, 2);
    openModal({ title: 'Диагностика', html: `<p>В отчёте только версия, платформа, состояние сети и коды событий.</p><textarea class="input" rows="12" readonly aria-label="Отчёт диагностики">${esc(text)}</textarea>`, actions: [{ label: 'Закрыть' }, { label: 'Скопировать', primary: true, keep: true, onClick: async api => {
        try { await navigator.clipboard.writeText(text); toast('Отчёт скопирован'); }
        catch { const area = api.el.querySelector('textarea'); area.focus(); area.select(); toast('Выделен отчёт — скопируйте его вручную', 'info'); }
    } }] });
}
