'use strict';
/*
 * Control Gastos — servidor autoalojado.
 * Sin dependencias: solo Node.js (>= 20). Guarda todo en archivos JSON dentro de DATA_DIR.
 *
 *  DATA_DIR/users.json            usuarios (contraseñas con scrypt, nunca en claro)
 *  DATA_DIR/sessions.json         sesiones (solo el hash del token)
 *  DATA_DIR/u/<id>/base.json      datos de partida de cada usuario
 *  DATA_DIR/u/<id>/kv.json        lo que apunta en la app (movimientos, ajustes…)
 *  DATA_DIR/u/<id>/fotos/*.jpg    fotos de sus tickets
 *
 * El panel de administración solo maneja cuentas: crear, poner contraseña temporal,
 * dar o quitar permisos y borrar. Ninguna ruta de administración lee los datos de otro usuario.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = +process.env.PORT || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'app');
const PUB_DIR = path.join(ROOT, 'public');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const COOKIE_SECURE = process.env.COOKIE_SECURE; // '1' fuerza Secure, '0' lo quita, vacío = automático
const SESSION_DAYS = +process.env.SESSION_DAYS || 60;
const MAX_BODY = 40 * 1024 * 1024;
const MAX_FOTO = 6 * 1024 * 1024;   // por foto; la app las manda ya reducidas
const MAX_FOTOS = 3000;             // por usuario
const COOKIE = 'cg_sid';

try { fs.mkdirSync(path.join(DATA_DIR, 'u'), { recursive: true }); fs.accessSync(DATA_DIR, fs.constants.W_OK); }
catch (e) { console.error(`No puedo escribir en ${DATA_DIR} (${e.code}). Si usas una carpeta propia como volumen, dale permisos al usuario 1000: sudo chown -R 1000:1000 <carpeta>`); process.exit(1); }

/* ---------- utilidades de archivos ---------- */
function readJSON(f, def) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') console.error('No se pudo leer', f, e.message); return def; }
}
function writeJSON(f, obj) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, f);
}
const USERS_F = path.join(DATA_DIR, 'users.json');
const SESS_F = path.join(DATA_DIR, 'sessions.json');
let USERS = readJSON(USERS_F, { users: [] });
let SESS = readJSON(SESS_F, {});
const saveUsers = () => writeJSON(USERS_F, USERS);
let sessTimer = null;
const saveSess = (now) => { clearTimeout(sessTimer); if (now) return writeJSON(SESS_F, SESS); sessTimer = setTimeout(() => writeJSON(SESS_F, SESS), 2000); };
const userDir = (id) => path.join(DATA_DIR, 'u', id);
const findUser = (id) => USERS.users.find((u) => u.id === id);
const findByName = (n) => USERS.users.find((u) => u.name === String(n || '').trim().toLowerCase());

/* ---------- contraseñas ---------- */
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashPass(pass, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pass), salt, 64, SCRYPT).toString('hex') };
}
function checkPass(u, pass) {
  const h = crypto.scryptSync(String(pass), u.salt, 64, SCRYPT);
  return crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex'));
}
const validName = (n) => /^[a-z0-9._-]{2,32}$/.test(n);
const validPass = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 200;

