import { getFileChecked, putFileChecked } from './db.js';
import { state, touchLibrary } from './state.js';
export async function restoreEvictedAudio(id, file) {
    const record = await getFileChecked(id), track = state.tracks.get(id);
    if (!record?.audioMissing) return false;
    if (file.name !== record.name || file.size !== record.meta?.size) throw new Error('Для восстановления нужен исходный файл с тем же именем и размером');
    await putFileChecked({...record,blob:file,audioMissing:false});
    if (track) { track.url=URL.createObjectURL(file); track._audioMissing=false; track._unavailable=false; }
    touchLibrary(); return true;
}
