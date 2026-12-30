// ============================================================================
// Gerador ESC/POS para impressoras térmicas Epson (TM-T20, TM-T88, etc.)
// Usa a página de código CP850 (ESC t 2) para acentuação em português.
// ============================================================================

const ESC = 0x1b;
const GS = 0x1d;

// Caracteres portugueses -> CP850
const CP850 = {
  'á': 0xa0, 'à': 0x85, 'â': 0x83, 'ã': 0xc6, 'ä': 0x84,
  'é': 0x82, 'è': 0x8a, 'ê': 0x88, 'ë': 0x89,
  'í': 0xa1, 'ì': 0x8d, 'î': 0x8c, 'ï': 0x8b,
  'ó': 0xa2, 'ò': 0x95, 'ô': 0x93, 'õ': 0xe4, 'ö': 0x94,
  'ú': 0xa3, 'ù': 0x97, 'û': 0x96, 'ü': 0x81,
  'ç': 0x87, 'ñ': 0xa4,
  'Á': 0xb5, 'À': 0xb7, 'Â': 0xb6, 'Ã': 0xc7, 'Ä': 0x8e,
  'É': 0x90, 'È': 0xd4, 'Ê': 0xd2,
  'Í': 0xd6, 'Ó': 0xe0, 'Ô': 0xe2, 'Õ': 0xe5, 'Ö': 0x99,
  'Ú': 0xe9, 'Ü': 0x9a, 'Ç': 0x80, 'Ñ': 0xa5,
  'º': 0xa7, 'ª': 0xa6, '°': 0xf8, '½': 0xab,
  // Linhas de moldura (CP850)
  '┌': 0xda, '┐': 0xbf, '└': 0xc0, '┘': 0xd9, '─': 0xc4, '│': 0xb3,
};

/** Codifica texto em CP850; caracteres desconhecidos viram ASCII sem acento ou "?". */
export function encodeCp850(text) {
  const bytes = [];
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code < 0x7f) bytes.push(code);
    else if (ch === '\n') bytes.push(0x0a);
    else if (CP850[ch] !== undefined) bytes.push(CP850[ch]);
    else {
      const ascii = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      const c = ascii.charCodeAt(0);
      bytes.push(ascii && c >= 0x20 && c < 0x7f ? c : 0x3f);
    }
  }
  return bytes;
}

/**
 * Tamanhos de letra: pontos de largura e altura, e o byte do GS !. 4 e 5 são só do Sanduba (pedido do dono, 30/12:
 * nada espremido): 4 = letra A dobrada, 5 = letra B (9 x 17) dobrada. Não voltar a esticar só a altura neles.
 */
export const SIZES = {
  1: { w: 12, h: 24, gs: 0x00 },
  2: { w: 24, h: 48, gs: 0x11 },
  3: { w: 12, h: 48, gs: 0x01 },
  4: { w: 24, h: 48, gs: 0x11, tidy: true },
  5: { w: 18, h: 34, gs: 0x11, fontB: true, tidy: true },
  // Letra tripla: era do DELIVERY do Sanduba; sem uso desde o tamanho normal (30/12)
  6: { w: 36, h: 72, gs: 0x22 },
};

/**
 * Builder fluente. Guarda também uma versão texto (para modo simulação/log).
 */
export class Receipt {
  constructor(columns = 48) {
    this.columns = columns;
    this.bytes = [ESC, 0x40, ESC, 0x74, 0x02]; // init + CP850
    this.textLines = [];
    this.styled = [];
    this.currentAlign = 'left';
    this.currentSize = 1;
  }

  align(where) {
    this.currentAlign = where;
    this.bytes.push(ESC, 0x61, where === 'center' ? 1 : where === 'right' ? 2 : 0);
    return this;
  }

