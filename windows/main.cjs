const { app, BrowserWindow, Menu, shell, ipcMain, net } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { fetchText } = require('./lyrics-fetch.cjs');
const { cancelAlignment, whileIdle } = require('./lyrics-engine.cjs');
const { startBridge } = require('./lyrics-bridge.cjs');
const { runAlignment } = require('./lyrics-request.cjs');
const maintenance = require('./maintenance.cjs');
let bridge, latestUpdate, updating = false;
const safeResult = async fn => { try { return await fn(); } catch (error) { return { error: error.message }; } };
const alignmentOptions = () => ({ userData: app.getPath('userData'), resources: process.resourcesPath });
// Сохраняем профиль старой версии 1.7.0 (name: puro-cielo).
app.setName('puro-cielo');
app.setPath('userData', path.join(app.getPath('appData'), 'puro-cielo'));
let win;
const playerFile = path.join(__dirname, 'renderer', 'index.html');
const playerURL = pathToFileURL(playerFile).href;
function external(raw) {
  try { const u = new URL(raw); if (['https:', 'http:'].includes(u.protocol)) shell.openExternal(u.href).catch(() => {}); } catch {}
}
ipcMain.handle('fetch-text', (event, url) => win && event.sender === win.webContents ? fetchText(url) : '');
const trustedAlignment = event => win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
for (const [channel, refine] of [['align-lyrics', false], ['force-align', true]]) {
  ipcMain.handle(channel, async (event, payload) => {
    if (!trustedAlignment(event)) throw new Error('Недоступно');
    try { return { lines: await runAlignment(refine, payload, { ...alignmentOptions(), onProgress: progress => { if (!event.sender.isDestroyed()) event.sender.send('alignment-progress', progress); } }) }; }
    catch (error) { return { error: error.message }; }
  });
}
ipcMain.handle('storage-info', event => trustedAlignment(event) ? safeResult(() => maintenance.storageInfo(app.getPath('userData'))) : { error: 'Недоступно' });
ipcMain.handle('clear-cache', (event, category) => trustedAlignment(event) ? safeResult(() => whileIdle(async () => {
  if (updating) throw new Error('Дождитесь завершения обновления');
  await maintenance.clearCache(app.getPath('userData'), category); return { ok: true };
})) : { error: 'Недоступно' });
// Use Chromium's system proxy for both the release list and the signed asset redirect.
const updateRequest = (url, options) => net.fetch(url, { ...options, credentials:'omit', cache:'no-store' });
ipcMain.handle('check-update', event => trustedAlignment(event) ? safeResult(async () => {
  if (updating) throw new Error('Обновление уже загружается');
  updating = true;
  try {
    const release = await maintenance.checkUpdate(app.getVersion(), updateRequest);
    if (!release) { latestUpdate = null; return { current:true }; }
    await maintenance.downloadUpdate(release, app.getPath('userData'), updateRequest);
    latestUpdate = release;
    return { ready:true, version:release.version, notes:release.notes };
  } finally { updating = false; }
}) : { error: 'Недоступно' });
ipcMain.handle('install-update', event => trustedAlignment(event) ? safeResult(() => whileIdle(async () => {
  if (updating || !latestUpdate) throw new Error('Сначала проверьте обновления');
  updating = true;
  try {
    await maintenance.installUpdate(latestUpdate, app.getPath('userData'));
    setImmediate(() => app.quit());
    return { ok:true };
  } catch (error) { updating = false; throw error; }
})) : { error: 'Недоступно' });
ipcMain.handle('cancel-alignment', event => { if (trustedAlignment(event)) cancelAlignment(); });
app.on('before-quit', () => { bridge?.close(); cancelAlignment(); });
function create() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({ width: 1320, height: 860, minWidth: 420, minHeight: 600,
    backgroundColor: '#111113', title: 'Puro Cielo', autoHideMenuBar: true,
    icon: path.join(__dirname, 'renderer', 'icons', 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
  for (const event of ['minimize', 'hide']) win.on(event, () => win?.webContents.send('window-visibility', false));
  for (const event of ['restore', 'show']) win.on(event, () => win?.webContents.send('window-visibility', true));
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Разрешаем локальное окно мини-плеера, которое заполняется самим приложением.
    if (!url || url === 'about:blank') return { action: 'allow', overrideBrowserWindowOptions: {
      width: 300, height: 420, autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    } };
    external(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.split('#')[0] === playerURL) return;
    event.preventDefault();
    external(url);
  });
  win.on('closed', () => { cancelAlignment(); win = null; });
  win.loadFile(playerFile);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    void maintenance.cleanInstalledUpdates(app.getPath('userData'), app.getVersion());
    create();
    bridge = startBridge({ run: (refine, payload, signal, onProgress) => runAlignment(refine, payload, { ...alignmentOptions(), signal, onProgress }) });
    bridge.ready.catch(error => console.warn('Browser connection unavailable:', error.message));
  });
  app.on('window-all-closed', () => app.quit());
}
