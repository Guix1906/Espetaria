import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { buildTicket, pizzaParts } from '../tickets.js';

const cfg = { ...loadConfig({ RESTAURANT_NAME: 'Sanduba do Del', PAPER_COLUMNS: '48' }), templates: null };
const branded = { ...cfg, logo: Buffer.alloc(4) };
const items = [
  { name: 'Pizza Família: Maria Bonita + Lampião + Carne de Sol / Nordestina', quantity: 1, unit_price: 90, notes: 'sem cebola' },
  { name: 'Pizza Fatia 25 cm: Churrasco', quantity: 2, unit_price: 25 },
  { name: 'Pizza de Banana', quantity: 1, unit_price: 25 },
];
const base = { kind: 'ORDER', sector: 'KITCHEN', order_number: 7, created_at: '2026-12-22T20:00:00Z', items, payload: {} };

describe('pizza no cupom', () => {
  it('separa tamanho e sabores; item comum não muda', () => {
    expect(pizzaParts(items[0].name)).toEqual({ title: 'Pizza Família (3 sabores)', flavors: ['1/3 Maria Bonita', '1/3 Lampião', '1/3 Carne de Sol / Nordestina'] });
    expect(pizzaParts('Pizza de Banana')).toEqual({ title: 'Pizza de Banana', flavors: [] });
  });

  const jobs = {
    'mesa (cozinha)': [{ ...base, origin: 'SALAO', table_number: 4 }, cfg],
    'delivery do Sanduba': [{ ...base, origin: 'DELIVERY', delivery: { payment_method: 'PIX', total: 170, subtotal: 165, delivery_fee: 5 } }, branded],
    'delivery comum': [{ ...base, origin: 'DELIVERY', delivery: {} }, cfg],
    'conta da mesa': [{ ...base, kind: 'BILL', origin: 'SALAO', table_number: 4, payload: { total: 165 } }, cfg],
    'via do motoboy': [{ ...base, kind: 'DRIVER', origin: 'DELIVERY' }, cfg],
    'cancelamento': [{ ...base, kind: 'CANCEL', origin: 'SALAO', table_number: 4 }, cfg],
  };
  it.each(Object.entries(jobs))('%s: tamanho e um sabor por linha', (_label, [job, config]) => {
    // Letra larga do Sanduba (30/12): sabor comprido desce de linha, com o mesmo recuo
    const text = buildTicket(job, config).toText().toUpperCase().replace(/ \/\n +NORDESTINA/, ' / NORDESTINA');
    // No Sanduba o tamanho sai sem a contagem: as frações logo abaixo já dizem
    for (const expected of [config.logo ? 'PIZZA FAMÍLIA' : 'PIZZA FAMÍLIA (3 SABORES)', '   1/3 MARIA BONITA', '   1/3 LAMPIÃO', '   1/3 CARNE DE SOL / NORDESTINA', 'PIZZA FATIA 25 CM', '   SABOR: CHURRASCO', 'PIZZA DE BANANA']) {
      expect(text).toContain(expected);
    }
  });
});
