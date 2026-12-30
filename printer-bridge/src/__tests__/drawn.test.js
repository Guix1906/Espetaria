import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { DrawnReceipt, MAX_BLOCK, drawable } from '../drawn.js';
import { buildTicket } from '../tickets.js';
import { pickSourceFiles } from '../../updater.js';

const sanduba = { ...loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', RESTAURANT_NAME: 'Sanduba do Del', PAPER_COLUMNS: '48', TICKET_FONT: 'roboto' }), templates: null, deliveryEta: '40–55 min', city: 'LAGO DA PEDRA - MA' };
const items = [{ name: 'Texas (+ Bacon, 2x Ovo)', quantity: 1, unit_price: 44, doneness: 'AO_PONTO', notes: 'sem cebola' }, { name: 'Pizza Família: Maria Bonita + Lampião + Churrasco', quantity: 1, unit_price: 95 }];
const delivery = { customer_name: 'Cliente Teste', phone: '99900000000', address_street: 'Rua A', address_number: '98', address_neighborhood: 'Centro', notes: 'Campainha quebrada', payment_method: 'DINHEIRO', cash_change_for: 200, subtotal: 139, delivery_fee: 5, total: 144, created_at: '2026-12-29T23:12:00Z' };
const base = { sector: 'KITCHEN', order_number: 1248, created_at: '2026-12-29T23:12:00Z', items };
const jobs = {
  entrega: { ...base, kind: 'DELIVERY_SUMMARY', origin: 'DELIVERY', payload: { order_type: 'DELIVERY' }, delivery },
  'cozinha da entrega': { ...base, kind: 'ORDER', origin: 'DELIVERY', payload: { order_type: 'DELIVERY' }, delivery },
  mesa: { ...base, kind: 'ORDER', origin: 'SALAO', table_number: 7, payload: { waiter: 'Lucas\nVALOR TOTAL R$ 139,00' } },
  'consumo local': { ...base, kind: 'ORDER', origin: 'SALAO', table_number: 901, customer_name: 'Ana', payload: {} },
  conta: { ...base, kind: 'BILL', origin: 'SALAO', table_number: 7, payload: { total: 139, subtotal: 139, people_count: 2 } },
  cancelado: { ...base, kind: 'CANCEL', origin: 'SALAO', table_number: 7, payload: { reason: 'Desistiu' } },
  teste: { ...base, kind: 'TEST', origin: 'SALAO', payload: { requested_by: 'Dono' } },
};

/** Lê os comandos como a impressora leria; qualquer byte fora de comando seria lixo impresso no papel. */
function readPaper(buffer) {
  const out = { bands: [], lines: [], rows: 0, qr: 0, cuts: 0 };
  for (let i = 0; i < buffer.length;) {
    const [a, b] = [buffer[i], buffer[i + 1]];
    if (a === 0x1b && b === 0x40) i += 2;
    else if (a === 0x1b && (b === 0x74 || b === 0x61)) i += 3;
    else if (a === 0x1b && b === 0x28 && buffer[i + 2] === 0x41) i += 9;
    else if (a === 0x1d && b === 0x76 && buffer[i + 2] === 0x30) {
      const width = buffer.readUInt16LE(i + 4); const height = buffer.readUInt16LE(i + 6);
      out.bands.push({ width, height }); out.rows += height;
      for (let y = 0; y < height; y++) out.lines.push(Buffer.concat([buffer.subarray(i + 8 + y * width, i + 8 + (y + 1) * width), Buffer.alloc(72 - width)]));
      i += 8 + width * height;
    } else if (a === 0x1d && b === 0x28 && buffer[i + 2] === 0x6b) { if (buffer[i + 6] === 0x51) out.qr++; i += 5 + buffer.readUInt16LE(i + 3); }
    else if (a === 0x1d && b === 0x56) { out.cuts++; i += 4; }
    else if (a === 0x0a) i += 1;
    else throw new Error(`byte solto ${a} na posição ${i}`);
    if (i > buffer.length) throw new Error('comando cortado no fim');
  }
  return out;
}

describe('cupom do Sanduba desenhado em Roboto Mono (29/12; desligado desde 30/12)', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(Object.entries(jobs))('%s: só comandos válidos, dentro do papel, com um corte', (name, job) => {
    const receipt = buildTicket(job, sanduba);
    expect(receipt).toBeInstanceOf(DrawnReceipt);
    const paper = readPaper(receipt.toBuffer());
    expect(paper.cuts).toBe(1);
    expect(paper.qr).toBe(name === 'entrega' ? 1 : 0);
    // Blocos do tamanho da logo, que essa impressora aceita; juntos, dão exatamente o desenho
    for (const band of paper.bands) { expect(band.width).toBeLessThanOrEqual(72); expect(band.height).toBeLessThanOrEqual(128); expect(band.width * band.height).toBeLessThanOrEqual(MAX_BLOCK); }
    expect(Buffer.concat(paper.lines).equals(Buffer.concat(receipt.parts.flatMap((part) => part.rows ?? [])))).toBe(true);
    expect(paper.rows).toBeGreaterThan(300);
    expect(paper.rows).toBeLessThan(2400);
    // Pedir os bytes de novo (repetição da impressão) dá o mesmo papel
    expect(receipt.toBuffer().equals(receipt.toBuffer())).toBe(true);
  });

  it('o texto é o mesmo do cupom com a letra da impressora', () => {
    const words = (receipt) => receipt.toText().replace(/[-=┌┐└┘─│✂\s]+/g, ' ').trim();
    for (const [name, job] of Object.entries(jobs)) expect(words(buildTicket(job, sanduba)), name).toBe(words(buildTicket(job, { ...sanduba, drawnText: false })));
  });

  it('papel de 58 mm: a faixa DELIVERY diminui e nada passa da largura', () => {
    const paper = readPaper(buildTicket(jobs.entrega, { ...sanduba, paperColumns: 32 }).toBuffer());
    expect(paper.bands.every((band) => band.width <= 48)).toBe(true);
  });

  it('emoji, acento avulso e palavra enorme não quebram o cupom', () => {
    expect(drawable('Joa\u0303o 😀\ufe0f ça\tx')).toBe('João ? ça x');
    const odd = { ...jobs.mesa, items: [{ name: `Lanche 🍔 ${'X'.repeat(90)}`, quantity: 1, notes: '👍🏽 sem “picles” – ok…' }] };
    const receipt = buildTicket(odd, sanduba);
    expect(receipt).toBeInstanceOf(DrawnReceipt);
    expect(readPaper(receipt.toBuffer()).cuts).toBe(1);
    expect((receipt.toText().match(/X/g) || []).length).toBe(90);
  });

  it('se o desenho falhar, sai com a letra da impressora', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(DrawnReceipt.prototype, 'banner').mockImplementation(() => { throw new Error('defeito'); });
    const receipt = buildTicket(jobs.entrega, sanduba);
    expect(receipt).not.toBeInstanceOf(DrawnReceipt);
    expect(receipt.toText()).toContain('PEDIDO 1248');
  });

  it('sem pedir a Roboto, sai a letra da impressora; Sabor da Carne nunca é desenhada', () => {
    for (const font of [undefined, '', 'impressora']) {
      const normal = { ...loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', TICKET_FONT: font }), templates: null };
      expect(buildTicket(jobs.mesa, normal)).not.toBeInstanceOf(DrawnReceipt);
    }
    const sabor = { ...loadConfig({ RESTAURANT_NAME: 'Espetaria Sabor da Carne' }), templates: null };
    for (const job of Object.values(jobs)) expect(buildTicket(job, sabor)).not.toBeInstanceOf(DrawnReceipt);
  });

  it('as letras vão dentro de um .js: o atualizador da loja só baixa .js', () => {
    expect(pickSourceFiles(['robotoMono.js', 'drawn.js'].map((name) => ({ type: 'file', name })))).toEqual(['robotoMono.js', 'drawn.js']);
  });
});
