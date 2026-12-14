import { importAccount, accountKey, handleOf, selectSoundCloud } from './music-accounts.js';
import { emit } from './state.js';
import { openModal, toast } from './ui.js';

// Enable only after registering the callback and deploying the broker.
import { loginOrigin, scRequest, sessionKey } from './sc-session.js';
import qrcode from './qrcode.js';
export const loginButton = () => loginOrigin ? '<a class="btn btn-primary sm" data-sc-login target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Войти в SoundCloud</a> <button class="btn btn-soft sm" data-sc-qr>Войти по QR</button>' : '';
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');

export async function prepareLogin(anchor, origin = loginOrigin) {
    if (!anchor || !origin) return;
    const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    anchor.href = origin + '/start?challenge=' + challenge;
    const qrButton = anchor.parentElement?.querySelector('[data-sc-qr]');
    anchor.onclick = () => start(false);
    if (qrButton) qrButton.onclick = () => start(true);
    function start(qr) {
        const url = anchor.href;
        let image = '';
        if (qr) {
            const matrix = qrcode(0,'M');
            matrix.addData(url);
            matrix.make();
            image = `<img style="display:block;width:240px;max-width:100%;margin:auto" alt="QR для входа в SoundCloud" src="${matrix.createDataURL(6)}">`;
        }
        const key = accountKey();
        const modal = openModal({title:'Вход в SoundCloud',html:`${image}<p>${qr ? 'Отсканируйте код камерой телефона.' : 'Откройте вкладку SoundCloud.'} Подтвердите подключение, если код совпадает.</p><h2>${challenge.slice(0,8)}</h2><p>Вернитесь в плеер в течение пяти минут.</p>`,actions:[{label:'Отмена'}]});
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
                if (!active()) {
                    if (user.session) scRequest(user.session,'/logout',origin).catch(()=>{});
                    modal.close(); return;
                }
                if (!/^\d+$/.test(user.id) || !user.username) throw Error('Нет данных профиля');
                const account = JSON.parse(localStorage.getItem(key) || '{}');
                const avatar = /^https:\/\/i[0-9]+\.sndcdn\.com\/[a-zA-Z0-9_.-]+$/.test(user.avatar_url) ? user.avatar_url : null;
                const next = selectSoundCloud(account,{id:user.id, slug:handleOf(user.permalink), name:String(user.username).slice(0,100),avatar,verified:true,oauth:true,stats:{followers:user.followers_count,following:user.followings_count,tracks:user.track_count,playlists:user.playlist_count}});
                const slot = sessionKey(key,user.id);
                const old = localStorage.getItem(slot);
                if (!/^[\w-]{43}$/.test(user.session || '')) throw Error('Сеанс не создан');
                try {
                    localStorage.setItem(slot,user.session);
                    localStorage.setItem(key,JSON.stringify(next));
                } catch (e) {
                    scRequest(user.session,'/logout',origin).catch(()=>{});
                    if (old) localStorage.setItem(slot,old); else localStorage.removeItem(slot);
                    throw e;
                }
                if (old) scRequest(old,'/logout',origin).catch(()=>{});
                emit('profile');
                modal.close();
                toast('Аккаунт SoundCloud подключён');
                importAccount(key,next.soundcloud);
            } catch (err) {
                if (active()) toast(err.constructor === Error ? err.message : 'Не удалось завершить вход. Попробуйте ещё раз.','warn');
                modal.close();
            }
        }
        setTimeout(poll,1500);
        setTimeout(()=>{ if (anchor.isConnected) prepareLogin(anchor,origin); },0);
    };
}
