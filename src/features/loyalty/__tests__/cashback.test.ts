import { describe, expect, it } from 'vitest';
import { buildCashback, filterCashback, type CashbackStart } from '../cashback';
import { DEFAULT_LOYALTY, buildCards, type LoyaltyOrder } from '../loyalty';

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 18)).toISOString();
const start = (extra: Partial<CashbackStart> = {}): CashbackStart =>
  ({ phone: '99900000001', name: 'Ana', earned: 8.13, redeemed: 7, balance: 1, orders: 11, redeemed_orders: 10, imported_at: day(10), ...extra });
const order = (d: number, extra: Partial<LoyaltyOrder> = {}): LoyaltyOrder =>
  ({ at: day(d), subtotal: 100, status: 'DELIVERED', phone: '5599900000001', customerName: 'Ana Nova', cashback: 1, ...extra });

describe('tela Cashback', () => {
  it('mostra o que veio do Anota, com o saldo valendo pelo prazo', () => {
    expect(buildCashback([start()], [], [], 15, new Date(day(12)))).toEqual([
      { phone: '99900000001', name: 'Ana', earned: 8.13, redeemed: 7, balance: 1, orders: 11, redeemedOrders: 10, expiresAt: day(25) },
    ]);
    expect(buildCashback([start()], [], [], 15, new Date(day(26)))[0]).toMatchObject({ earned: 8.13, balance: 0, expiresAt: null });
  });

  it('soma os pedidos e os usos novos ao histórico', () => {
    const use = { id: 'u', kind: 'CASHBACK' as const, phone: '99900000001', amount: 1.5, at: day(13) };
    const [row] = buildCashback([start()], [order(12), order(13, { cashback: 0, cashbackUsed: 1.5 }), order(13, { status: 'CANCELLED' }), order(13, { cashback: 0 })], [use], 15, new Date(day(14)));
    expect(row).toMatchObject({ earned: 9.13, redeemed: 8.5, balance: 0.5, orders: 13, redeemedOrders: 11, expiresAt: day(27) });
  });

  it('cliente novo entra pelo pedido; filtra, busca e ordena', () => {
    const rows = buildCashback([start(), start({ phone: '99900000002', name: 'José', balance: 0, redeemed: 0, earned: 20 })], [order(12, { phone: '99900000003', customerName: 'Bia', cashback: 3 })], [], 15, new Date(day(14)));
    expect(filterCashback(rows, 'ALL', '', 'balance').map((r) => r.name)).toEqual(['Bia', 'Ana', 'José']);
    expect(filterCashback(rows, 'BALANCE', '', 'name').map((r) => r.name)).toEqual(['Ana', 'Bia']);
    expect(filterCashback(rows, 'REDEEMED', '', 'name').map((r) => r.name)).toEqual(['Ana']);
    expect(filterCashback(rows, 'ALL', 'jose', 'earned')).toHaveLength(1);
    expect(filterCashback(rows, 'ALL', '0000003', 'earned')[0]!.name).toBe('Bia');
  });

  it('o cartão do cliente mostra o mesmo saldo', () => {
    const cards = buildCards([], [], DEFAULT_LOYALTY, new Date(day(12)), [{ phone: '99900000001', done: 0, rewards: 0, cashback: 1, cashbackAt: day(10) }]);
    expect(cards[0]).toMatchObject({ cashbackBalance: 1, nextExpiry: { date: day(25), amount: 1 } });
  });
});
