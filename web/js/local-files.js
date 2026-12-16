import { AUDIO_EXT } from './tags.js';
import { extOf } from './util.js';
import { kvGet, kvSetChecked, putFileChecked } from './db.js';
import { state, touchLibrary } from './state.js';
import { toast } from './ui.js';

// A File is a snapshot for playback. Only its handle and lightweight tags go to IndexedDB.
const handles = new WeakMap();
const unavailable = new WeakMap();
export const handleOfFile = file => handles.get(file);
const extensions = new Set([...AUDIO_EXT,'lrc','m3u','m3u8']);

export async function readSelection(roots) {
    const files = [];
    let failed = 0;
    async function walk(entry) {
        try {
            if (entry.kind === 'directory') {
                for await (const child of entry.values()) await walk(child);
            } else if (extensions.has(extOf(entry.name))) {
                const file = await entry.getFile();
                handles.set(file,entry);
                files.push(file);
            }
        } catch { failed++; }
    }
    for (const root of roots) await walk(root);
    if (failed) toast('Не удалось открыть часть файлов. Проверьте доступ к папке.','warn');
    return files;
}

export async function pickLocal(folder, fallback) {
    if (!(folder ? window.showDirectoryPicker : window.showOpenFilePicker)) {
        fallback.click();
        return [];
    }
    try {
        const options = {startIn:'music',id:'puro-music'};
        const roots = folder ? [await window.showDirectoryPicker(options)] :
            await window.showOpenFilePicker({...options,multiple:true,types:[
                {description:'Музыка, тексты и плейлисты',accept:{'application/octet-stream':[...extensions].map(e=>'.'+e)}}
            ]});
        return await readSelection(roots);
    } catch (e) {
        if (e.name!=='AbortError') fallback.click();
        return [];
    }
}

export async function sameAudio(a,b) {
    if (!a || !b || a.size!==b.size) return false;
    const step = 1024*1024;
    for (let pos=0;pos<a.size;pos+=step) {
        const [x,y] = await Promise.all([a,b].map(f=>f.slice(pos,pos+step).arrayBuffer()));
        const left = new Uint8Array(x), right = new Uint8Array(y);
        if (left.length!==right.length) return false;
        for (let i=0;i<left.length;i++) if (left[i]!==right[i]) return false;
    }
    return true;
}

export async function saveReference(rec, track, handle = handles.get(rec.blob)) {
    const {blob, ...record} = rec;
    const {url,cover,_coverBlob,...meta} = track;
    const saved = {...record,coverBlob:record.coverBlob || _coverBlob,local:true,handle,size:blob.size,mtime:blob.lastModified,meta,audioMissing:false};
    await putFileChecked(saved);
    track._local = true;
}

function applySource(track, record, file) {
    const ready = file && file.size===record.size && file.lastModified===record.mtime;
    track._local = true;
    track._audioMissing = track._unavailable = !ready;
    track.url = ready ? URL.createObjectURL(file) : '';
    if (!ready && record.handle) unavailable.set(track,record);
    return ready;
}

export async function restoreReference(record) {
    const track = {...record.meta,addedAt:record.addedAt,id:record.id,name:record.name,
        cover:record.coverBlob ? URL.createObjectURL(record.coverBlob) : null,_coverBlob:record.coverBlob};
    let file;
    try { file = await record.handle?.getFile(); } catch { /* Reconnect on user gesture. */ }
    applySource(track,record,file);
    return track;
}

export async function reconnect(track) {
    const record = unavailable.get(track);
    try {
        if (record && await record.handle.requestPermission({mode:'read'})==='granted') {
            // Granting directory access can restore the rest of the queue, too.
            for (const t of state.tracks.values()) {
                const r = unavailable.get(t);
                if (!r) continue;
                try {
                    const file = await r.handle.getFile();
                    if (state.tracks.get(t.id)===t && applySource(t,r,file)) unavailable.delete(t);
                } catch { /* Other folders may still be locked. */ }
            }
            touchLibrary();
            if (state.tracks.get(track.id)===track && !track._audioMissing) return true;
        }
    } catch { /* File moved or permission denied. */ }
    toast('Выберите исходную папку или файл заново в медиатеке.', 'info', 6000);
    return false;
}

// A read-only music selection never grants permission to write downloads.
const destinationKey = 'music-download-folder';
export let destination;
export async function loadDestination() {
    destination = await kvGet(destinationKey);
}
export async function chooseDestination(reset) {
    try {
        const dir = reset ? null : await window.showDirectoryPicker({id:'puro-downloads',startIn:'music',mode:'readwrite'});
        await kvSetChecked(destinationKey,dir);
        destination = dir;
        return true;
    } catch (e) {
        if (e.name!=='AbortError') toast('Не удалось выбрать папку для загрузок.','warn');
        return false;
    }
}

export async function saveDownload(dir, file) {
    if (await dir.queryPermission({mode:'readwrite'})!=='granted')
        throw Error('Разрешите запись заново в настройках папки для загрузок.');
    let handle;
    try {
        handle = await dir.getFileHandle(file.name);
    } catch (e) {
        if (e.name!=='NotFoundError') throw e;
    }
    if (handle) {
        const existing = await handle.getFile();
        if (!await sameAudio(existing,file)) throw Error('В папке уже есть другой файл с таким именем. Переименуйте его или выберите другую папку.');
        return {file:existing,handle};
    }
    handle = await dir.getFileHandle(file.name,{create:true});
    const writer = await handle.createWritable({mode:'exclusive'});
    try {
        if ((await handle.getFile()).size) throw Error('Файл уже занят. Попробуйте ещё раз.');
        await writer.write(file);
        await writer.close();
    } catch (e) {
        await writer.abort().catch(()=>{});
        throw e;
    }
    const saved = await handle.getFile();
    if (saved.size!==file.size) throw Error('Не удалось записать файл целиком.');
    return {file:saved,handle};
}
