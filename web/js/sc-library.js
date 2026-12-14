import { collectionPage, downloadAudio, downloadArtwork, resolveAudioLink } from './link-download.js';
import { importDownloadedAudio, trackId } from './importer.js';
import { kvGet, kvSetChecked } from './db.js';
import { state, toggleLike, createPlaylist, addToPlaylist } from './state.js';
import { toast } from './ui.js';

let active;
const reports = new Map();
const trackURL = /^https:\/\/soundcloud\.com\/[a-z0-9_-]+\/[a-z0-9_-]+$/i;
const setURL = /^https:\/\/soundcloud\.com\/[a-z0-9_-]+\/sets\/[a-z0-9_-]+$/i;
const delay = (seconds, signal) => new Promise((resolve,reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('Stopped','AbortError')); };
    const timer = setTimeout(()=>{ signal.removeEventListener('abort',abort); resolve(); },seconds*1000);
    signal.addEventListener('abort',abort,{once:true});
});

export function paintTransfer(owner) {
    for (const box of document.querySelectorAll('[data-transfer]')) {
        if (box.dataset.transfer !== owner) continue;
        const running = active?.owner === owner;
        box.querySelector('button').textContent = running ? 'Остановить перенос' : 'Перенести медиатеку';
        box.querySelector('p').textContent = reports.get(owner) || '';
    }
}
export function stopTransfer() { active?.controller.abort(); }

export async function transferLibrary(owner, profile, current) {
    if (active?.owner === owner) { stopTransfer(); return; }
    stopTransfer();
    const controller = new AbortController(), {signal} = controller;
    active = {owner,controller};
    const report = text => { reports.set(owner,text); paintTransfer(owner); };
    const check = () => {
        if (signal.aborted || !current()) throw new DOMException('Stopped','AbortError');
    };
    const sets = new Map(), songs = new Map(), likes = new Set();
    let missed = 0, added = 0, existing = 0, lists = 0, reason = '';
    // Respect provider cooldowns even for collections larger than one rate-limit window.
    async function request(task) {
        for (let attempt=0; ; attempt++) {
            check();
            const child = new AbortController();
            const abort = () => child.abort();
            signal.addEventListener('abort',abort,{once:true});
            const timer = setTimeout(abort,180000);
            const options = {signal:child.signal,
                onWait: n=>report('Пауза SoundCloud · '+n+' с')};
            try { return await task(options); }
            catch (e) {
                check();
                if (child.signal.aborted) throw Object.assign(Error('SoundCloud долго не отвечает. Повторите перенос.'),{code:'TIMEOUT'});
                if (e.status!==429 || attempt || !(e.retryAfter<=600)) throw e;
                report('Пауза SoundCloud · '+Math.ceil(e.retryAfter/60)+' мин. Перенос продолжится автоматически.');
                await delay(e.retryAfter,signal);
            } finally {
                clearTimeout(timer);
                signal.removeEventListener('abort',abort);
            }
        }
    }
    function skip(e) {
        check();
        if (e.status===429 || e.status>=500 || e.status===403 || e.status===401 ||
            e.code || e instanceof TypeError || e.name==='AbortError') throw e;
        missed++;
    }
    try {
        report('Собираю открытые записи SoundCloud…');
        for (const section of ['likes','albums','playlists','tracks']) {
            let offset = '';
            const seen = new Set();
            do {
                if (seen.has(offset)) throw Error('SoundCloud повторил страницу. Попробуйте позже.');
                seen.add(offset);
                const page = await request(o=>collectionPage(profile,section,offset,o.signal));
                missed += Number(page.skipped)||0;
                for (const item of page.items) {
                    const url = String(item.url).replace(/\/$/,'');
                    if (setURL.test(url)) sets.set(url, !!item.album || sets.get(url) || false);
                    else if (trackURL.test(url)) {
                        songs.set(url,null);
                        if (section==='likes') likes.add(url);
                    } else missed++;
                }
                offset = page.next;
            } while (offset);
        }
        const groups = [];
        let groupNumber = 0;
        for (const [url,album] of sets) {
            report('Читаю альбомы и плейлисты · '+(++groupNumber)+' / '+sets.size);
            let source;
            try { source = await request(o=>resolveAudioLink(url,{...o,bulk:true})); }
            catch (e) { skip(e); continue; }
            if (!source.tracks) { missed++; continue; }
            const group = {url, name:source.title, urls:[], cover:source.artwork};
            groups.push(group);
            for (const entry of source.tracks) {
                const link = entry.url?.replace(/\/$/,'');
                if (!trackURL.test(link)) { missed++; continue; }
                group.urls.push(link);
                if (!songs.has(link)) songs.set(link,null);
                if (album && !songs.get(link)) songs.set(link,{group,info:{
                    title:source.title,artist:source.artist,position:entry.position
                }});
            }
        }
        const saved = new Map();
        async function saveGroups() {
            for (const group of groups) {
                const ids = group.urls.map(url=>saved.get(url)).filter(Boolean);
                if (!ids.length) continue;
                const key = 'sc-list:'+owner+':'+group.url;
                const id = await kvGet(key);
                if (!current() || active?.controller!==controller) return;
                if (state.playlists.some(p=>p.id===id)) addToPlaylist(id,ids);
                else await kvSetChecked(key,createPlaylist(group.name,ids).id);
                lists++;
            }
        }
        let index = 0;
        try {
            for (const [url,album] of songs) {
                report('Треки · '+(++index)+' / '+songs.size+' · добавлено '+added);
                const key = 'sc-file:'+url;
                let id = await kvGet(key);
                check();
                const known = state.tracks.get(id);
                if (!known || known._audioMissing || (album && !known.album)) {
                    let artwork, file;
                    try { file = await request(o=>downloadAudio(url,{...o,onArtworkURL:u=>{ artwork=u; }})); }
                    catch (e) { skip(e); continue; }
                    const group = album?.group;
                    if (group?.cover && group.blob===undefined)
                        group.blob = await downloadArtwork(group.cover,{signal});
                    const coverBlob = group?.blob || (artwork ? await downloadArtwork(artwork,{signal}) : null);
                    check();
                    id = trackId(file);
                    const result = await importDownloadedAudio(file,{coverBlob,albumInfo:album?.info});
                    await kvSetChecked(key,id);
                    if (result.added) added++; else existing++;
                } else existing++;
                check();
                saved.set(url,id);
                if (likes.has(url) && !state.likes.has(id)) toggleLike(id);
            }
        } finally {
            if (current() && active?.controller===controller) {
                // Keep completed playlist entries when paused or out of storage.
                await saveGroups();
            }
        }
    } catch (e) {
        reason = e.name==='AbortError' || signal.aborted ? 'Остановлено. ' :
            (e.constructor===Error ? e.message : 'Перенос прервался. Проверьте сеть и свободное место.')+' ';
    } finally {
        if (active?.controller===controller) {
            active = null;
            const summary = reason+'Добавлено '+added+' · уже было '+existing+' · подборок '+lists+' · пропущено '+missed;
            report(summary);
            if (current()) toast('SoundCloud · '+summary,reason ? 'warn':'info');
        }
    }
}
