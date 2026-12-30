// Gera src/robotoMono.js: as letras do cupom do Sanduba já em pontos (1 = preto), nos tamanhos usados.
// Rodar em qualquer pasta; precisa do Chrome instalado:
//   node printer-bridge/tools/make-font.mjs <RobotoMono[wght].ttf do Google Fonts>
// Vira .js, e não um arquivo solto, porque o atualizador do PC da loja só baixa os .js de src/.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ttf = process.argv[2];
if (!ttf) { console.error('Uso: make-font.mjs <RobotoMono.ttf>'); process.exit(1); }
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(fs.existsSync);
if (!chrome) { console.error('Chrome não encontrado.'); process.exit(1); }

const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
const ALL = `${ascii}áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑºª°½¼¾–—“”‘’•…×`;
const CAPS = ' ?0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZÁÂÃÉÊÍÓÔÕÚÇ-';
/** Tamanho do cupom → altura da letra em pontos (203 por polegada) e peso. Aprovado pelo dono em 29/12. */
const SPEC = {
  1: { px: 21, weight: 500, chars: ALL }, '1b': { px: 21, weight: 700, chars: ALL },
  5: { px: 27, weight: 700, chars: ALL }, 4: { px: 35, weight: 700, chars: ALL },
  2: { px: 48, weight: 700, chars: ALL }, 6: { px: 84, weight: 700, chars: CAPS },
};

const html = `<!doctype html><meta charset=utf-8><style>@font-face{font-family:F;src:url(data:font/ttf;base64,${fs.readFileSync(ttf).toString('base64')});font-weight:100 700}</style><body><script type=module>
const SPEC = ${JSON.stringify(SPEC)}; const out = {};
await Promise.all([500, 700].map((w) => document.fonts.load(w + ' 30px F', 'Aã0')));
if (![...document.fonts].some((f) => f.status === 'loaded')) throw new Error('fonte não carregou');
for (const [key, { px, weight, chars }] of Object.entries(SPEC)) {
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }); const font = weight + ' ' + px + 'px F';
  g.font = font; const adv = g.measureText('0').width; const w = Math.ceil(adv) + 2, h = Math.round(px * 1.26); c.width = w; c.height = h; const bpr = Math.ceil(w / 8); const bytes = [];
  for (const ch of chars) {
    g.clearRect(0, 0, w, h); g.font = font; g.fillText(ch, 1, Math.round(px * 0.98)); const d = g.getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y++) for (let b = 0; b < bpr; b++) { let v = 0; for (let i = 0; i < 8; i++) { const x = b * 8 + i; if (x < w && d[(y * w + x) * 4 + 3] > 120) v |= 0x80 >> i; } bytes.push(v); }
  }
  out[key] = { adv: Math.round(adv * 1000) / 1000, w, h, chars, bytes: btoa(bytes.map((b) => String.fromCharCode(b)).join('')) };
}
document.body.textContent = '<<' + btoa(unescape(encodeURIComponent(JSON.stringify(out)))) + '>>';
</script>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ponto-fonte-'));
let dom;
try {
  const page = path.join(dir, 'fonte.html'); fs.writeFileSync(page, html);
  dom = execFileSync(chrome, ['--headless=new', '--disable-gpu', '--force-device-scale-factor=1', `--user-data-dir=${path.join(dir, 'perfil')}`, '--virtual-time-budget=8000', '--dump-dom', pathToFileURL(page).href], { encoding: 'utf8', maxBuffer: 5e7, timeout: 45000, stdio: ['ignore', 'pipe', 'ignore'] });
} finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
const found = /&lt;&lt;([A-Za-z0-9+/=]+)&gt;&gt;/.exec(dom);
if (!found) { console.error('O Chrome não desenhou as letras.'); process.exit(1); }
const sizes = JSON.parse(Buffer.from(found[1], 'base64').toString('utf8'));

let at = 0; const meta = {}; const parts = [];
for (const [key, { bytes, ...rest }] of Object.entries(sizes)) { const raw = Buffer.from(bytes, 'base64'); meta[key] = { ...rest, at }; at += raw.length; parts.push(raw); }
const data = deflateSync(Buffer.concat(parts), { level: 9 }).toString('base64');
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/robotoMono.js');
fs.writeFileSync(out, `// GERADO por tools/make-font.mjs — não editar à mão.
// Roboto Mono, Copyright 2015 The Roboto Mono Project Authors (https://github.com/googlefonts/robotomono)
// SIL Open Font License 1.1: https://openfontlicense.org
/** Por tamanho: avanço, largura e altura da letra em pontos, letras na ordem e onde começam nos dados. */
export const META = ${JSON.stringify(meta)};
export const BYTES = ${at};
export const DATA = '${data}';
`);
console.log(`${out}: ${Math.round(fs.statSync(out).size / 1024)} KB (${at} bytes de pontos)`);
