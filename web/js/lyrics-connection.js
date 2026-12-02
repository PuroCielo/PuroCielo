import { toast } from './ui.js';
import { emit } from './state.js';
const endpoint = 'http://127.0.0.1:43127';
let token = '', connecting = false, active = null, connectionRevision = 0;
let remembered = localStorage.getItem('puro-desktop-reconnect') === '1', sessionAllowed = false, retryTimer;
export const desktopRemembered = () => remembered;
export const windowsDownload = 'https://github.com/PuroCielo/PuroCielo/releases/download/windows-__APP_VERSION__/PuroCielo-Setup.exe';
export const desktopConnected = () => !!token;
export const desktopConnecting = () => connecting;
function changed() { emit('alignment-connection'); }
export async function connectDesktop(automatic = false) {
    if (connecting) return;
    const previousToken = token, revision = connectionRevision;
    connecting = true; if (!automatic) changed();
    try {
        const response = await fetch(endpoint + '/session', { cache: 'no-store', signal: AbortSignal.timeout(15000), credentials: 'omit' });
        if (!response.ok) throw new Error();
        const session = await response.json();
        if (session.protocol !== 1 || !/^[a-f0-9]{64}$/.test(session.token)) throw new Error();
        if (revision !== connectionRevision) return;
        if (token && token !== session.token) { cancel(); token = ''; changed(); }
        token = session.token; sessionAllowed = true; remembered = true;
        localStorage.setItem('puro-desktop-reconnect', '1');

    } catch {
        if (revision !== connectionRevision) return;
        token = '';

        if (automatic) return;
        throw new Error('Откройте Puro Cielo для Windows версии 1.15.0 или новее и разрешите браузеру доступ к локальной сети. Затем подключитесь снова.');
    } finally { connecting = false; if (!automatic || token !== previousToken) changed(); scheduleReconnect(); }
}
function cancel() {
    const job = active;
    if (!job) return;
    active = null;
    fetch(endpoint + '/cancel', { method: 'POST', headers: { Authorization: 'Bearer ' + job.token, 'X-Puro-Job': job.id }, credentials: 'omit', signal: AbortSignal.timeout(5000) }).catch(() => {});
    job.controller.abort();
}
export function disconnectDesktop() {
    connectionRevision++;
    remembered = false; sessionAllowed = false; localStorage.removeItem('puro-desktop-reconnect');
    clearTimeout(retryTimer); cancel(); token = ''; changed();
}
async function reconnect() {
    if (!remembered || document.hidden || connecting || active || window.PuroDesktop) return scheduleReconnect();
    let granted = sessionAllowed;
    try { granted = (await navigator.permissions.query({ name: 'local-network-access' })).state === 'granted'; } catch {}
    if (granted) await connectDesktop(true);
    else scheduleReconnect();
}
function scheduleReconnect() {
    clearTimeout(retryTimer);
    if (remembered && !window.PuroDesktop) retryTimer = setTimeout(reconnect, token ? 15000 : 30000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && remembered) reconnect(); });
if (remembered && !window.PuroDesktop) retryTimer = setTimeout(reconnect, 1500);
async function request(route, payload) {
    if (!token) throw new Error('Подключитесь к Windows-приложению в настройках');
    if (active) throw new Error('Другая песня уже синхронизируется');
    const job = { id: crypto.randomUUID(), token, controller: new AbortController() };
    active = job;
    let polling = false;
    const timer = setInterval(async () => {
        if (polling || active !== job) return;
        polling = true;
        try {
            const r = await fetch(endpoint + '/progress', { headers: { Authorization: 'Bearer ' + job.token, 'X-Puro-Job': job.id }, credentials: 'omit', signal: AbortSignal.any([job.controller.signal, AbortSignal.timeout(3000)]) });
            if (r.ok && active === job) emit('alignment-progress', await r.json());
        } catch {} finally { polling = false; }
    }, 1000);
    try {
        const { wav, ...metadata } = payload;
        const json = new TextEncoder().encode(JSON.stringify(metadata));
        const prefix = new Uint8Array(4); new DataView(prefix.buffer).setUint32(0, json.length, true);
        const response = await fetch(endpoint + route, { method: 'POST', credentials: 'omit', headers: { Authorization: 'Bearer ' + job.token, 'X-Puro-Job': job.id, 'Content-Type': 'application/octet-stream' }, body: new Blob([prefix, json, wav]), signal: job.controller.signal });
        if (response.status === 401) { token = ''; changed(); toast('Подключитесь к Windows-приложению снова в настройках', 'warn', 7000); }
        const result = await response.json();
        if (!response.ok && !result.error) throw new Error();
        return result;
    } catch (error) {
        if (job.controller.signal.aborted) throw new Error('Обработка отменена');
        token = ''; changed();
        toast('Соединение с Windows-приложением потеряно. Подключитесь снова в настройках.', 'warn', 7000);
        throw new Error('Соединение с Windows-приложением потеряно. Откройте приложение и подключитесь снова в настройках.');
    } finally { clearInterval(timer); if (active === job) active = null; }
}
const remote = { alignLyrics: payload => request('/align', payload), forceAlign: payload => request('/refine', payload), cancelAlignment: cancel };
export const alignmentAPI = () => window.PuroDesktop?.alignLyrics ? window.PuroDesktop : token ? remote : null;

addEventListener('storage', event => {
    if (event.key !== 'puro-desktop-reconnect') return;
    if (event.newValue !== '1') disconnectDesktop();
    else { remembered = true; scheduleReconnect(); }
});
