import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { SIZES, wrapTidy } from '../escpos.js';
import { buildTicket } from '../tickets.js';

const sanduba = { ...loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', PAPER_COLUMNS: '48' }), templates: null, deliveryEta: '40–55 min', city: 'LAGO DA PEDRA - MA' };
const items = [{ name: 'Pizza Família: Frango com Catupiry e Bacon + Lampião', quantity: 1, unit_price: 95, notes: 'sem cebola' }, { name: 'Refrigerante Lata 350 ml', quantity: 2, unit_price: 6 }];
const delivery = { customer_name: 'Cliente Teste', address_street: 'Rua A', address_number: '98', address_neighborhood: 'Centro', notes: 'Ligar ao chegar', payment_method: 'DINHEIRO', cash_change_for: 150, subtotal: 107, delivery_fee: 5, total: 112, created_at: '2026-12-30T21:12:00Z' };
const base = { sector: 'KITCHEN', order_number: 1248, created_at: '2026-12-30T21:12:00Z', items };
const jobs = [
  { ...base, kind: 'DELIVERY_SUMMARY', origin: 'DELIVERY', payload: { order_type: 'DELIVERY' }, delivery },
  { ...base, kind: 'ORDER', origin: 'SALAO', table_number: 7, payload: { waiter: 'Lucas\nVALOR TOTAL R$ 107,00' } },
  { ...base, kind: 'ORDER', origin: 'SALAO', table_number: 901, customer_name: 'Ana', payload: {} },
  { ...base, kind: 'BILL', origin: 'SALAO', table_number: 7, payload: { total: 107, subtotal: 107, people_count: 2 } },
  { ...base, kind: 'CANCEL', origin: 'SALAO', table_number: 7, payload: { reason: 'Desistiu' } },
];

describe('letra solta nos cupons do Sanduba (30/12)', () => {
  it('nenhum cupom usa letra esticada só para cima, e nada passa da largura do papel', () => {
    for (const columns of [48, 32]) for (const job of jobs) {
      for (const line of buildTicket(job, { ...sanduba, paperColumns: columns }).styled.filter((l) => l.text)) {
        const { w, h } = SIZES[line.size || 1];
        expect(h / w, line.text).toBeLessThanOrEqual(2);
        expect(line.text.length * w, line.text).toBeLessThanOrEqual(columns * 12);
      }
    }
  });

  it('o cupom vai como texto: só a logo é imagem', () => {
    const buffer = buildTicket(jobs[1], sanduba).toBuffer();
    const images = [...buffer.keys()].filter((i) => buffer[i] === 0x1d && buffer[i + 1] === 0x76 && buffer[i + 2] === 0x30);
    expect(images.length).toBeLessThanOrEqual(2);
    expect(buffer.includes(Buffer.from('PEDIDO 1248'))).toBe(true);
  });

  it('valor, medida e fração não se partem, e o recuo continua na linha de baixo', () => {
    expect(wrapTidy('2x Refrigerante Lata 350 ml', 24)).toEqual(['2x Refrigerante Lata', '350 ml']);
    expect(wrapTidy('Troco para R$ 150,00: levar R$ 9,00', 32)).toEqual(['Troco para R$ 150,00: levar', 'R$ 9,00']);
    expect(wrapTidy('     1/2 Frango com Catupiry e Bacon', 32)).toEqual(['     1/2 Frango com Catupiry e', '     Bacon']);
    expect(wrapTidy('X'.repeat(50), 24).join('')).toBe('X'.repeat(50));
  });
});
