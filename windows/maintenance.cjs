const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const categories = { stems: 'stems', models: 'lyrics-model', runtime: 'lyrics-python-v1', updates: 'updates' };
async function diskSize(directory) {
  const root = await fs.lstat(directory).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!root || !root.isDirectory() || root.isSymbolicLink()) return 0;
  let total = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; })) {
    const item = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) total += await diskSize(item);
    else if (entry.isFile()) total += (await fs.stat(item)).size;
  }
  return total;
}
async function storageInfo(userData) {
  return Object.fromEntries(await Promise.all(Object.entries(categories).map(async ([key, folder]) => [key, await diskSize(path.join(userData, folder))])));
}
async function clearCache(userData, category) {
  if (!['stems', 'models', 'updates'].includes(category)) throw new Error('Эти данные нельзя удалить');
  await fs.rm(path.join(userData, categories[category]), { recursive: true, force: true });
}
const versionParts = value => /^\d+\.\d+\.\d+$/.test(value) ? value.split('.').map(Number) : null;
function newer(candidate, current) {
  const a = versionParts(candidate), b = versionParts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
function selectRelease(releases, current) {
  return releases.filter(r => !r.draft && !r.prerelease && /^windows-\d+\.\d+\.\d+$/.test(r.tag_name))
    .sort((a, b) => newer(a.tag_name.slice(8), b.tag_name.slice(8)) ? -1 : 1)
    .map(r => ({ version: r.tag_name.slice(8), notes: String(r.body || 'Улучшения и исправления Puro Cielo.').slice(0, 12000), asset: r.assets?.find(a => a.name === 'PuroCielo-Setup.exe') }))
    .find(r => newer(r.version, current) && r.asset) || null;
}
async function checkUpdate(current, request = fetch) {
  const response = await request('https://api.github.com/repos/PuroCielo/PuroCielo/releases?per_page=100', { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error('Не удалось проверить обновления. Попробуйте позже.');
  const releases = await response.json();
  if (!Array.isArray(releases)) throw new Error('Некорректный ответ сервера обновлений');
  return selectRelease(releases, current);
}
function updatePath(release, userData) {
  const { asset, version } = release;
  const expected = `https://github.com/PuroCielo/PuroCielo/releases/download/windows-${version}/PuroCielo-Setup.exe`;
  if (!versionParts(version) || asset.browser_download_url !== expected || !/^sha256:[a-f0-9]{64}$/.test(asset.digest || '') || !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 1024 ** 3) throw new Error('Не удалось проверить подлинность файла обновления');
  return path.join(userData, 'updates', 'PuroCielo-'+version+'-Setup.exe');
}
async function verifiedInstaller(release, userData) {
  const target = updatePath(release, userData);
  const info = await fs.lstat(target).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!info?.isFile() || info.size !== release.asset.size) return null;
  const hash = createHash('sha256');
  for await (const chunk of require('node:fs').createReadStream(target)) hash.update(chunk);
  return 'sha256:'+hash.digest('hex') === release.asset.digest ? target : null;
}
async function downloadUpdate(release, userData, request = fetch) {
  const { asset } = release;
  const expected = asset.browser_download_url;
  const target = updatePath(release, userData), partial = target+'.partial';
  await fs.mkdir(path.dirname(target), { recursive:true });
  if (await verifiedInstaller(release, userData)) return target;
  await fs.rm(partial, { force:true });
  const response = await request(expected, { signal: AbortSignal.timeout(20 * 60 * 1000) });
  if (!response.ok || !response.body) throw new Error('Не удалось скачать обновление');
  const file = await fs.open(partial, 'wx'); const hash = createHash('sha256'); let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length; if (size > asset.size) throw new Error('Неверный размер обновления');
      hash.update(chunk); await file.writeFile(chunk);
    }
    if (size !== asset.size || `sha256:${hash.digest('hex')}` !== asset.digest) throw new Error('Проверка обновления не пройдена');
  } catch (error) { await file.close(); await fs.rm(partial, { force: true }); throw error; }
  await file.close(); await fs.rename(partial, target); return target;
}
async function installUpdate(release, userData, spawn = require('node:child_process').spawn) {
  const file = await verifiedInstaller(release, userData);
  if (!file) throw new Error('Обновление не прошло проверку. Проверьте обновления ещё раз.');
  await new Promise((resolve, reject) => {
    const child = spawn(file, ['/S', '--updated', '--force-run'], {
      detached:true, stdio:'ignore', windowsHide:true, cwd:path.dirname(file)
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
async function cleanInstalledUpdates(userData, current) {
  const dir = path.join(userData, 'updates');
  for (const name of await fs.readdir(dir).catch(()=>[])) {
    const match = /^PuroCielo-(\d+\.\d+\.\d+)-Setup\.exe(?:\.partial)?$/.exec(name);
    if (match && !newer(match[1], current)) await fs.unlink(path.join(dir,name)).catch(()=>{});
  }
}
module.exports = { installUpdate, cleanInstalledUpdates, diskSize, storageInfo, clearCache, newer, selectRelease, checkUpdate, downloadUpdate };
