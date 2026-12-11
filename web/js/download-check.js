import { probeDownloadService } from './link-download.js';
import { openModal } from './ui.js';
export async function checkDownloadConnection() {
    const api=openModal({title:'Проверка загрузки',html:'<p role="status">Проверяю доступ к сервису…</p>'});
    const result=await probeDownloadService();
    api.el.querySelector('.modal-body').textContent=result.message;
}
