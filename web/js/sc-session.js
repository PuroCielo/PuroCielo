import { esc } from './util.js';

// Set to the deployed HTTPS broker only after SoundCloud registration.
export const loginOrigin = '';
export const sessionKey = (key,id) => key + ':sc-session:' + id;
export async function scRequest(id,path,origin=loginOrigin) {
    if (!origin || !id) throw Error('Войдите в SoundCloud заново.');
    for (let n=0;n<3;n++) {
        const response = await fetch(origin+path,{method:'POST',body:id,credentials:'omit',
            redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(25000)});
        if (response.status === 401) throw Error('Сеанс истёк. Войдите в SoundCloud заново.');
        if (response.status === 409) { await new Promise(resolve=>setTimeout(resolve,1500)); continue; }
        if (!response.ok) throw Error('SoundCloud недоступен. Повторите позже.');
        return response.json();
    }
    throw Error('Сеанс обновляется. Повторите через несколько секунд.');
}
export function collectionRows(items) {
    return items.map(item=>{
        if (!/^https:\/\/soundcloud\.com\/[a-z0-9_-]+\/(?:sets\/)?[a-z0-9_-]+\/?$/i.test(item.url)) return '';
        return `<a class="pl-pick" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer"><span><b>${esc(item.title)}</b><small>${esc(item.artist || 'SoundCloud')}</small></span></a>`;
    }).join('');
}
