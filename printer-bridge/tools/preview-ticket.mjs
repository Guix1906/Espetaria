// Prévia em imagem de um cupom (como sai na térmica de 80 mm), sem imprimir.
// Rodar na RAIZ do projeto (usa o sharp do site):
//   node printer-bridge/tools/preview-ticket.mjs <saida.png> [dinheiro] [cozinha|mesa [total] [mais]|local|retirada|cancelado|conta [parcial]]
// Usa um pedido de delivery de exemplo e as configurações de cupom do Sanduba (LOGO_FILE).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { buildTicket } from '../src/tickets.js';
import { SIZES } from '../src/escpos.js';

const sharp = createRequire(path.resolve('package.json'))('sharp');
const QR = createRequire(path.resolve('package.json'))('qrcode');
const out = process.argv[2] || 'cupom-previa.png';
const here = path.dirname(fileURLToPath(import.meta.url));
process.chdir(path.resolve(here, '..'));

const cfg = { ...loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', RESTAURANT_NAME: 'Sanduba do Del', PAPER_COLUMNS: '48' }), templates: null, deliveryEta: '40–55 min', pickupEta: '30–40 min', city: 'LAGO DA PEDRA - MA' };
const flags = process.argv.slice(3);
const now = new Date().toISOString();
const job = {
  kind: 'DELIVERY_SUMMARY', sector: 'KITCHEN', origin: 'DELIVERY', order_number: 64624, customer_name: 'Cliente Exemplo', created_at: now,
  items: [
    { name: 'Texas (+ Bacon, 2x Ovo)', quantity: 1, unit_price: 44, doneness: 'AO_PONTO', notes: 'sem cebola' },
    { name: 'Pizza Grande: Lampião + Churrasco', quantity: 1, unit_price: 80 },
    { name: 'Refrigerante Lata 350 ml', quantity: 2, unit_price: 6, notes: 'Jesus' },
  ],
  payload: { order_type: 'DELIVERY' },
  delivery: { customer_name: 'Cliente Exemplo', phone: '99900000000', address_street: 'Rua Exemplo', address_number: '140',
    address_complement: 'Casa azul', address_neighborhood: 'Centro', address_reference: 'Perto da padaria', notes: 'Campainha quebrada, ligar ao chegar',
    subtotal: 136, delivery_fee: 5, total: 141, created_at: now,
    ...(flags.includes('dinheiro') ? { payment_method: 'DINHEIRO', cash_change_for: 150, paid_at: null } : { payment_method: 'PIX', paid_at: now }) },
};
if (flags.includes('cozinha')) job.kind = 'ORDER';
if (flags.includes('retirada')) job.payload.order_type = 'PICKUP';
if (flags.includes('mesa')) Object.assign(job, { kind: 'ORDER', origin: 'SALAO', table_number: 7, payload: { waiter: flags.includes('total') ? 'Lucas\nVALOR TOTAL R$ 136,00' : 'Lucas' }, delivery: undefined });
if (flags.includes('local')) Object.assign(job, { kind: 'ORDER', origin: 'SALAO', table_number: 901, ...(flags.includes('total') ? { customer_name: 'Cliente Exemplo\nVALOR TOTAL R$ 136,00' } : {}), payload: { waiter: 'Administrador', order_notes: 'PEDIDO DO CLIENTE (QR DA MESA)' }, delivery: undefined });
if (flags.includes('conta')) Object.assign(job, { kind: 'BILL', origin: 'SALAO', table_number: 7, customer_name: 'Mesa 7', delivery: undefined,
  items: [...job.items.map(({ notes, doneness, ...i }) => i), { name: 'Suco no Copo', quantity: 1, unit_price: 8 }],
  payload: { subtotal: 144, service_fee: 0, discount: 0, total: 144, paid: flags.includes('parcial') ? 44 : 0, people_count: 4, requested_by: 'Lucas', opened_at: new Date(Date.now() - 80 * 60000).toISOString() } });
if (flags.includes('cancelado')) Object.assign(job, { kind: 'CANCEL', origin: 'SALAO', table_number: 7, customer_name: null, delivery: undefined, payload: { reason: 'Comanda anulada: Cliente desistiu' } });
// Mesa que pediu de novo
if (flags.includes('mais')) job.items = [{ name: 'Refrigerante Lata 350 ml', quantity: 2, notes: 'Jesus' }, { name: 'Texas (+ Bacon, 2x Ovo)', quantity: 1, doneness: 'AO_PONTO', notes: 'JÁ PEDIDO ANTES - sem cebola' }, { name: 'Pizza Grande: Lampião + Churrasco', quantity: 1, notes: 'JÁ PEDIDO ANTES' }];
const receipt = buildTicket(job, cfg);

// 80 mm = 576 pontos; fonte A = 12 x 24 pontos (48 colunas)
const W = 576, CW = 12, CHH = 24, MARGIN = 16;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svgParts = []; const images = []; let y = MARGIN;
// Cupom desenhado (Roboto Mono): os próprios pontos que vão para a impressora
for (const part of receipt.parts || []) {
  if (part.qr) { images.push({ input: await QR.toBuffer(part.qr, { width: 215, margin: 0 }), top: Math.round(y), left: Math.round((W - 215) / 2) }); y += 223; continue; }
  const px = Buffer.alloc(W * part.rows.length, 255);
  part.rows.forEach((row, yy) => { for (let x = 0; x < W; x++) if (row[x >> 3] & (0x80 >> (x & 7))) px[yy * W + x] = 0; });
  images.push({ input: await sharp(px, { raw: { width: W, height: part.rows.length, channels: 1 } }).png().toBuffer(), top: Math.round(y), left: 0 }); y += part.rows.length;
}
for (const l of receipt.parts ? [] : receipt.styled) {
  if (l.qr) { const s = 200; images.push({ input: await QR.toBuffer(l.qr, { width: s, margin: 0 }), top: Math.round(y), left: (W - s) / 2 }); y += s + 8; continue; }
  if (l.image) {
    const bpr = l.image.readUInt16LE(0), h = l.image.readUInt16LE(2), w = bpr * 8;
    const px = Buffer.alloc(w * h);
    for (let yy = 0; yy < h; yy++) for (let x = 0; x < w; x++) px[yy * w + x] = (l.image[4 + yy * bpr + (x >> 3)] & (0x80 >> (x & 7))) ? 0 : 255;
    images.push({ input: await sharp(px, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer(), top: y, left: l.align === 'center' ? Math.round((W - w) / 2) : 0 });
    y += h; continue;
  }
  if (l.segments) {
    const lh2 = CHH * Math.max(...l.segments.map((s) => (s.size === 2 || s.size === 3 ? 2 : 1)));
    let x2 = 0;
    for (const s of l.segments) {
      const sx2 = s.size === 2 ? 2 : 1, sy2 = s.size === 2 || s.size === 3 ? 2 : 1;
      svgParts.push(`<text xml:space="preserve" transform="translate(${x2} ${y + lh2 - 5 * sy2 - (sy2 === 1 ? 2 : 0)}) scale(${sx2} ${sy2})" font-family="Consolas, 'Courier New', monospace" font-size="20" textLength="${s.text.length * CW}" lengthAdjust="spacingAndGlyphs" font-weight="${s.bold ? 700 : 400}" fill="#111">${esc(s.text)}</text>`);
      x2 += s.text.length * CW * sx2;
    }
    y += lh2; continue;
  }
  const m = SIZES[l.size] || SIZES[1];
  const sx = m.w / CW, sy = m.h / CHH;
  // A impressora avança 1/6 de polegada (34 pontos) por linha, ou a altura da letra quando ela é maior
  const lh = Math.max(m.h, 34);
  const text = l.text ?? '';
  const width = text.length * CW * sx;
  const x = l.align === 'center' ? (W - width) / 2 : l.align === 'right' ? W - width : 0;
  if (l.invert && text) svgParts.push(`<rect x="${x}" y="${y + lh - m.h}" width="${width}" height="${m.h}" fill="#111"/>`);
  if (text) svgParts.push(`<text xml:space="preserve" transform="translate(${x} ${y + lh - 5 * sy}) scale(${sx} ${sy})" font-family="Consolas, 'Courier New', monospace" font-size="20" textLength="${text.length * CW}" lengthAdjust="spacingAndGlyphs" font-weight="${l.bold ? 700 : 400}" fill="${l.invert ? '#fff' : '#111'}">${esc(text)}</text>`);
  y += lh;
}
const H = y + MARGIN;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/>${svgParts.join('')}</svg>`;
await sharp(Buffer.from(svg)).composite(images).extend({ top: 20, bottom: 20, left: 20, right: 20, background: '#e8e5df' }).png().toFile(path.resolve(here, '..', '..', out));
console.log(`Prévia: ${out} (${W}x${H})`);
