// ============================================================================
// Cupom desenhado em Roboto Mono (só Sanduba, pedido do dono em 29/12): a impressora não tem essa letra e as dela
// saíam finas e espremidas. Mesmos comandos do Receipt; o texto vira imagem e o QR Code segue o da impressora.
// ============================================================================
import { inflateSync } from 'node:zlib';
import { Receipt, wrap } from './escpos.js';
import { BYTES, DATA, META } from './robotoMono.js';

let font = null;
function loadFont() {
  if (font) return font;
  const data = inflateSync(Buffer.from(DATA, 'base64'));
  if (data.length !== BYTES) throw new Error('fonte do cupom incompleta');
  font = Object.fromEntries(Object.entries(META).map(([key, m]) => {
    const rowBytes = Math.ceil(m.w / 8);
    return [key, { ...m, rowBytes, glyphs: new Map([...m.chars].map((ch, i) => [ch, data.subarray(m.at + i * rowBytes * m.h, m.at + (i + 1) * rowBytes * m.h)])) }];
  }));
  return font;
}

const NBSP = '\u00a0';
const FULL = new Set(META[1].chars);
/** Só letras que existem na fonte: acento avulso é juntado, emoji vira "?". */
export function drawable(text) {
  let out = '';
  for (const ch of String(text ?? '').normalize('NFC').replace(/[\u200b-\u200f\u2060\ufe00-\ufe0f]/g, '')) {
    if (FULL.has(ch)) out += ch;
    else if (/\s/.test(ch)) out += ' ';
    else { const plain = ch.normalize('NFD')[0]; out += FULL.has(plain) ? plain : '?'; }
  }
  return out;
}

/** Faixa que não cabe na largura (papel de 58 mm) desce para o tamanho seguinte. */
const SMALLER = [6, 2, 4, 5, 1];
const INDENT = 9; // pontos por espaço no começo da linha
const PAD = 8; // folga lateral do texto em fundo preto
/**
 * Maior bloco de imagem, em bytes: o mesmo da logo (23 x 128), que sempre saiu na impressora do Sanduba. Em 29/12 os
 * primeiros cupons foram em blocos de até 9 KB e o papel não saiu, com o Windows dizendo que imprimiu.
 */
export const MAX_BLOCK = 23 * 128;

export class DrawnReceipt extends Receipt {
  constructor(columns = 48) {
    super(columns);
    this.width = columns * 12;
    this.rowBytes = Math.ceil(this.width / 8);
    this.rows = [];
    /** Partes na ordem do papel, para conferir em imagem: { rows } ou { qr }. */
    this.parts = [];
    loadFont();
  }

  // O estilo só vale para o desenho: nada vai para a impressora
  align(where) { this.currentAlign = where; return this; }
  bold(on = true) { this.isBold = on; return this; }
  size(n = 1) { this.currentSize = n; return this; }
  invert(on = true) { this.isInverted = on; return this; }

  face(size = this.currentSize, bold = this.isBold) {
    if (size === 3) return font[5];
    if (size === 1) return bold ? font['1b'] : font[1];
    return font[size] || font[1];
  }

  fits(n = this.currentSize) { return Math.floor(this.width / this.face(n).adv); }

  /** Linhas novas de pontos no fim do papel; devolve onde começam. */
  extend(height) {
    const y = this.rows.length;
    for (let i = 0; i < height; i++) this.rows.push(Buffer.alloc(this.rowBytes));
    return y;
  }

  fill(x, y, w, h) {
    for (let yy = y; yy < y + h; yy++) for (let xx = Math.max(0, x); xx < Math.min(this.width, x + w); xx++) this.rows[yy][xx >> 3] |= 0x80 >> (xx & 7);
  }

  write(text, x, y, face, white = false) {
    [...text].forEach((ch, i) => {
      const glyph = face.glyphs.get(ch === NBSP ? ' ' : ch);
      if (!glyph || ch === ' ' || ch === NBSP) return;
      const left = Math.round(x + i * face.adv) - 1;
      for (let gy = 0; gy < face.h; gy++) for (let gx = 0; gx < face.w; gx++) {
        if (!(glyph[gy * face.rowBytes + (gx >> 3)] & (0x80 >> (gx & 7)))) continue;
        const px = left + gx;
        if (px < 0 || px >= this.width) continue;
        if (white) this.rows[y + gy][px >> 3] &= ~(0x80 >> (px & 7)); else this.rows[y + gy][px >> 3] |= 0x80 >> (px & 7);
      }
    });
  }

  log(text, extra = {}) {
    const plain = text.replaceAll(NBSP, ' ');
    this.textLines.push(this.formatForText(plain, this.fits()));
    this.styled.push({ text: plain, size: this.currentSize, bold: Boolean(this.isBold), invert: Boolean(this.isInverted), align: this.currentAlign, ...extra });
  }

  line(text = '') {
    const face = this.face();
    const raw = drawable(text);
    const inverted = Boolean(this.isInverted);
    const spaces = this.currentAlign === 'left' && !inverted ? raw.length - raw.trimStart().length : 0;
    const lead = raw.trim() ? spaces * INDENT : 0;
    const pad = inverted ? PAD : 0;
    // "1/3 Churrasco": a fração não se separa do sabor
    const body = raw.trim().replace(/(\d\/\d) /g, `$1${NBSP}`);
    for (const chunk of wrap(body, Math.max(1, Math.floor((this.width - lead - pad * 2) / face.adv)))) {
      const w = Math.round(chunk.length * face.adv);
      const y = this.extend(face.h);
      const x = this.currentAlign === 'center' ? Math.round((this.width - w) / 2) : this.currentAlign === 'right' ? this.width - w - pad : lead + pad;
      if (inverted && chunk) this.fill(x - pad, y, w + pad * 2, face.h);
      this.write(chunk, x, y, face, inverted);
      this.log(' '.repeat(lead / INDENT) + chunk);
    }
    return this;
  }

