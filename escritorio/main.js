// Control Gastos para Windows: abre la app en su propia ventana y, si quieres, un widget siempre visible.
// Sin servidor, los datos se guardan en %APPDATA%\Control Gastos (solo en este ordenador).
// Con servidor, la ventana abre la dirección de tu servidor.
'use strict';
const { app, BrowserWindow, shell, Menu, Tray, screen, nativeImage, dialog, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

if (!app.requestSingleInstanceLock()) app.quit();
const LOCAL = path.join(__dirname, 'app', 'index.html');
const MINI = path.join(__dirname, 'app', 'mini.html');
const ICONO = path.join(__dirname, 'build', 'icon.png');
const EXE = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;

/* ---------- lo que se recuerda entre sesiones (nada de tus movimientos) ---------- */
const CFG_F = () => path.join(app.getPath('userData'), 'ventana.json');
let cfg = {};
const guarda = () => { try { fs.writeFileSync(CFG_F(), JSON.stringify(cfg)); } catch (e) { /* sin permisos: no se recuerda */ } };

let win = null, mini = null, tray = null;
const esWeb = (u) => /^https?:/.test(u);

function abreEnlace({ url }) {
  if (url.startsWith('cg-app://')) {
    const que = url.slice(9).replace(/\/+$/, '');
    if (que === 'modo') verApp().loadFile(LOCAL, { hash: 'modo' });   // elegir dónde guardar los datos
    else if (que === 'mini') ponMini(true);
    else if (que === 'mini-no') ponMini(false);
    else if (que === 'apuntar') verApp('apuntar');
    else if (que === 'abrir') verApp();
    else if (que === 'actualizar') buscaVersion(true);
    return { action: 'deny' };
  }
  if (esWeb(url)) shell.openExternal(url);
  return { action: 'deny' };
}
const prefs = { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };
const agente = (w) => w.webContents.setUserAgent(w.webContents.getUserAgent() + ' ControlGastosApp/windows/' + app.getVersion());

/* ---------- ventana de la app ---------- */
function verApp(seccion) {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    if (seccion) win.webContents.executeJavaScript(`location.hash=${JSON.stringify(seccion)}`).catch(() => {});
    return win;
  }
  win = new BrowserWindow({
    width: 1200, height: 820, minWidth: 380, minHeight: 600,
    title: 'Control Gastos', backgroundColor: '#0e0b13', autoHideMenuBar: true, icon: ICONO, webPreferences: prefs,
  });
  agente(win);
  let pendiente = seccion;
  win.webContents.on('did-finish-load', async () => {
    const url = win.webContents.getURL();
    if (esWeb(url)) recuerdaServidor(new URL('./', url.split('#')[0]).href);
    else if (url.startsWith('file:')) {
      // App sin servidor (o a punto de saltar a él): se mira qué se eligió.
      const c = await win.webContents.executeJavaScript("(()=>{try{return JSON.parse(localStorage.getItem('cg-conexion')||'null')}catch(e){return null}})()").catch(() => 'saltando');
      // si mientras tanto ya ha saltado al servidor, la respuesta no vale
      if (!win || !win.webContents.getURL().startsWith('file:')) return;
      if (c === 'saltando' || (c && c.modo === 'servidor')) return;
      recuerdaServidor('');
    }
    if (pendiente) { const s = pendiente; pendiente = null; win.webContents.executeJavaScript(`location.hash=${JSON.stringify(s)}`).catch(() => {}); }
  });
  win.webContents.setWindowOpenHandler(abreEnlace);
  // Solo se navega dentro de la ventana a la app local o a http(s) (tu servidor).
  win.webContents.on('will-navigate', (e, url) => { if (!/^(file|https?):/.test(url)) e.preventDefault(); });
  win.on('closed', () => { win = null; });
  win.loadFile(LOCAL);
  return win;
}
function recuerdaServidor(url) {
  if (cfg.servidor === url) return;
  cfg.servidor = url; guarda();
  if (mini) cargaMini();
}

/* ---------- widget: ventanita siempre visible ---------- */
function cargaMini() {
  if (cfg.servidor) mini.loadURL(cfg.servidor + 'mini').catch(() => {});
  else mini.loadFile(MINI).catch(() => {});
}
function sitioMini() {
  const W = 270, H = 100, a = screen.getPrimaryDisplay().workArea;
  let { x, y } = cfg;
  const dentro = Number.isFinite(x) && Number.isFinite(y) && screen.getAllDisplays().some(({ workArea: d }) => x >= d.x - 20 && y >= d.y - 20 && x + 60 <= d.x + d.width && y + 40 <= d.y + d.height);
  if (!dentro) { x = a.x + a.width - W - 16; y = a.y + a.height - H - 16; }
  return { x, y, width: W, height: H };
}
function ponMini(si) {
  cfg.mini = si; guarda();
  if (!si) { if (mini) mini.close(); if (tray) menu(); return; }
  if (mini) { mini.showInactive(); return; }
  mini = new BrowserWindow({
    ...sitioMini(), frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, show: false, title: 'Puedes gastar', icon: ICONO, webPreferences: prefs,
  });
  mini.setAlwaysOnTop(true, 'floating');
  agente(mini);
  mini.webContents.setWindowOpenHandler(abreEnlace);
  mini.webContents.on('will-navigate', (e) => e.preventDefault());
  // Si el servidor no responde o es de una versión sin widget, se dice en la propia ventanita y se reintenta.
  mini.webContents.on('did-navigate', (e, url, code) => { if (esWeb(url) && code >= 400) mini.loadFile(MINI, { hash: 'viejo' }).catch(() => {}); });
  mini.webContents.on('did-fail-load', (e, code, desc, url, principal) => { if (principal && code !== -3) setTimeout(() => mini && cargaMini(), 30000); });
  mini.once('ready-to-show', () => mini && mini.showInactive());
  setTimeout(() => mini && !mini.isVisible() && mini.showInactive(), 4000);
  mini.on('moved', () => { if (mini) { [cfg.x, cfg.y] = mini.getPosition(); guarda(); } });
  mini.on('closed', () => { mini = null; });
  cargaMini();
  if (!tray) bandeja(); else menu();
}

