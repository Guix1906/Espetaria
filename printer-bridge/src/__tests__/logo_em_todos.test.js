import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { buildTicket } from '../tickets.js';

const sanduba = { ...loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', RESTAURANT_NAME: 'Sanduba do Del', PAPER_COLUMNS: '48' }), templates: null };
const sabor = { ...loadConfig({ RESTAURANT_NAME: 'Espetaria Sabor da Carne', PAPER_COLUMNS: '48' }), templates: null };
const base = { sector: 'KITCHEN', origin: 'SALAO', order_number: 12, table_number: 7, customer_name: 'Mesa 7', created_at: '2026-12-28T22:42:00Z',
  items: [{ name: 'Texas (+ Bacon)', quantity: 1, unit_price: 36, doneness: 'AO_PONTO', notes: 'Sem cebola' }], payload: { waiter: 'Livia', total: 36, subtotal: 36 } };
const delivery = { customer_name: 'Ana', address_street: 'Rua A', address_number: '1', total: 41, subtotal: 36, delivery_fee: 5, payment_method: 'DINHEIRO' };
const wholeTable = { ...base, order_number: 7, is_reprint: true, reprint_reason: 'Papel acabou', payload: { waiter: 'Livia', order_notes: '2ª VIA DE PRODUÇÃO - Papel acabou' } };

const jobs = {
  'pedido da mesa': { ...base, kind: 'ORDER' },
  'consumo local': { ...base, kind: 'ORDER', table_number: 901 },
  'segunda via': { ...wholeTable, kind: 'ORDER' },
  'cancelado': { ...base, kind: 'CANCEL', payload: { reason: 'Desistiu' } },
  'conta': { ...base, kind: 'BILL' },
  'teste': { ...base, kind: 'TEST' },
  'cozinha da entrega': { ...base, kind: 'ORDER', origin: 'DELIVERY', delivery },
  'cancelado da entrega': { ...base, kind: 'CANCEL', origin: 'DELIVERY', delivery },
  'conferência da entrega': { ...base, kind: 'DELIVERY_SUMMARY', origin: 'DELIVERY', delivery },
  'via do motoboy': { ...base, kind: 'DRIVER', origin: 'DELIVERY', delivery },
};

describe('todo cupom do Sanduba começa pela logo (pedido do dono, 28/12)', () => {
  it.each(Object.entries(jobs))('%s', (_name, job) => {
    const receipt = buildTicket(job, sanduba);
    expect(receipt.styled[0].image).toBeTruthy();
    expect(receipt.styled.filter((line) => line.image)).toHaveLength(1);
    expect(buildTicket(job, sabor).styled.some((line) => line.image)).toBe(false);
  });
  it('segunda via da mesa não mostra o número da mesa como se fosse o do pedido', () => {
    const text = buildTicket(jobs['segunda via'], sanduba).toText();
    expect(text).toContain('TODOS OS PEDIDOS');
    expect(text).not.toContain('PEDIDO 7');
    expect(text.match(/Papel acabou/gi)).toHaveLength(1);
  });
  it('cancelado traz mesa, pedido, item, ponto, observação e motivo', () => {
    const text = buildTicket(jobs.cancelado, sanduba).toText();
    for (const part of ['CANCELADO', 'MESA 7', 'PEDIDO 12', 'NÃO PREPARAR', '1x Texas', '+ BACON', 'AO PONTO', 'SEM CEBOLA', 'Motivo: Desistiu']) expect(text).toContain(part);
  });
});