  bold(on = true) {
    this.isBold = on;
    this.bytes.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  /** size: 1 normal, 2 dupla altura+largura, 3 só altura dupla; 4 grande e 5 média do Sanduba */
  size(n = 1) {
    const wasB = Boolean(SIZES[this.currentSize]?.fontB);
    const { gs = 0x00, fontB = false } = SIZES[n] || {};
    this.currentSize = n;
    if (fontB !== wasB) this.bytes.push(ESC, 0x4d, fontB ? 1 : 0);
    this.bytes.push(GS, 0x21, gs);
    return this;
  }

  /** Quantas letras cabem na linha no tamanho dado. */
  fits(n = this.currentSize) {
    return Math.floor((this.columns * 12) / (SIZES[n]?.w || 12));
  }

  /** Inverte cores (texto branco em fundo preto) — destaque para cancelamentos. */
  invert(on = true) {
    this.isInverted = on;
    this.bytes.push(GS, 0x42, on ? 1 : 0);
    return this;
  }

  line(text = '') {
    const width = this.fits();
    const split = SIZES[this.currentSize]?.tidy ? wrapTidy : wrap;
    for (const chunk of split(String(text), width)) {
      this.bytes.push(...encodeCp850(chunk), 0x0a);
      this.textLines.push(this.formatForText(chunk, width));
      // Para a prévia em imagem (tools): como a linha sai no papel
      this.styled.push({ text: chunk, size: this.currentSize, bold: Boolean(this.isBold), invert: Boolean(this.isInverted), align: this.currentAlign });
    }
    return this;
  }

  formatForText(chunk, width) {
    if (this.currentAlign === 'center') {
      const pad = Math.max(0, Math.floor((width - chunk.length) / 2));
      return ' '.repeat(pad) + chunk;
    }
    if (this.currentAlign === 'right') return chunk.padStart(width);
    return chunk;
  }

  /**
   * Rótulo pequeno + valor maior na MESMA linha (ex.: "CLIENTE: Andreia" com o nome em altura dupla).
   * Se não couber, o valor vai para a linha de baixo.
   */
  labeled(label, value, { size = 3, bold = true } = {}) {
    const text = String(value ?? '');
    const scale = size === 2 ? 2 : 1;
    if (label.length + text.length * scale > this.columns) {
      this.line(label);
      this.size(size).bold(bold).line(text).bold(false).size(1);
      return this;
    }
    const prevBold = Boolean(this.isBold);
    this.bytes.push(GS, 0x21, 0x00, ESC, 0x45, 0);
    this.bytes.push(...encodeCp850(label));
    this.bytes.push(GS, 0x21, size === 2 ? 0x11 : size === 3 ? 0x01 : 0x00, ESC, 0x45, bold ? 1 : 0);
    this.bytes.push(...encodeCp850(text), 0x0a);
    this.bytes.push(GS, 0x21, 0x00, ESC, 0x45, prevBold ? 1 : 0);
    this.currentSize = 1;
    this.textLines.push(label + text);
    this.styled.push({ segments: [{ text: label, size: 1, bold: false }, { text, size, bold }], align: 'left' });
    return this;
  }

  /** Texto dentro de uma moldura de linhas, centralizado. */
  boxed(text, { size = 3 } = {}) {
    const edge = this.columns - 2;
    const inner = this.fits(size) - 2;
    const content = wrap(String(text), inner - 2);
    const saved = this.currentAlign;
    this.align('left').size(1).line(`┌${'─'.repeat(edge)}┐`);
    for (const chunk of content) {
      const left = Math.floor((inner - chunk.length) / 2);
      this.size(size).bold().line(`│${' '.repeat(left)}${chunk}${' '.repeat(inner - left - chunk.length)}│`).bold(false).size(1);
    }
    this.line(`└${'─'.repeat(edge)}┘`);
    return this.align(saved);
  }

  /** Faixa preta de largura inteira com o texto centralizado. */
  banner(text, { size = 1 } = {}) {
    const width = this.fits(size);
    const t = String(text).slice(0, width);
    const left = Math.floor((width - t.length) / 2);
    const saved = this.currentAlign;
    this.align('left').size(size).invert().bold().line(' '.repeat(left) + t + ' '.repeat(width - left - t.length)).bold(false).invert(false).size(1);
    return this.align(saved);
  }

  /** Duas colunas: texto à esquerda, valor à direita. */
  pair(left, right) {
    const width = this.currentSize === 2 ? this.columns : this.fits();
    const space = Math.max(1, width - left.length - right.length);
    return this.line(left + ' '.repeat(space) + right);
  }

  divider(char = '-') {
    const saved = this.currentSize;
    if (saved !== 1) this.size(1);
    this.line(char.repeat(this.columns));
    if (saved !== 1) this.size(saved);
    return this;
  }

  feed(n = 1) {
    for (let i = 0; i < n; i++) {
      this.bytes.push(0x0a);
      this.textLines.push('');
      this.styled.push({ text: '', size: 1 });
    }
    return this;
  }

  /**
   * Imagem em preto e branco (GS v 0), no formato gerado por tools/make-logo.mjs:
   * 2 bytes = bytes por linha, 2 bytes = altura, depois os pontos (1 = preto).
   * Vai em faixas de até 128 linhas para não estourar a memória de impressoras simples.
   */
  image(raster) {
    if (!raster || raster.length < 4) return this;
    const bytesPerRow = raster.readUInt16LE(0);
    const height = raster.readUInt16LE(2);
    if (!bytesPerRow || !height || raster.length < 4 + bytesPerRow * height) return this;
    for (let y = 0; y < height; y += 128) {
      const rows = Math.min(128, height - y);
      const start = 4 + y * bytesPerRow;
      this.bytes.push(GS, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, rows & 0xff, rows >> 8);
      for (const b of raster.subarray(start, start + rows * bytesPerRow)) this.bytes.push(b);
    }
    this.textLines.push(this.formatForText('[ LOGO ]', this.columns));
    this.styled.push({ image: raster, align: this.currentAlign });
    return this;
  }

  /** QR Code desenhado pela própria impressora (GS ( k, modelo 2). Impressora sem esse recurso só ignora o comando. */
  qr(text, { module = 5 } = {}) {
    const data = Buffer.from(String(text), 'utf8');
    const len = data.length + 3;
    const fn = (...bytes) => this.bytes.push(GS, 0x28, 0x6b, ...bytes);
    fn(0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    fn(0x03, 0x00, 0x31, 0x43, module);
    fn(0x03, 0x00, 0x31, 0x45, 0x31);
    fn(len & 0xff, len >> 8, 0x31, 0x50, 0x30, ...data);
    fn(0x03, 0x00, 0x31, 0x51, 0x30);
    this.bytes.push(0x0a);
    this.textLines.push(this.formatForText('[ QR CODE ]', this.columns));
    this.styled.push({ qr: String(text), align: this.currentAlign });
    return this;
  }

  /** Bip da impressora (modelos Epson com buzzer: ESC ( A) */
  beep() {
    this.bytes.push(ESC, 0x28, 0x41, 0x04, 0x00, 0x30, 0x30, 0x03, 0x02);
    return this;
  }

  /** Avança papel e faz corte parcial. */
  cut() {
    this.bytes.push(GS, 0x56, 0x42, 0x03);
    this.textLines.push('✂'.padEnd(this.columns, '-'));
    return this;
  }

  toBuffer() {
    return Buffer.from(this.bytes);
  }

  toText() {
    return this.textLines.join('\n');
  }
}

const NBSP = String.fromCharCode(0xa0);
/** Como o wrap, mas sem separar "R$ 9,00", "350 ml" e "1/3 Sabor", e mantendo o recuo nas linhas seguintes. */
export function wrapTidy(text, width) {
  if (text.length <= width) return [text];
  const lead = ' '.repeat(Math.min(text.length - text.trimStart().length, Math.floor(width / 3)));
  const body = text.trim()
    .replace(/(R\$) (?=\d)/g, `$1${NBSP}`)
    .replace(/(\d\/\d) /g, `$1${NBSP}`)
    .replace(/(\d) (?=(?:ml|l|g|kg|cm|un)(?![\p{L}\d]))/giu, `$1${NBSP}`);
  return wrap(body, width - lead.length).map((line) => lead + line.replaceAll(NBSP, ' '));
}

/** Quebra texto em linhas respeitando palavras. */
export function wrap(text, width) {
  if (text.length <= width) return [text];
  const words = text.split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    if (word.length > width) {
      if (current) { lines.push(current); current = ''; }
      for (let i = 0; i < word.length; i += width) lines.push(word.slice(i, i + width));
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > width) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}
