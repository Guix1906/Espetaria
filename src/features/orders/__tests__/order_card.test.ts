import { describe, expect, it } from 'vitest';
import { nextStep, orderFlags, readyWait } from '../orderBoard';

describe('informações do cartão', () => {
  const order = (x = {}) => ({ status: 'READY', order_type: 'DELIVERY', notes: null, payment_method: 'DINHEIRO', paid_at: null, cash_change_for: 100, total: 55, ...x }) as never;

  it('troco só quando vai precisar levar', () => {
    expect(orderFlags(order()).change).toBe('Troco p/ 100');
    expect(orderFlags(order({ cash_change_for: 52.5, total: 50 })).change).toBe('Troco p/ 52,50');
    for (const x of [{ cash_change_for: null }, { cash_change_for: 55 }, { paid_at: '2027-01-01' }, { payment_method: 'PIX' }]) expect(orderFlags(order(x)).change).toBeNull();
  });

  it('recado só na entrega (na retirada a observação é marca do sistema)', () => {
    expect(orderFlags(order({ notes: ' Ligar ao chegar ' })).message).toBe('Ligar ao chegar');
    expect(orderFlags(order({ notes: 'CONSUMIR NO LOCAL', order_type: 'PICKUP' })).message).toBeNull();
    expect(orderFlags(order({ notes: '  ' })).message).toBeNull();
  });

  it('pronto esperando: âmbar com 10 min, vermelho com 20', () => {
    const now = Date.parse('2027-01-01T21:30:00Z');
    const ago = (m: number) => new Date(now - m * 60000).toISOString();
    expect([9, 10, 19, 20].map((m) => readyWait(ago(m), now)?.level)).toEqual(['ok', 'soon', 'soon', 'late']);
    expect(readyWait(null, now)).toBeNull();
  });

  it('próxima etapa de cada pedido', () => {
    const to = (x: object) => nextStep(order(x));
    expect(to({ status: 'PREPARING' })).toBe('READY');
    expect(to({})).toBe('OUT_FOR_DELIVERY');
    expect(to({ order_type: 'PICKUP' })).toBe('DELIVERED');
    expect(to({ status: 'OUT_FOR_DELIVERY' })).toBe('DELIVERED');
    expect(nextStep(order({ status: 'AWAITING_PAYMENT' }))).toBeNull();
  });
});
