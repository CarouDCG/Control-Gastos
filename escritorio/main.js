// Control Gastos para Windows: abre la app en su propia ventana.
// Sin servidor, los datos se guardan en %APPDATA%\Control Gastos (solo en este ordenador).
// Con servidor, la ventana abre la dirección de tu servidor.
'use strict';
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('node:path');

if (!app.requestSingleInstanceLock()) app.quit();
const LOCAL = path.join(__dirname, 'app', 'index.html');

function crear() {
  const win = new BrowserWindow({
    width: 1200, height: 820, minWidth: 380, minHeight: 600,
    title: 'Control Gastos', backgroundColor: '#0e0b13', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setUserAgent(win.webContents.getUserAgent() + ' ControlGastosApp/windows');
  win.loadFile(LOCAL);
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Desde el servidor: volver a la pantalla de elegir dónde guardar los datos.
    if (url.startsWith('cg-app://')) { win.loadFile(LOCAL, { hash: 'modo' }); return { action: 'deny' }; }
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Solo se navega dentro de la ventana a la app local o a http(s) (tu servidor).
  win.webContents.on('will-navigate', (e, url) => { if (!/^(file|https?):/.test(url)) e.preventDefault(); });
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
}
app.whenReady().then(crear);
app.on('window-all-closed', () => app.quit());