  pair(left, right) {
    const a = drawable(left); const b = drawable(right);
    if (a.length + b.length + 1 > this.fits()) {
      if (!a.trim()) { const saved = this.currentAlign; return this.align('right').line(b).align(saved); }
      return this.line(a).pair('', b);
    }
    const face = this.face();
    const y = this.extend(face.h);
    this.write(a, 0, y, face);
    this.write(b, this.width - Math.ceil(b.length * face.adv) - 2, y, face);
    this.log(a + ' '.repeat(this.fits() - a.length - b.length) + b);
    return this;
  }

  labeled(label, value) { return this.line(`${label}${value ?? ''}`); }

  banner(text, { size = 1 } = {}) {
    let t = drawable(text).trim();
    const saved = { size: this.currentSize, align: this.currentAlign, bold: this.isBold };
    const from = SMALLER.indexOf(size);
    const chosen = from < 0 ? size : SMALLER.slice(from).find((n) => t.length <= this.size(n).bold(true).fits() - 1) ?? 1;
    this.size(chosen).bold(true);
    t = t.slice(0, this.fits());
    const face = this.face();
    const y = this.extend(face.h + 16);
    this.fill(0, y, this.width, face.h + 10);
    this.write(t, Math.round((this.width - t.length * face.adv) / 2), y + 5, face, true);
    this.align('center').log(t, { invert: true });
    return this.size(saved.size).align(saved.align).bold(saved.bold);
  }

  boxed(text, { size = 3 } = {}) {
    const saved = { size: this.currentSize, align: this.currentAlign, bold: this.isBold };
    this.size(size).bold(true).align('center');
    const face = this.face();
    const top = this.extend(12);
    for (const chunk of wrap(drawable(text).trim(), Math.floor((this.width - 36) / face.adv))) {
      const y = this.extend(face.h);
      this.write(chunk, Math.round((this.width - chunk.length * face.adv) / 2), y, face);
      this.log(chunk);
    }
    const h = this.extend(12) + 9 - top;
    this.fill(3, top + 3, this.width - 6, 3); this.fill(3, top + h - 3, this.width - 6, 3);
    this.fill(3, top + 3, 3, h - 3); this.fill(this.width - 6, top + 3, 3, h - 3);
    return this.size(saved.size).align(saved.align).bold(saved.bold);
  }

  divider(char = '-') {
    const y = this.extend(18);
    if (char === '=') this.fill(0, y + 7, this.width, 4);
    else for (let x = 0; x < this.width; x += 12) this.fill(x, y + 8, 7, 2);
    this.textLines.push(char.repeat(this.columns));
    return this;
  }

  feed(n = 1) {
    this.extend(16 * n);
    for (let i = 0; i < n; i++) this.textLines.push('');
    return this;
  }

  image(raster) {
    if (!raster || raster.length < 4) return this;
    const bytes = raster.readUInt16LE(0); const height = raster.readUInt16LE(2);
    if (!bytes || !height || bytes > this.rowBytes || raster.length < 4 + bytes * height) return this;
    const y = this.extend(height + 6);
    const at = this.currentAlign === 'center' ? Math.floor((this.rowBytes - bytes) / 2) : 0;
    for (let i = 0; i < height; i++) raster.copy(this.rows[y + i], at, 4 + i * bytes, 4 + (i + 1) * bytes);
    this.textLines.push(this.formatForText('[ LOGO ]', this.columns));
    this.styled.push({ image: raster, align: this.currentAlign });
    return this;
  }

  /**
   * Manda o que já foi desenhado em blocos pequenos (MAX_BLOCK), só até onde há tinta, e cortados de preferência
   * onde não há letra, porque a impressora pode parar entre eles.
   */
  flush() {
    if (!this.rows.length) return this;
    const { rows } = this;
    const inked = rows.map((row) => { let n = row.length; while (n > 0 && row[n - 1] === 0) n--; return n; });
    this.bytes.push(0x1b, 0x61, 0);
    for (let y = 0; y < rows.length;) {
      let end = y; let width = 1;
      while (end < rows.length && end - y < 128) {
        const next = Math.max(width, inked[end]);
        if (next * (end - y + 1) > MAX_BLOCK) break;
        width = next; end++;
      }
      if (end < rows.length) for (let cut = end; cut > y + 8; cut--) if (inked[cut - 1] === 0) { end = cut; break; }
      width = Math.max(1, ...inked.slice(y, end));
      this.bytes.push(0x1d, 0x76, 0x30, 0, width & 0xff, width >> 8, (end - y) & 0xff, (end - y) >> 8);
      for (; y < end; y++) for (let i = 0; i < width; i++) this.bytes.push(rows[y][i]);
    }
    this.parts.push({ rows });
    this.rows = [];
    return this;
  }

  qr(text, options) {
    this.flush();
    this.bytes.push(0x1b, 0x61, 1);
    super.qr(text, options);
    this.bytes.push(0x1b, 0x61, 0);
    this.parts.push({ qr: String(text) });
    return this;
  }

  beep() { this.flush(); return super.beep(); }
  cut() { this.flush(); return super.cut(); }
  toBuffer() { this.flush(); return super.toBuffer(); }
}
