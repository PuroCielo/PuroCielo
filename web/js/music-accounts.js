import { paintTransfer, transferLibrary, stopTransfer } from './sc-library.js';
import { sessionKey, scRequest, collectionRows, loginOrigin } from './sc-session.js';
import { sync } from './sync.js';
import { openModal, toast } from './ui.js';
import { esc, norm } from './util.js';
import { derived, state, emit, save } from './state.js';
import { audio, playList } from './player.js';

const sc = 'https://soundcloud.com/';
const lb = 'https://api.listenbrainz.org/1/';
export const accountKey = () => 'puro-music-services:' + (sync.user?.uid || 'guest');
const action = (id, label) => `<button class="btn btn-soft sm" data-service="${id}">${label}</button>`;
const link = (url, label) => `<a class="btn btn-soft sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;

function readAccounts() {
    try { return JSON.parse(localStorage.getItem(accountKey())) || {}; } catch { return {}; }
}

// Service identities are local overlays. Sync and backups keep the original Puro profile.
export function displayedProfile() {
    const a = readAccounts();
    const source = a.display;
    const scUser = a.soundcloud;
    let base;
    if (source === 'SoundCloud' && scUser?.verified)
        base = { name:scUser.name, username:scUser.slug, avatar:scUser.avatar || null };
    else if (source === 'ListenBrainz' && a.listenbrainz)
        base = { name:a.listenbrainz, username:a.listenbrainz, avatar:null };
    else return state.profile;
    return { banner:state.profile.banner, ...base, ...a.edits?.[source], source };
}

export function changeProfile(fields) {
    const {source} = displayedProfile();
    if (source) {
        const a = readAccounts();
        a.edits ||= {};
        a.edits[source] = {...a.edits[source], ...fields};
        try { localStorage.setItem(accountKey(), JSON.stringify(a)); }
        catch { toast('Недостаточно места для сохранения профиля', 'warn'); return false; }
    } else {
        Object.assign(state.profile, fields);
        save();
    }
    emit('profile');
    return true;
}

export function handleOf(value) {
    const input = value.trim().replace(/^@/, '');
    const match = input.match(/^(?:https:\/\/(?:(?:www|m)\.)?soundcloud\.com\/)?([a-z0-9_-]{1,100})\/?(?:[?#].*)?$/i);
    if (!match) throw Error('Укажите ссылку на профиль SoundCloud или ник.');
    return match[1].toLowerCase();
}

async function request(url, headers = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(url, { signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect:'error', referrerPolicy:'no-referrer', headers });
        if (!response.ok) throw Error(response.status === 404 ? 'Профиль не найден.' : response.status === 401 ? 'Проверьте токен ListenBrainz.' : 'Сервис вернул ошибку HTTP ' + response.status);
        return await response.json();
    } finally { clearTimeout(timeout); }
}

export async function soundcloudProfile(value, code) {
    const slug = handleOf(value);
    const data = await request(sc + 'oembed?format=json&url=' + encodeURIComponent(sc + slug));
    const id = String(data.html || '').replace(/%2f/gi, '/').match(/api\.soundcloud\.com\/users\/(\d+)(?:[&"']|$)/)?.[1];
    if (!id || !data.author_url || handleOf(data.author_url) !== slug) throw Error('Нужна страница пользователя SoundCloud.');
    if (code && !String(data.description || '').includes(code)) throw Error('Код пока не виден в описании. Сохраните изменения в SoundCloud и повторите через несколько минут.');
    const avatar = /^https:\/\/i[0-9]+\.sndcdn\.com\/[a-zA-Z0-9_.-]+$/.test(data.thumbnail_url) ? data.thumbnail_url : null;
    return { slug, id, avatar, name: String(data.author_name || slug).slice(0,100), verified: !!code };
}

export async function listenBrainzUser(token) {
    if (!token.trim()) throw Error('Введите токен ListenBrainz.');
    const data = await request(lb + 'validate-token', { Authorization: 'Token ' + token.trim() });
    if (!data.valid || !data.user_name) throw Error('Проверьте токен ListenBrainz.');
    return String(data.user_name);
}

// Only the selected profile participates in rendering. Keep edits with their owner.
export function selectSoundCloud(accounts, next) {
    const edits = {...accounts.edits};
    const previous = accounts.soundcloud;
    const saved = [...(accounts.savedSC || [])];
    if (previous && previous.id !== next.id) saved.push({profile:previous, edits:edits.SoundCloud});
    const existing = previous?.id === next.id ? {profile:previous,edits:edits.SoundCloud} : saved.find(x=>x.profile.id===next.id);
    if (!next.verified && existing?.profile.verified) next = {...existing.profile,...next,verified:true};
    edits.SoundCloud = existing?.edits || {};
    return {...accounts, edits, soundcloud:next, savedSC:saved.filter(x=>x.profile.id!==next.id),
        display:next.verified ? 'SoundCloud' : accounts.display==='SoundCloud' ? null : accounts.display || null};
}

export function importAccount(key,profile) {
    const current = () => key===accountKey() && readAccounts().soundcloud?.id===profile.id;
    if (current()) return transferLibrary(key+':'+profile.id,profile,current);
}

export function musicAccounts() {
    const key = accountKey();
    let accounts = readAccounts();
    const api = openModal({title:'Музыкальные сервисы', html:'', wide:true});
    const body = api.el.querySelector('.modal-body');
    body.classList.add('service-list');
    const status = text => { body.querySelector('[role=status]').textContent = text; };
    const persist = patch => {
        if (key !== accountKey()) throw Error('Аккаунт изменился. Откройте окно заново.');
        if (api.el.inert || !api.el.isConnected) return;
        const next = {...accounts, ...patch};
        localStorage.setItem(key, JSON.stringify(next));
        if (accounts.soundcloud && accounts.soundcloud.id!==next.soundcloud?.id) stopTransfer();
        accounts = next;
        emit('profile');
        render();
    };
    function render() {
        const profile = accounts.soundcloud;
        const user = accounts.listenbrainz;
        const connected = profile?.oauth && loginOrigin && localStorage.getItem(sessionKey(key,profile.id));
        const other = (accounts.savedSC || []).map((x,i)=>action('switch-'+i,'@'+esc(x.profile.slug))).join('');
        const add = `<label class="field"><span>Ссылка на публичный профиль или ник</span><input class="input" data-slug placeholder="https://soundcloud.com/…" autocomplete="off"></label>
            <div class="row-btns">${action('connect','Добавить профиль')}</div>`;
        const url = profile ? sc + handleOf(profile.slug) : sc;
        body.innerHTML = `<p>Сейчас в плеере · ${esc(accounts.display || 'Puro Cielo')}. Выбор сохраняется на этом устройстве. Изменения в плеере видны только здесь.</p>
        ${accounts.display ? action('local','Вернуть профиль Puro Cielo') : ''}

        <h3 class="sg-title">SoundCloud</h3>
        ${!loginOrigin ? link(sc+'signin','Войти на сайте SoundCloud') : ''}
        ${other ? `<p>Переключить профиль</p><div class="row-btns">${other}</div>` : ''}
        ${connected && profile.stats ? `<p>Подписчики · ${Number(profile.stats.followers)||0} · Подписки · ${Number(profile.stats.following)||0}<br>Треки · ${Number(profile.stats.tracks)||0} · Плейлисты · ${Number(profile.stats.playlists)||0}</p>` : ''}
        ${connected ? `<div class="row-btns">${action('sc-profile','Обновить профиль')}${action('sc-likes','Мои лайки')}${action('sc-playlists','Мои плейлисты')}</div><div data-collection></div>` : ''}
        ${profile ? `<p><b>${esc(profile.name)}</b> · @${esc(profile.slug)} · ${profile.verified ? 'Владение подтверждено' : 'Публичный профиль'}</p>
        <div class="row-btns">${action('play','Слушать треки')}${connected ? '' : link(url+'/likes','Лайки')+link(url+'/sets','Плейлисты')}${link(url,'Профиль')}${profile.verified ? action('use-sc',accounts.display === 'SoundCloud' ? 'Вернуть имя, ник и фото SoundCloud' : 'Показывать в профиле') : action('proof','Подтвердить и показать в профиле')}${action('unlink',connected ? 'Выйти из SoundCloud' : 'Отвязать')}</div>
        <div data-transfer="${esc(key+':'+profile.id)}">${action('transfer','Перенести медиатеку')}<p role="log"></p></div>
        <details><summary>Добавить другой профиль</summary>${add}</details>` : add}
        <p>Открытые лайки, альбомы, плейлисты и свои треки скачаются на устройство. Закрытые и недоступные записи не переносятся. Повторный запуск добавит недостающее.</p>
        <div class="row-btns">${link(sc+'you/library','Моя библиотека SoundCloud')}</div>
        <div data-proof></div><div data-widget></div>
        <h3 class="sg-title">ListenBrainz</h3>
        ${user ? `<p>${esc(user)}</p><div class="row-btns">${action('history','Недавние прослушивания')}${action('use-lb','Показывать в профиле')}${action('forget','Отвязать')}</div>` :
        `<p>Токен отправляется только в ListenBrainz для проверки и не сохраняется. После подключения доступна публичная история.</p>
        <label class="field"><span>Токен ListenBrainz</span><input class="input" type="password" autocomplete="off" data-token></label>
        <div class="row-btns">${link('https://listenbrainz.org/settings/','Где взять токен')}${action('validate','Подключить')}</div>`}
        <p role="status"></p><div data-results></div>`;
        if (profile) paintTransfer(key+':'+profile.id);
    }
    let busy = false, code;
    body.addEventListener('click', async event => {
        const button = event.target.closest('[data-service]');
        if (!button || busy) return;
        busy = true;
        button.disabled = true;
        status('Проверяю…');
        try {
            if (key !== accountKey()) { api.close(); return; }
            const profile = accounts.soundcloud;
            const results = body.querySelector('[data-results]');
            const command = button.dataset.service;
            if (command.startsWith('switch-')) {
                const item = accounts.savedSC[Number(command.slice(7))];
                persist(selectSoundCloud(accounts,item.profile));
                return;
            }
            if (command.startsWith('sc-')) {
                const [,resource,offset='0'] = command.split('-');
                const session = localStorage.getItem(sessionKey(key,profile.id));
                const data = await scRequest(session,'/'+resource+'?offset='+offset);
                if (key !== accountKey() || readAccounts().soundcloud?.id !== profile.id || api.el.inert) return;
                if (resource === 'profile') {
                    if (String(data.id)!==profile.id) throw Error('Профиль изменился. Войдите заново.');
                    const avatar = /^https:\/\/i[0-9]+\.sndcdn\.com\/[a-zA-Z0-9_.-]+$/.test(data.avatar_url) ? data.avatar_url : null;
                    persist({soundcloud:{...profile,slug:handleOf(data.permalink),name:String(data.username).slice(0,100),avatar,
                        stats:{followers:data.followers_count,following:data.followings_count,tracks:data.track_count,playlists:data.playlist_count}}});
                    status('Профиль обновлён');
                } else {
                    const box = body.querySelector('[data-collection]');
                    if (offset==='0') box.innerHTML='';
                    else button.remove();
                    box.insertAdjacentHTML('beforeend', (collectionRows(data.items) || '<p>Нет доступных ссылок</p>') +
                        (data.more ? action('sc-'+resource+'-'+(Number(offset)+data.items.length),'Показать ещё') : ''));
                    status('');
                }
                return;
            }
            switch (command) {
                case 'connect':
                    persist(selectSoundCloud(accounts,await soundcloudProfile(body.querySelector('[data-slug]').value)));
                    break;
                case 'transfer':
                    importAccount(key,profile);
                    break;
                case 'proof':
                    code = 'Puro-' + crypto.randomUUID().slice(0, 13);
                    body.querySelector('[data-proof]').innerHTML = `<p>Временно добавьте этот код в описание своего профиля SoundCloud. После проверки его можно удалить.</p><input class="input" readonly value="${code}"><label><input type="checkbox" data-auto-transfer checked> Скачать открытую медиатеку после подтверждения. Может потребоваться несколько ГБ.</label><div class="row-btns">${link(sc+profile.slug,'Открыть профиль')}${action('check','Проверить код')}</div>`;
                    break;
                case 'check': {
                    const found = await soundcloudProfile(profile.slug, code);
                    if (found.id !== profile.id) throw Error('Профиль изменился. Добавьте его заново.');
                    const auto = body.querySelector('[data-auto-transfer]')?.checked;
                    persist({soundcloud:found,display:'SoundCloud'});
                    if (auto && !api.el.inert && api.el.isConnected) importAccount(key,found);
                    toast('Профиль подтверждён. Код можно удалить.');
                    break;
                }
                case 'local': persist({display:null}); break;
                case 'use-lb': persist({display:'ListenBrainz'}); break;
                case 'use-sc': {
                    if (!profile?.verified) return;
                    const fresh = await soundcloudProfile(profile.slug);
                    if (fresh.id !== profile.id) throw Error('Адрес профиля изменился. Подтвердите его заново.');
                    const edits = {...accounts.edits};
                    if (accounts.display === 'SoundCloud') {
                        const {name, username, avatar, ...keep} = edits.SoundCloud || {};
                        edits.SoundCloud = keep;
                    }
                    persist({soundcloud:{...profile,...fresh,verified:true},display:'SoundCloud',edits});
                    break;
                }
                case 'unlink': case 'forget': {
                    const source = button.dataset.service === 'unlink' ? 'SoundCloud' : 'ListenBrainz';
                    const edits = {...accounts.edits};
                    if (source==='SoundCloud') {
                        const slot = sessionKey(key,profile.id);
                        const session = localStorage.getItem(slot);
                        if (session) {
                            try { await scRequest(session,'/logout'); }
                            catch { toast('Выход на устройстве выполнен. Сервер не подтвердил отзыв сеанса.', 'warn'); }
                            localStorage.removeItem(slot);
                        }
                    }
                    delete edits[source];
                    persist({[source.toLowerCase()]:null,edits,display:accounts.display === source ? null : accounts.display || null});
                    break;
                }
                case 'play': {
                    if (!/^\d+$/.test(profile.id)) throw Error('Добавьте профиль заново.');
                    audio.pause();
                    if (window.PuroNative?.showSoundCloud) window.PuroNative.showSoundCloud(profile.id);
                    else {
                        const frame = document.createElement('iframe');
                        frame.title = 'SoundCloud';
                        frame.style.cssText = 'border:0;width:100%;height:320px';
                        frame.src = 'https://w.soundcloud.com/player/?visual=false&url=' + encodeURIComponent('https://api.soundcloud.com/users/' + profile.id);
                        body.querySelector('[data-widget]').replaceChildren(frame);
                        frame.scrollIntoView({block:'nearest'});
                    }
                    break;
                }
                case 'validate': {
                    const field = body.querySelector('[data-token]');
                    const pending = listenBrainzUser(field.value);
                    field.value = '';
                    persist({listenbrainz:await pending,display:'ListenBrainz'});
                    break;
                }

                case 'history': {
                    const response = await request(lb+'user/'+encodeURIComponent(accounts.listenbrainz)+'/listens?count=25');
                    const rows = response.payload.listens.map(l => l.track_metadata);
                    results.innerHTML = rows.map((m,i)=>`<button class="pl-pick" data-listen="${i}"><span><b>${esc(m.track_name)}</b><small>${esc(m.artist_name)}</small></span></button>`).join('') || '<p>История пока пуста.</p>';
                    results.onclick = e => {
                        const row = e.target.closest('[data-listen]');
                        if (!row) return;
                        const m = rows[+row.dataset.listen];
                        const local = derived().all.find(t=>!t._audioMissing && norm(t.title)===norm(m.track_name) && norm(t.artist)===norm(m.artist_name));
                        if (local) { api.close(); playList([local.id]); }
                        else window.open(sc+'search/sounds?q='+encodeURIComponent(m.artist_name+' '+m.track_name),'_blank','noopener');
                    };
                    results.scrollIntoView({block:'start'});
                    break;
                }
            }
            status('');
        } catch (e) {
            status(e instanceof TypeError || e.name === 'AbortError' ? 'Не удалось связаться с сервисом. Проверьте сеть и повторите.' : e.message);
            body.querySelector('[role=status]').scrollIntoView({block:'nearest'});
        } finally { busy = false; button.disabled = false; }
    });
    render();
}
