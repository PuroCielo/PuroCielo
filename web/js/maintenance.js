import { storageSummary, clearLyricsCache } from './db.js';
import { openModal, confirmBox, toast } from './ui.js';
import { esc } from './util.js';
const size = bytes => bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + ' ГБ' : bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' МБ' : Math.ceil(bytes / 1024) + ' КБ';
export async function showStorage() {
    const modal = openModal({ title: 'Место на устройстве', html: '<p>Подсчитываю размер…</p>' });
    const body = modal.el.querySelector('.modal-body');
    const refresh = async () => {
        const local = await storageSummary(), native = await window.PuroDesktop?.storageInfo?.();
        if (native?.error) throw new Error(native.error);
        const row = (name, bytes, category) => `<div class="setting"><div><h3>${name}</h3><p>${size(bytes)}</p></div>${category ? `<button class="btn btn-soft sm" data-cache="${category}" ${!bytes ? 'disabled' : ''}>Очистить</button>` : ''}</div>`;
        body.innerHTML = `<p>Музыка, ручные исправления текста и сохранённые таймкоды не удаляются кнопками очистки.</p><div class="settings">${row('Музыка и обложки в приложении', local.music)}${local.referenced ? row('Музыка в выбранной папке (вне кэша)', local.referenced) : ''}${row('Сохранённые тексты и поправки', local.savedLyrics)}${row('Кэш поиска текстов', local.lyrics, 'lyrics')}${native ? row('Выделенный вокал', native.stems, 'stems') + row('Модели распознавания', native.models, 'models') + row('Среда обработки аудио', native.runtime) + row('Скачанные установщики', native.updates, 'updates') : ''}</div><p>Модели и вокал хранятся в Windows-приложении. После их очистки при следующем анализе потребуется повторная загрузка моделей или отделение вокала.</p>`;
    };
    body.addEventListener('click', async event => {
        const button = event.target.closest('[data-cache]'); if (!button || button.disabled) return;
        const category = button.dataset.cache;
        const accepted = await confirmBox({ title: 'Очистить кэш?', text: category === 'models' ? 'Модели придётся скачать заново. Песни и тексты сохранятся.' : 'Эти данные можно будет получить заново. Песни и сохранённые тексты останутся.', ok: 'Очистить', danger: true });
        if (!accepted) return;
        button.disabled = true;
        try {
            if (category === 'lyrics') await clearLyricsCache();
            else { const result = await window.PuroDesktop.clearCache(category); if (result.error) throw new Error(result.error); }
            await refresh(); toast('Кэш очищен', 'info');
        } catch (error) { button.disabled = false; toast(error.message, 'warn'); }
    });
    try { await refresh(); } catch (error) { body.textContent = error.message || 'Не удалось прочитать размер данных'; }
}
const updatePending = new Map(); let updateSeq = 0;
window.__puroUpdateReply = (id, value) => { const resolve = updatePending.get(id); if (resolve) { updatePending.delete(id); resolve(value); } };
const nativeUpdate = method => new Promise(resolve => {
    const id = 'u' + (++updateSeq);
    const timer = setTimeout(() => { updatePending.delete(id); resolve({error:'Нет ответа от службы обновлений. Попробуйте позже.'}); }, method === 'installUpdate' ? 20 * 60 * 1000 : 60000);
    updatePending.set(id, value => { clearTimeout(timer); resolve(value); });
    try { window.PuroNative[method](id); } catch { clearTimeout(timer); updatePending.delete(id); resolve({error:'Обновление недоступно'}); }
});
const updateAPI = () => window.PuroDesktop?.checkUpdate ? window.PuroDesktop : window.PuroNative?.checkUpdate ? { checkUpdate: () => nativeUpdate('checkUpdate'), installUpdate: () => nativeUpdate('installUpdate') } : null;
let checking = false;
export async function checkAppUpdate(silent = false) {
    const api = updateAPI();
    if (!api) return;
    if (checking) { if (!silent) toast('Идёт проверка или загрузка обновления…','info'); return; }
    checking = true;
    try {
        if (!silent) toast('Проверяю обновления…', 'info');
        const result = await api.checkUpdate();
        if (result.error) throw new Error(result.error);
        if (result.current) { if (!silent) toast('Установлена последняя версия', 'info'); return; }
        if (silent && sessionStorage.getItem('puro-update-notice') === result.version) return;
        sessionStorage.setItem('puro-update-notice', result.version);
        const ready = !!result.ready && !!window.PuroDesktop;
        const message = ready ? 'Обновление скачано и проверено. Плеер перезапустится, музыка и настройки сохранятся.' : 'После скачивания и проверки откроется системный установщик. Подтвердите обновление в нём.';
        openModal({ title: `Доступна версия ${result.version}`, html: `<p>Текущая версия: __APP_VERSION__. ${message}</p><p style="white-space:pre-wrap">${esc(result.notes)}</p>`, actions: [
            { label: 'Позже' },
            { label: ready ? 'Обновить и перезапустить' : 'Скачать и установить', primary: true, keep: true, onClick: async modal => {
                const button = modal.el.querySelector('[data-act="1"]'); if (button.disabled) return;
                button.disabled = true; button.textContent = ready ? 'Перезапускаю…' : 'Скачивание и проверка…';
                try { const reply = await api.installUpdate(); if (reply.error) throw new Error(reply.error); modal.close(); }
                catch (error) { button.disabled = false; button.textContent = 'Повторить'; toast(error.message, 'warn', 8000); }
            } },
        ] });
    } catch (error) { if (!silent) toast(error.message, 'warn'); }
    finally { checking = false; }
}