/* ---------- icono junto al reloj ---------- */
function bandeja() {
  tray = new Tray(nativeImage.createFromPath(ICONO).resize({ width: 16, height: 16 }));
  tray.setToolTip('Control Gastos');
  tray.on('click', () => verApp());
  menu();
}
function menu() {
  const login = app.getLoginItemSettings({ path: EXE, args: ['--widget'] }).openAtLogin;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir Control Gastos', click: () => verApp() },
    { label: 'Apuntar un gasto', click: () => verApp('apuntar') },
    { type: 'separator' },
    { label: 'Widget siempre visible', type: 'checkbox', checked: !!cfg.mini, click: (i) => ponMini(i.checked) },
    { label: 'Mostrarlo al encender el ordenador', type: 'checkbox', checked: login, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked, path: EXE, args: ['--widget'] }) },
    { label: 'Buscar actualización', click: () => buscaVersion(true) },
    { type: 'separator' },
    { label: 'Salir', click: () => app.quit() },
  ]));
}

/* ---------- actualizaciones: se miran en las Releases de GitHub ---------- */
const REPO = 'CarouDCG/Control-Gastos';
const PORTABLE = !!process.env.PORTABLE_EXECUTABLE_FILE;
let updater = null, aMano = false, avisada = '';
const pregunta = (o) => dialog.showMessageBox({ type: 'info', title: 'Control Gastos', noLink: true, ...o }).then((r) => r.response).catch(() => 1);
const mayor = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

async function buscaVersion(manual) {
  aMano = !!manual;
  try {
    if (!app.isPackaged || PORTABLE) {
      // La portable no se puede cambiar sola: avisa y abre la descarga.
      const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const v = String((await r.json()).tag_name || '').replace(/^v/, '');
      if (!mayor(v, app.getVersion())) { if (manual) pregunta({ message: `Tienes la última versión (${app.getVersion()}).`, buttons: ['Vale'] }); return; }
      if (!manual && avisada === v) return;
      avisada = v;
      if (await pregunta({ message: `Hay una versión nueva: ${v}`, detail: 'Descárgala y cambia tu archivo por el nuevo. Tus datos no se tocan.', buttons: ['Descargar', 'Ahora no'], cancelId: 1 }) === 0) shell.openExternal(`https://github.com/${REPO}/releases/latest`);
      return;
    }
    if (!updater) {
      updater = require('electron-updater').autoUpdater;
      updater.autoDownload = true;
      updater.autoInstallOnAppQuit = true;   // si no reinicias ahora, se instala al cerrar
      updater.on('update-not-available', () => { if (aMano) pregunta({ message: `Tienes la última versión (${app.getVersion()}).`, buttons: ['Vale'] }); aMano = false; });
      updater.on('update-available', (i) => { if (aMano) pregunta({ message: `Bajando la versión ${i.version}…`, detail: 'Te aviso cuando esté lista.', buttons: ['Vale'] }); aMano = false; });
      updater.on('error', () => { if (aMano) pregunta({ type: 'warning', message: 'No se pudo buscar la actualización', detail: 'Mira si tienes internet y prueba más tarde.', buttons: ['Vale'] }); aMano = false; });
      updater.on('update-downloaded', async (i) => {
        if (avisada === i.version) return;
        avisada = i.version;
        if (await pregunta({ message: `La versión ${i.version} está lista`, detail: 'Se instala en unos segundos y tus datos no se tocan.', buttons: ['Actualizar ahora', 'Al cerrar la app'], cancelId: 1 }) === 0) updater.quitAndInstall(true, true);
      });
    }
    await updater.checkForUpdates();
  } catch (e) {
    if (aMano && !updater) pregunta({ type: 'warning', message: 'No se pudo buscar la actualización', detail: 'Mira si tienes internet y prueba más tarde.', buttons: ['Vale'] });
  }
}

app.on('second-instance', () => verApp());
app.whenReady().then(() => {
  try { cfg = JSON.parse(fs.readFileSync(CFG_F(), 'utf8')) || {}; } catch (e) { cfg = {}; }
  Menu.setApplicationMenu(null);
  if (cfg.mini) ponMini(true);
  if (!cfg.mini || !process.argv.includes('--widget')) verApp();
  if (app.isPackaged) { setTimeout(() => buscaVersion(false), 15000); setInterval(() => buscaVersion(false), 6 * 3600 * 1000); }
});
// Con el widget puesto, cerrar la ventana de la app no lo quita.
app.on('window-all-closed', () => app.quit());