/* ---------- sesiones ---------- */
const tokHash = (t) => crypto.createHash('sha256').update(t).digest('hex');
function newSession(uid) {
  const tok = crypto.randomBytes(32).toString('base64url');
  SESS[tokHash(tok)] = { uid, exp: Date.now() + SESSION_DAYS * 864e5, seen: Date.now() };
  saveSess(true);
  return tok;
}
function parseCookies(req) {
  const o = {};
  for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }
  return o;
}
function getSession(req) {
  const tok = parseCookies(req)[COOKIE]; if (!tok) return null;
  const k = tokHash(tok), s = SESS[k]; if (!s) return null;
  if (s.exp < Date.now() || !findUser(s.uid)) { delete SESS[k]; saveSess(); return null; }
  if (Date.now() - s.seen > 864e5) { s.seen = Date.now(); s.exp = Date.now() + SESSION_DAYS * 864e5; saveSess(); }
  return { key: k, user: findUser(s.uid) };
}
function dropSessions(uid, exceptKey) {
  for (const k of Object.keys(SESS)) if (SESS[k].uid === uid && k !== exceptKey) delete SESS[k];
  saveSess(true);
}
const isHttps = (req) => COOKIE_SECURE === '1' || (COOKIE_SECURE !== '0' && (req.socket.encrypted || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https')));
function setCookie(req, res, tok, maxAge) {
  res.setHeader('Set-Cookie', `${COOKIE}=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`);
}

/* ---------- freno a intentos de contraseña ---------- */
const FAILS = new Map();
const clientIp = (req) => (TRUST_PROXY && (req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
function blocked(key) { const f = FAILS.get(key); return f && f.until > Date.now(); }
function fail(key) { const f = FAILS.get(key) || { n: 0, until: 0 }; f.n++; if (f.n >= 8) { f.until = Date.now() + 15 * 60e3; f.n = 0; } FAILS.set(key, f); }
setInterval(() => { const t = Date.now(); for (const [k, f] of FAILS) if (f.until < t && f.n === 0) FAILS.delete(k); }, 10 * 60e3).unref();

/* ---------- datos de cada usuario ---------- */
const EMPTY_BASE = () => readJSON(path.join(APP_DIR, 'base-vacia.json'), { cats: [], open: {}, tx: [], rec: [] });
function loadBase(uid) { return readJSON(path.join(userDir(uid), 'base.json'), null) || EMPTY_BASE(); }
function loadKv(uid) { return readJSON(path.join(userDir(uid), 'kv.json'), { rev: 0, data: {} }); }
function validBase(b) { return b && typeof b === 'object' && Array.isArray(b.tx) && Array.isArray(b.cats); }

/* ---------- respuestas ---------- */
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};
function send(res, code, body, type = 'text/html; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC_HEADERS, ...extra });
  res.end(body);
}
const json = (res, code, obj, extra) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8', extra);
const safeJSON = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
function readBody(req) {
  return new Promise((ok, ko) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { ko(Object.assign(new Error('Demasiado grande'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { ko(Object.assign(new Error('JSON no válido'), { code: 400 })); } });
    req.on('error', ko);
  });
}

/* ---------- páginas sencillas (entrar, primer uso, cambiar contraseña, administración) ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PWA_HEAD = `<link rel="manifest" href="manifest.webmanifest"><meta name="theme-color" content="#1a1024"><link rel="apple-touch-icon" href="icon-192.png"><link rel="icon" href="icon-192.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><script>if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}))</script>`;
function page(title, body, script = '') {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${esc(title)} · Control Gastos</title>${PWA_HEAD}
<style>
:root{color-scheme:dark;--bg:#0e0b13;--card:#17121f;--line:#2b2337;--ink:#f1ecf7;--mut:#a79db5;--acc:#a785ec;--red:#ff8a80}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;min-height:100vh;display:flex;justify-content:center;padding:max(24px,env(safe-area-inset-top)) 16px 40px}
main{width:100%;max-width:${title === 'Administración' ? 760 : 400}px}h1{font:400 30px/1.15 Georgia,serif;margin:28px 0 6px}p.s{color:var(--mut);margin:0 0 22px}
label{display:block;font-size:14px;color:var(--mut);margin:14px 0 6px}input{width:100%;min-height:46px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink);font:inherit;padding:0 14px}input:focus{outline:2px solid var(--acc);outline-offset:1px}
button,.b{min-height:44px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink);font:inherit;font-weight:600;padding:0 16px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
button.p{background:var(--acc);border-color:var(--acc);color:#140d1f;width:100%;margin-top:22px}button:disabled{opacity:.6}
.e{color:var(--red);min-height:22px;margin:10px 0 0;font-size:15px}.ok{color:#8fe3b0}.box{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden}
.u{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 10px;padding:12px 14px;border-top:1px solid var(--line);align-items:center}.u:first-child{border-top:0}.u small{color:var(--mut);display:block}.u .ac{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.u .ac button{min-height:38px;padding:0 12px;font-size:14px}
@media(max-width:560px){.u{grid-template-columns:1fr}.u .ac{justify-content:flex-start}}
.tag{font-size:12px;white-space:nowrap;border:1px solid var(--line);border-radius:99px;padding:1px 8px;margin-left:6px;color:var(--mut)}.row2{display:flex;gap:10px;align-items:center;margin-top:12px}.row2 input[type=checkbox]{width:22px;min-height:22px;height:22px;accent-color:var(--acc)}
h2{font-size:15px;color:var(--mut);margin:28px 0 10px}.top{display:flex;justify-content:space-between;align-items:center;gap:10px}
</style></head><body><main>${body}</main><script>
const api=(u,b,m='POST')=>fetch(u,{method:m,credentials:'same-origin',headers:{'Content-Type':'application/json','X-App':'1'},body:b?JSON.stringify(b):undefined}).then(async r=>{const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Error '+r.status);return j});
${script}</script></body></html>`;
}
const loginPage = () => page('Entrar', `<h1>Control Gastos</h1><p class="s">Entra con tu usuario.</p>
<form id="f"><label for="n">Usuario</label><input id="n" autocomplete="username" autocapitalize="none" required>
<label for="p">Contraseña</label><input id="p" type="password" autocomplete="current-password" required>
<button class="p" id="b">Entrar</button><p class="e" id="e" role="alert"></p></form>
<p class="s" style="margin-top:20px">¿Has olvidado la contraseña? Pide al administrador que te ponga una temporal.</p>`,
`f.onsubmit=e=>{e.preventDefault();b.disabled=true;api('api/login',{name:n.value,pass:p.value}).then(()=>location.href='./').catch(x=>{e2(x.message)}).finally(()=>b.disabled=false)};const e2=m=>document.getElementById('e').textContent=m;`);
const setupPage = () => page('Primer uso', `<h1>Bienvenido</h1><p class="s">Crea el usuario administrador. Con él podrás crear las cuentas del resto de la familia. Tendrá también sus propias finanzas, como cualquier otro usuario.</p>
<form id="f"><label for="n">Usuario (minúsculas, sin espacios)</label><input id="n" autocomplete="username" autocapitalize="none" pattern="[a-z0-9._-]{2,32}" required>
<label for="p">Contraseña (mínimo 8 caracteres)</label><input id="p" type="password" autocomplete="new-password" minlength="8" required>
<label for="p2">Repite la contraseña</label><input id="p2" type="password" autocomplete="new-password" minlength="8" required>
<button class="p" id="b">Crear y entrar</button><p class="e" id="e" role="alert"></p></form>`,
`f.onsubmit=ev=>{ev.preventDefault();const E=document.getElementById('e');if(p.value!==p2.value)return E.textContent='Las contraseñas no coinciden';b.disabled=true;api('api/setup',{name:n.value.trim().toLowerCase(),pass:p.value}).then(()=>location.href='./').catch(x=>E.textContent=x.message).finally(()=>b.disabled=false)};`);
const changePage = (u) => page('Nueva contraseña', `<h1>Pon tu contraseña</h1><p class="s">Hola, ${esc(u.name)}. Has entrado con una contraseña temporal: elige una nueva que solo sepas tú.</p>
<form id="f"><label for="o">Contraseña temporal</label><input id="o" type="password" autocomplete="current-password" required>
<label for="p">Nueva contraseña (mínimo 8 caracteres)</label><input id="p" type="password" autocomplete="new-password" minlength="8" required>
<label for="p2">Repite la nueva</label><input id="p2" type="password" autocomplete="new-password" minlength="8" required>
<button class="p" id="b">Guardar y entrar</button><p class="e" id="e" role="alert"></p></form>`,
`f.onsubmit=ev=>{ev.preventDefault();const E=document.getElementById('e');if(p.value!==p2.value)return E.textContent='Las nuevas no coinciden';b.disabled=true;api('api/password',{old:o.value,new:p.value}).then(()=>location.href='./').catch(x=>E.textContent=x.message).finally(()=>b.disabled=false)};`);
const adminPage = (me) => page('Administración', `<div class="top"><h1>Usuarios</h1><a class="b" href="./">Volver a la app</a></div>
<p class="s">Aquí solo gestionas cuentas. No puedes ver los movimientos ni el dinero de nadie: esos datos solo los ve cada usuario al entrar.</p>
<div class="box" id="lista"></div>
<h2>Crear usuario</h2>
<form id="f" class="box" style="padding:4px 14px 16px"><label for="n">Usuario (minúsculas, sin espacios)</label><input id="n" autocapitalize="none" pattern="[a-z0-9._-]{2,32}" required>
<label for="p">Contraseña temporal (mínimo 8). Al entrar la primera vez tendrá que cambiarla.</label><input id="p" minlength="8" required autocomplete="off">
<div class="row2"><input type="checkbox" id="a"><label for="a" style="margin:0">También puede administrar usuarios</label></div>
<button class="p" id="b">Crear usuario</button><p class="e" id="e" role="alert"></p></form>`,
`const ME=${safeJSON(me.id)};const E=document.getElementById('e');const L=document.getElementById('lista');
const gen=()=>{const c='abcdefghjkmnpqrstuvwxyz23456789';let s='';const r=crypto.getRandomValues(new Uint8Array(10));for(const x of r)s+=c[x%c.length];return s};
p.value=gen();
const f2=t=>t?new Date(t).toLocaleString('es-ES',{dateStyle:'medium',timeStyle:'short'}):'nunca';
function pinta(){api('api/admin/users',null,'GET').then(us=>{L.innerHTML=us.map(u=>\`<div class="u"><div><b>\${u.name}</b>\${u.admin?'<span class="tag">admin</span>':''}\${u.must?'<span class="tag">contraseña temporal</span>':''}<small>Último acceso: \${f2(u.last)}</small></div><div class="ac"><button data-r="\${u.id}" data-n="\${u.name}">Contraseña temporal</button>\${u.id===ME?'':\`<button data-a="\${u.id}" data-v="\${u.admin?0:1}">\${u.admin?'Quitar admin':'Hacer admin'}</button><button data-d="\${u.id}" data-n="\${u.name}" style="color:var(--red)">Borrar</button>\`}</div></div>\`).join('')}).catch(x=>L.innerHTML='<p class="e" style="padding:12px">'+x.message+'</p>')}
pinta();
f.onsubmit=ev=>{ev.preventDefault();E.textContent='';b.disabled=true;const nm=n.value.trim().toLowerCase(),pw=p.value;api('api/admin/users',{name:nm,pass:pw,admin:a.checked}).then(()=>{E.innerHTML='<span class="ok">Creado. Pásale estos datos: usuario <b>'+nm+'</b>, contraseña <b>'+pw+'</b></span>';n.value='';a.checked=false;p.value=gen();pinta()}).catch(x=>E.textContent=x.message).finally(()=>b.disabled=false)};
L.onclick=ev=>{const r=ev.target.closest('[data-r]'),d=ev.target.closest('[data-d]'),ad=ev.target.closest('[data-a]');
 if(r){const pw=prompt('Contraseña temporal para '+r.dataset.n+' (mínimo 8). Tendrá que cambiarla al entrar. Se cerrarán sus sesiones abiertas.',gen());if(!pw)return;api('api/admin/users/'+r.dataset.r+'/reset',{pass:pw}).then(()=>{alert('Listo. Pásale a '+r.dataset.n+' esta contraseña: '+pw);pinta()}).catch(x=>alert(x.message))}
 if(ad){api('api/admin/users/'+ad.dataset.a+'/admin',{admin:ad.dataset.v==='1'}).then(pinta).catch(x=>alert(x.message))}
 if(d){const c=prompt('Esto borra el usuario y TODOS sus datos, sin vuelta atrás. Escribe su nombre ('+d.dataset.n+') para confirmar:');if(c!==d.dataset.n)return;api('api/admin/users/'+d.dataset.d,{confirm:c},'DELETE').then(pinta).catch(x=>alert(x.message))}};`);

/* ---------- la app ---------- */
let TEMPLATE = null;
function appHtml(u) {
  if (!TEMPLATE || process.env.NODE_ENV === 'development') TEMPLATE = fs.readFileSync(path.join(APP_DIR, 'index.template.html'), 'utf8');
  const base = loadBase(u.id), kv = loadKv(u.id);
  const me = { name: u.name, admin: !!u.admin, rev: kv.rev };
  return TEMPLATE
    .replace('<!--PWA-->', PWA_HEAD)
    .replace('__DATA__', () => safeJSON(base))
    .replace('__KV__', () => safeJSON(kv.data))
    .replace('__ME__', () => safeJSON(me));
}

/* ---------- archivos estáticos ---------- */
const STATIC = {
  '/manifest.webmanifest': [path.join(PUB_DIR, 'manifest.webmanifest'), 'application/manifest+json'],
  // ventanita con lo que puedes gastar hoy: no lleva datos, los pide a /api/widget con la sesión del usuario
  '/mini': [path.join(PUB_DIR, 'mini.html'), 'text/html; charset=utf-8'],
  '/sw.js': [path.join(PUB_DIR, 'sw.js'), 'text/javascript; charset=utf-8'],
  '/icon-192.png': [path.join(PUB_DIR, 'icon-192.png'), 'image/png'],
  '/icon-512.png': [path.join(PUB_DIR, 'icon-512.png'), 'image/png'],
  '/vendor/xlsx.full.min.js': [path.join(ROOT, 'node_modules', 'xlsx', 'dist', 'xlsx.full.min.js'), 'text/javascript; charset=utf-8'],
};
function serveStatic(res, p) {
  const [f, type] = STATIC[p];
  fs.readFile(f, (err, buf) => {
    if (err) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': p === '/sw.js' || p === '/mini' ? 'no-cache' : 'public, max-age=86400', ...SEC_HEADERS });
    res.end(buf);
  });
}

/* ---------- rutas ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method;

  if (m === 'GET' && STATIC[p]) return serveStatic(res, p);
  if (m === 'GET' && p === '/healthz') return json(res, 200, { ok: true });

  // Las llamadas que cambian algo exigen JSON y una cabecera propia (protección frente a CSRF, junto con SameSite=Lax).
  if (m !== 'GET' && p.startsWith('/api/')) {
    if (req.headers['x-app'] !== '1' || !String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 400, { error: 'Petición no válida' });
  }

  const ses = getSession(req);
  const noUsers = USERS.users.length === 0;

  if (m === 'GET' && p === '/') {
    if (noUsers) return send(res, 200, setupPage());
    if (!ses) return send(res, 200, loginPage());
    if (ses.user.must) return send(res, 200, changePage(ses.user));
    return send(res, 200, appHtml(ses.user));
  }

  if (m === 'POST' && p === '/api/setup') {
    if (!noUsers) return json(res, 403, { error: 'Ya hay usuarios creados' });
    const b = await readBody(req); const name = String(b.name || '').trim().toLowerCase();
    if (!validName(name)) return json(res, 400, { error: 'Usuario no válido: usa de 2 a 32 letras minúsculas, números, punto, guion o guion bajo' });
    if (!validPass(b.pass)) return json(res, 400, { error: 'La contraseña necesita al menos 8 caracteres' });
    const u = { id: crypto.randomUUID(), name, admin: true, must: false, created: Date.now(), last: Date.now(), ...hashPass(b.pass) };
    USERS.users.push(u); saveUsers();
    setCookie(req, res, newSession(u.id), SESSION_DAYS * 86400);
    return json(res, 200, { ok: true });
  }

  if (m === 'POST' && p === '/api/login') {
    const b = await readBody(req); const name = String(b.name || '').trim().toLowerCase();
    const key = clientIp(req) + '|' + name;
    if (blocked(key) || blocked(clientIp(req))) return json(res, 429, { error: 'Demasiados intentos. Espera 15 minutos.' });
    const u = findByName(name);
    const ok = u ? checkPass(u, b.pass || '') : (hashPass(b.pass || ''), false); // mismo tiempo exista o no el usuario
    if (!ok) { fail(key); fail(clientIp(req) + '#ip'); return json(res, 401, { error: 'Usuario o contraseña incorrectos' }); }
    FAILS.delete(key); u.last = Date.now(); saveUsers();
    setCookie(req, res, newSession(u.id), SESSION_DAYS * 86400);
    return json(res, 200, { ok: true });
  }

  if (!ses) return p.startsWith('/api/') ? json(res, 401, { error: 'Tienes que entrar de nuevo' }) : send(res, 302, '', 'text/plain', { Location: './' });
  const me = ses.user;

  if (m === 'POST' && p === '/api/logout') {
    delete SESS[ses.key]; saveSess(true); setCookie(req, res, '', 0); return json(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/api/password') {
    const b = await readBody(req); const key = clientIp(req) + '|pw|' + me.id;
    if (blocked(key)) return json(res, 429, { error: 'Demasiados intentos. Espera 15 minutos.' });
    if (!checkPass(me, b.old || '')) { fail(key); return json(res, 400, { error: 'La contraseña actual no es correcta' }); }
    if (!validPass(b.new)) return json(res, 400, { error: 'La nueva necesita al menos 8 caracteres' });
    if (b.new === b.old) return json(res, 400, { error: 'La nueva tiene que ser distinta' });
    Object.assign(me, hashPass(b.new), { must: false }); saveUsers(); dropSessions(me.id, ses.key);
    return json(res, 200, { ok: true });
  }
  if (me.must) return json(res, 403, { error: 'Primero cambia tu contraseña temporal' });

  /* datos del propio usuario */
  if (m === 'GET' && p === '/api/rev') return json(res, 200, { rev: loadKv(me.id).rev });
  if (m === 'PUT' && p === '/api/kv') {
    const b = await readBody(req); const kv = loadKv(me.id);
    if (typeof b.rev !== 'number' || !b.set || typeof b.set !== 'object') return json(res, 400, { error: 'Petición no válida' });
    if (b.rev !== kv.rev) return json(res, 409, { error: 'Hay cambios más nuevos', rev: kv.rev });
    for (const [k, v] of Object.entries(b.set)) {
      if (typeof k !== 'string' || k.length > 100) return json(res, 400, { error: 'Clave no válida' });
      if (v === null) delete kv.data[k]; else if (typeof v === 'string') kv.data[k] = v; else return json(res, 400, { error: 'Valor no válido' });
    }
    kv.rev++; writeJSON(path.join(userDir(me.id), 'kv.json'), kv);
    return json(res, 200, { rev: kv.rev });
  }
  /* resumen para los widgets (Android y Windows): lo escribe la app, lo lee el widget con la misma sesión */
  if (m === 'PUT' && p === '/api/widget-data') {
    const b = await readBody(req); const txt = JSON.stringify(b);
    if (!b || typeof b !== 'object' || txt.length > 20000) return json(res, 400, { error: 'Petición no válida' });
    writeJSON(path.join(userDir(me.id), 'widget.json'), b); return json(res, 200, { ok: true });
  }
  if (m === 'GET' && p === '/api/widget') {
    const w = readJSON(path.join(userDir(me.id), 'widget.json'), null);
    return w ? json(res, 200, w) : json(res, 404, { error: 'Aún no hay datos: abre la app una vez' });
  }
  /* fotos de los tickets: cada usuario solo llega a su propia carpeta */
  const fo = p.match(/^\/api\/foto\/(f[0-9a-f]{24})$/);
  if (fo) {
    const dir = path.join(userDir(me.id), 'fotos'), f = path.join(dir, fo[1] + '.jpg');
    if (m === 'GET') {
      let buf; try { buf = await fs.promises.readFile(f); } catch (e) { return json(res, 404, { error: 'No encontrada' }); }
      return send(res, 200, buf, 'image/jpeg', { 'Cache-Control': 'private, max-age=31536000, immutable' });
    }
    if (m === 'PUT') {
      const b = await readBody(req); const x = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof b.data === 'string' ? b.data : '');
      const buf = x && Buffer.from(x[1], 'base64');
      if (!buf || buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return json(res, 400, { error: 'No es una foto válida' });
      if (buf.length > MAX_FOTO) return json(res, 413, { error: 'La foto pesa demasiado' });
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(f)) return json(res, 409, { error: 'Esa foto ya existe' });
      if (fs.readdirSync(dir).length >= MAX_FOTOS) return json(res, 409, { error: 'Has llegado al máximo de fotos' });
      const tmp = f + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
      fs.writeFileSync(tmp, buf); fs.renameSync(tmp, f);
      return json(res, 200, { ok: true });
    }
    if (m === 'DELETE') { fs.rmSync(f, { force: true }); return json(res, 200, { ok: true }); }
  }
  if (m === 'GET' && p === '/api/backup') {
    const kv = loadKv(me.id);
    const body = JSON.stringify({ tipo: 'copia', v: 1, fecha: new Date().toISOString(), usuario: me.name, base: loadBase(me.id), kv: kv.data });
    const f = `control-gastos-${me.name}-${new Date().toISOString().slice(0, 10)}.json`;
    return send(res, 200, body, 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="${f}"` });
  }
  if (m === 'POST' && p === '/api/backup') {
    const b = await readBody(req);
    const base = b.tipo === 'copia' || b.tipo === 'base' ? b.base : b;
    if (!validBase(base)) return json(res, 400, { error: 'El archivo no tiene el formato de Control Gastos' });
    writeJSON(path.join(userDir(me.id), 'base.json'), base);
    if (b.tipo === 'copia') {
      const kv = loadKv(me.id); const data = {};
      for (const [k, v] of Object.entries(b.kv || {})) if (typeof v === 'string' && k.length <= 100) data[k] = v;
      writeJSON(path.join(userDir(me.id), 'kv.json'), { rev: kv.rev + 1, data });
    } else {
      const kv = loadKv(me.id); kv.rev++; writeJSON(path.join(userDir(me.id), 'kv.json'), kv);
    }
    return json(res, 200, { ok: true });
  }

  /* administración: solo cuentas, nunca datos */
  if (p === '/admin' || p.startsWith('/api/admin/')) {
    if (!me.admin) return p === '/admin' ? send(res, 403, page('Sin permiso', '<h1>Sin permiso</h1><p class="s">Tu usuario no administra cuentas.</p><a class="b" href="./">Volver</a>')) : json(res, 403, { error: 'Sin permiso' });
    if (m === 'GET' && p === '/admin') return send(res, 200, adminPage(me));
    if (m === 'GET' && p === '/api/admin/users') return json(res, 200, USERS.users.map((u) => ({ id: u.id, name: u.name, admin: !!u.admin, must: !!u.must, created: u.created, last: u.last || 0 })));
    if (m === 'POST' && p === '/api/admin/users') {
      const b = await readBody(req); const name = String(b.name || '').trim().toLowerCase();
      if (!validName(name)) return json(res, 400, { error: 'Usuario no válido: usa de 2 a 32 letras minúsculas, números, punto, guion o guion bajo' });
      if (findByName(name)) return json(res, 400, { error: 'Ese usuario ya existe' });
      if (!validPass(b.pass)) return json(res, 400, { error: 'La contraseña necesita al menos 8 caracteres' });
      USERS.users.push({ id: crypto.randomUUID(), name, admin: !!b.admin, must: true, created: Date.now(), last: 0, ...hashPass(b.pass) }); saveUsers();
      return json(res, 200, { ok: true });
    }
    const mm = p.match(/^\/api\/admin\/users\/([0-9a-f-]{36})(?:\/(reset|admin))?$/);
    if (mm) {
      const u = findUser(mm[1]); if (!u) return json(res, 404, { error: 'No existe' });
      const b = await readBody(req);
      if (m === 'POST' && mm[2] === 'reset') {
        if (!validPass(b.pass)) return json(res, 400, { error: 'La contraseña necesita al menos 8 caracteres' });
        Object.assign(u, hashPass(b.pass), { must: u.id !== me.id }); saveUsers(); dropSessions(u.id, u.id === me.id ? ses.key : null);
        return json(res, 200, { ok: true });
      }
      if (m === 'POST' && mm[2] === 'admin') {
        if (u.id === me.id) return json(res, 400, { error: 'No puedes quitarte el permiso a ti mismo' });
        u.admin = !!b.admin; saveUsers(); return json(res, 200, { ok: true });
      }
      if (m === 'DELETE' && !mm[2]) {
        if (u.id === me.id) return json(res, 400, { error: 'No puedes borrarte a ti mismo' });
        if (b.confirm !== u.name) return json(res, 400, { error: 'Confirmación incorrecta' });
        USERS.users = USERS.users.filter((x) => x.id !== u.id); saveUsers(); dropSessions(u.id);
        fs.rmSync(userDir(u.id), { recursive: true, force: true });
        return json(res, 200, { ok: true });
      }
    }
  }
  return p.startsWith('/api/') ? json(res, 404, { error: 'No encontrado' }) : send(res, 404, page('No encontrado', '<h1>No encontrado</h1><a class="b" href="./">Volver</a>'));
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!e.code || typeof e.code !== 'number') console.error(e);
    if (!res.headersSent) json(res, typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'Error del servidor' });
  });
});
server.listen(PORT, () => console.log(`Control Gastos escuchando en el puerto ${PORT} · datos en ${DATA_DIR}`));
const stop = () => { clearTimeout(sessTimer); try { writeJSON(SESS_F, SESS); } catch (e) {} server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
