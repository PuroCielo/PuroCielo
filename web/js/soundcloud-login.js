import { accountKey, handleOf } from './music-accounts.js';
import { emit } from './state.js';
import { openModal, toast } from './ui.js';

// Enable only after registering the callback and deploying the broker.
export const loginOrigin = '';
export const loginButton = () => loginOrigin ? '<a class="btn btn-primary sm" data-sc-login target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Войти в SoundCloud</a>' : '';
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');

export async function prepareLogin(anchor, origin = loginOrigin) {
    if (!anchor || !origin) return;
    const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    anchor.href = origin + '/start?challenge=' + challenge;
    anchor.onclick = () => {
        const key = accountKey();
        const modal = openModal({title:'Вход в SoundCloud',html:'<p>Подтвердите вход в браузере и вернитесь в плеер. Имя, ник и фото появятся автоматически.</p>',actions:[{label:'Отмена'}]});
        const until = Date.now()+300000;
        const active = () => modal.el.isConnected && !modal.el.inert && key === accountKey();
        async function poll() {
            if (!active()) { modal.close(); return; }
            if (Date.now() >= until) { modal.close(); toast('Время входа истекло. Попробуйте снова.','info'); return; }
            if (document.hidden) { setTimeout(poll,1500); return; }
            try {
                const response = await fetch(origin+'/finish',{method:'POST',body:verifier,credentials:'omit',
                    redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});
                if (response.status === 202) { setTimeout(poll,2500); return; }
                if (!response.ok) throw Error(response.status === 403 ? 'Вход отменён' : 'Не удалось подтвердить вход в SoundCloud');
                const user = await response.json();
                if (!active()) { modal.close(); return; }
                if (!/^\d+$/.test(user.id) || !user.username) throw Error('Нет данных профиля');
                const account = JSON.parse(localStorage.getItem(key) || '{}');
                const avatar = /^https:\/\/i[0-9]+\.sndcdn\.com\/[a-zA-Z0-9_.-]+$/.test(user.avatar_url) ? user.avatar_url : null;
                if (account.soundcloud?.id !== user.id && account.edits) delete account.edits.SoundCloud;
                account.soundcloud = {id:user.id, slug:handleOf(user.permalink), name:String(user.username).slice(0,100),avatar,verified:true,oauth:true};
                account.display = 'SoundCloud';
                localStorage.setItem(key,JSON.stringify(account));
                emit('profile');
                modal.close();
                toast('Аккаунт SoundCloud подключён');
            } catch (err) {
                if (active()) toast(err.constructor === Error ? err.message : 'Не удалось завершить вход. Попробуйте ещё раз.','warn');
                modal.close();
            }
        }
        setTimeout(poll,1500);
        setTimeout(()=>{ if (anchor.isConnected) prepareLogin(anchor,origin); },0);
    };
}
