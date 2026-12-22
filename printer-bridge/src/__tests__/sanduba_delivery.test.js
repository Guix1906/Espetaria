import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { buildTicket, etaRange, formatPhone, hasDrink } from '../tickets.js';
import { PrintWorker } from '../worker.js';

const sanduba = { ...loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', RESTAURANT_NAME: 'Sanduba do Del', PAPER_COLUMNS: '48' }), templates: null, deliveryEta: '40–55 min', pickupEta: '30–40 min' };
const customer = {
  customer_name: 'Cliente Teste', phone: '99900000000', address_street: 'Rua A', address_number: '98', address_neighborhood: 'Centro',
  address_reference: 'ao lado da praça', payment_method: 'PIX', paid_at: '2026-12-21T23:45:00Z', subtotal: 40, delivery_fee: 4, total: 44, created_at: '2026-12-21T23:44:00Z',
};
const items = [{ name: 'Quarteirola', quantity: 1, unit_price: 34, notes: 'sem cebola' }, { name: 'Jesus 350 ml', quantity: 1, unit_price: 6 }];
const order = (extra = {}, type = 'DELIVERY') => ({ kind: 'ORDER', sector: 'KITCHEN', origin: 'DELIVERY', order_number: 1002, items, payload: { order_type: type }, delivery: { ...customer, ...extra } });
const text = (job) => buildTicket(job, sanduba).toText();

describe('cupom de entrega do Sanduba : ordem que o motoboy conhece, com a marca da loja', () => {
  it('traz tudo na ordem que o motoboy conhece', () => {
    const t = text(order());
    const parts = ['[ LOGO ]', '* SANDUBA DO DEL *', 'PARA ENTREGA', '21/12/2026 20:44', 'Entrega prevista: 21:24 - 21:39', 'PEDIDO 1002', 'ITENS', '(1) Quarteirola', 'SEM CEBOLA', '(1) Jesus 350 ml', 'BEBIDA',
      'CLIENTE', 'Nome: Cliente Teste', '(99) 9 0000-0000', 'Entrega: Rua A, N 98', 'PAGAMENTO', 'Online - Pix', 'Pagamento já realizado', 'NÃO COBRAR DO CLIENTE', 'Subtotal:', 'Taxa de entrega:', 'TOTAL:', 'R$ 44,00', 'Agradecemos a preferência!'];
    let at = -1;
    for (const part of parts) { const next = t.indexOf(part, at + 1); expect(next, part).toBeGreaterThan(at); at = next; }
  });

  it('cozinha, conferência e via do motoboy saem iguais', () => {
    const base = order();
    const summary = { ...base, kind: 'DELIVERY_SUMMARY', sector: 'NONE', delivery: undefined, payload: { ...customer, order_type: 'DELIVERY' } };
    expect(text(summary)).toBe(text(base));
    const driver = text({ ...summary, kind: 'DRIVER', payload: { ...summary.payload, driver_name: 'Carlos' } });
    expect(driver).toContain('Motoboy: Carlos');
    expect(driver.replace(/^.*Motoboy: Carlos\n/m, '')).toBe(text(base));
  });

  it('dinheiro: mostra quanto cobrar e o troco', () => {
    const t = text(order({ payment_method: 'DINHEIRO', paid_at: null, cash_change_for: 50 }));
    expect(t).toContain('COBRAR DO CLIENTE: R$ 44,00');
    expect(t).toContain('Levar de troco: R$ 6,00');
    expect(t).not.toContain('NÃO COBRAR');
  });

  it('PIX sem confirmação não diz que está pago', () => {
    const t = text(order({ paid_at: null }));
    expect(t).toContain('Forma de Pagamento: Pix');
    expect(t).not.toMatch(/já realizado|cobrar/i);
  });

  it('retirada e consumo local não mostram endereço nem taxa', () => {
    const t = text(order({}, 'PICKUP'));
    expect(t).toContain('RETIRADA');
    expect(t).toContain('Previsão: 21:14 - 21:24');
    expect(t).not.toMatch(/Rua A|Taxa de entrega/);
    expect(text(order({ notes: 'CONSUMIR NO LOCAL' }, 'PICKUP'))).not.toMatch(/OBS:|RETIRADA/);
  });

  it('bebida: pelo setor, nome ou combo; lanche sozinho não tem a faixa', () => {
    expect(hasDrink({ items: [{ name: 'Maria Bonita' }] })).toBe(false);
    expect(hasDrink({ items: [{ name: 'Chapa mista', notes: 'sem alface' }] })).toBe(false);
    expect(hasDrink({ items: [{ name: 'Combo Família Buscapé + Refri 1L' }] })).toBe(true);
    expect(hasDrink({ items: [{ name: 'Lata', sector: 'BAR' }] })).toBe(true);
    expect(hasDrink({ items: [{ name: 'Combo Costela' }], drink_names: ['Combo Costela'] })).toBe(true);
  });

  it('previsão e telefone fora do padrão não quebram o cupom', () => {
    expect(etaRange('2026-12-21T23:44:00Z', null)).toBe('');
    expect(etaRange(null, '40–55 min')).toBe('');
    expect(formatPhone('123')).toBe('123');
    expect(formatPhone('5599900000000')).toBe('(99) 9 0000-0000');
  });

  it('58 mm: nenhuma linha passa da largura do papel', () => {
    const t = buildTicket(order(), { ...sanduba, paperColumns: 32 }).toText();
    expect(Math.max(...t.split('\n').map((l) => l.length))).toBeLessThanOrEqual(32);
  });

  it('banco fora na hora da previsão: o cupom ainda sai', async () => {
    const fake = { config: sanduba, supabase: { from: vi.fn(() => { throw new Error('sem internet'); }) } };
    await expect(PrintWorker.prototype.brandExtras.call(fake, order())).resolves.toEqual({});
    await expect(PrintWorker.prototype.brandExtras.call({ config: { logo: null } }, order())).resolves.toEqual({});
  });

  it('Sabor da Carne continua com o cupom dela', () => {
    const t = buildTicket(order(), { ...sanduba, logo: null }).toText();
    expect(t).toContain('DELIVERY #1002');
    expect(t).not.toContain('PARA ENTREGA');
  });
});
