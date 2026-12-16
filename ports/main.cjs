const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
let player;
function openPlayer() {
  player = new BrowserWindow({
    title: 'Puro Cielo', width: 1240, height: 820, minWidth: 400, minHeight: 540,
    backgroundColor: '#111113', autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  player.webContents.on('will-navigate', event => event.preventDefault());
  player.webContents.setWindowOpenHandler(({url}) => {
    if (url === 'about:blank') return { action: 'allow', overrideBrowserWindowOptions: {
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    }};
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  player.on('closed', () => { player = null; });
  player.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
app.whenReady().then(() => {
  openPlayer();
  app.on('activate', () => { if (!player) openPlayer(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
