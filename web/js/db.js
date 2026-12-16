// IndexedDB: файлы библиотеки ('files'), состояние приложения ('kv'), кэш текстов ('lyrics')
let dbp;
function open() {
    if (dbp)
        return dbp;
    dbp = new Promise((res, rej) => {
        let r;
        try {
            r = indexedDB.open('puro-library', 2);
        }
        catch (e) {
            return rej(e);
        }
        r.onupgradeneeded = () => {
            const db = r.result;
            if (!db.objectStoreNames.contains('files'))
                db.createObjectStore('files', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('kv'))
                db.createObjectStore('kv');
            if (!db.objectStoreNames.contains('lyrics'))
                db.createObjectStore('lyrics');
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
    });
    return dbp;
}
async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
        const t = db.transaction(store, mode), s = t.objectStore(store);
        const req = fn(s);
        t.oncomplete = () => res(req && req.result);
        t.onerror = t.onabort = () => rej(t.error);
    });
}
const safe = f => async (...a) => { try {
    return await f(...a);
}
catch (e) {
    console.warn('IndexedDB:', e);
    return undefined;
} };
export const getFileChecked = id => tx('files', 'readonly', s => s.get(id));
export const putFileChecked = rec => tx('files', 'readwrite', s => s.put(rec));
export const putFile = safe(putFileChecked);
export const allFiles = safe(async () => (await tx('files', 'readonly', s => s.getAll())) || []);
export const delFile = safe(id => tx('files', 'readwrite', s => s.delete(id)));
export const clearFiles = safe(() => tx('files', 'readwrite', s => s.clear()));
export const kvGet = safe(k => tx('kv', 'readonly', s => s.get(k)));
export const kvSetChecked = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
export const kvSet = safe(kvSetChecked);
export const lyGet = safe(k => tx('lyrics', 'readonly', s => s.get(k)));
export const lyKeys = safe(async () => (await tx('lyrics', 'readonly', s => s.getAllKeys())) || []);
export const lySetChecked = (k, v) => tx('lyrics', 'readwrite', s => s.put(v, k));
export const lySet = safe(lySetChecked);

const protectedLyricsKey = key => /^(manual:|off:|local-alignment-|bad\|)/.test(String(key));
async function walkStore(store, mode, visit) {
    const db = await open();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(store, mode), request = transaction.objectStore(store).openCursor();
        request.onsuccess = () => { const cursor = request.result; if (cursor) { visit(cursor); cursor.continue(); } };
        transaction.oncomplete = resolve;
        transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
}
export async function storageSummary() {
    const result = { music: 0, referenced: 0, lyrics: 0, savedLyrics: 0, count: 0 };
    await walkStore('files', 'readonly', cursor => {
        const r = cursor.value; result.count++;
        result.music += (r.blob?.size || 0) + (r.coverBlob?.size || 0);
        if (r.native || r.local) result.referenced += r.size || 0;
    });
    await walkStore('lyrics', 'readonly', cursor => {
        result[protectedLyricsKey(cursor.key) ? 'savedLyrics' : 'lyrics'] += new Blob([JSON.stringify(cursor.value)]).size;
    });
    return result;
}
export const clearLyricsCache = () => walkStore('lyrics', 'readwrite', cursor => { if (!protectedLyricsKey(cursor.key)) cursor.delete(); });
