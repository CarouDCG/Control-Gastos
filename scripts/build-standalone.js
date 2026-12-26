// Genera la versión sin servidor (dist/index.html) para Android y Windows.
// Uso: node scripts/build-standalone.js [carpeta-destino]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(ROOT, 'dist'));
const tpl = fs.readFileSync(path.join(ROOT, 'app', 'index.template.html'), 'utf8');
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'app', 'base-vacia.json'), 'utf8'));
const safe = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const html = tpl
  .replace('<!--PWA-->', '<meta name="theme-color" content="#1a1024">')
  .replace('__DATA__', () => safe(base))
  .replace('__KV__', 'null')
  .replace('__ME__', 'null');
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(path.join(ROOT, 'public', 'mini.html'), path.join(out, 'mini.html'));
const xlsx = path.join(ROOT, 'node_modules', 'xlsx', 'dist', 'xlsx.full.min.js');
if (fs.existsSync(xlsx)) fs.copyFileSync(xlsx, path.join(out, 'vendor', 'xlsx.full.min.js'));
else console.warn('Aviso: sin node_modules/xlsx; los extractos .xlsx necesitarán internet.');
console.log('Versión sin servidor en', out);
