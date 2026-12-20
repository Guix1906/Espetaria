import { describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY, buildCard, buildCards, normalizeLoyalty, normalizePhone, progressText, type LoyaltyOrder } from '../loyalty';

const cfg = { ...DEFAULT_LOYALTY, enabled: true };
// 2026-12-07 é segunda; 15h em Brasília = 18h UTC
const day = (d: number) => new Date(Date.UTC(2026, 11, d, 18)).toISOString();
const order = (d: number, subtotal = 40, extra: Partial<LoyaltyOrder> = {}): LoyaltyOrder => ({ at: day(d), subtotal, status: 'DELIVERED', type: 'DELIVERY', ...extra });
const now = new Date(Date.UTC(2026, 11, 20, 18));

describe('fidelidade', () => {
  it('normaliza o WhatsApp tirando o 55', () => {
    expect(normalizePhone('+55 (11) 98888-7777')).toBe('11988887777');
    expect(normalizePhone('(11) 98888-7777')).toBe('11988887777');
  });

  it('conta 1 por dia e dobra na quarta e na quinta', () => {
    // seg 7, seg 7 (repetido), qua 9, qui 10, sex 11
    const card = buildCard('11988887777', [order(7), order(7), order(9), order(10), order(11)], [], cfg, now);
    expect(card.purchases).toBe(1 + 2 + 2 + 1);
    expect(card.orders).toBe(5);
  });

  it('não conta cancelado, aguardando pagamento, nem pedido aberto sem pagar', () => {
    const card = buildCard('x', [order(7, 40, { status: 'CANCELLED' }), order(8, 40, { status: 'AWAITING_PAYMENT', paid: true }), order(11, 40, { status: 'PREPARING' }), order(12, 40, { status: 'PREPARING', paid: true })], [], cfg, now);
    expect(card.purchases).toBe(1);
  });

  it('respeita valor mínimo e retirada desligada', () => {
    const c = { ...cfg, min_order: 30, count_pickup: false };
    const card = buildCard('x', [order(7, 20), order(8, 50, { type: 'PICKUP' }), order(11, 30)], [], c, now);
    expect(card.purchases).toBe(1);
  });

  it('libera a batata na 5ª compra e mostra a próxima meta', () => {
    const card = buildCard('x', [order(1), order(5), order(6), order(7), order(8)].map((o) => ({ ...o })), [], cfg, now);
    expect(card.inCycle).toBe(5);
    expect(card.available.map((r) => r.at)).toEqual([5]);
    expect(card.next).toEqual({ at: 10, label: '30% de desconto em um lanche', missing: 5 });
    const used = buildCard('x', [order(1), order(5), order(6), order(7), order(8)], [{ id: 'u', kind: 'REWARD', reward_at: 5, cycle_no: 1, at: day(9) }], cfg, now);
    expect(used.available).toEqual([]);
  });

  it('fecha o cartão em 20 e começa outra volta', () => {
    const orders = Array.from({ length: 22 }, (_, i) => ({ ...order(1), at: new Date(Date.UTC(2026, 0, 5 + i * 7, 18)).toISOString() })); // sempre segunda
    const card = buildCard('x', orders, [], cfg, now);
    expect(card.purchases).toBe(22);
    expect(card.cycleNo).toBe(2);
    expect(card.inCycle).toBe(2);
    expect(card.available.map((r) => `${r.cycleNo}:${r.at}`)).toEqual(['1:5', '1:10', '1:20']);
  });

  it('cashback de 1%, vence em 60 dias e o uso gasta o mais antigo', () => {
    const old = { at: new Date(Date.UTC(2026, 8, 1, 18)).toISOString(), subtotal: 100, status: 'DELIVERED' }; // venceu
    const card = buildCard('x', [old, order(7, 200), order(8, 300)], [{ id: 'c', kind: 'CASHBACK', amount: 1.5, at: day(15) }], cfg, now);
    expect(card.cashbackEarned).toBe(6);
    expect(card.cashbackBalance).toBe(3.5);
    expect(card.cashbackExpired).toBe(1);
    expect(card.nextExpiry?.amount).toBe(0.5);
  });

  it('agrupa clientes pelo WhatsApp e lê regras incompletas', () => {
    const cards = buildCards([
      { ...order(7), phone: '5511988887777', customerName: 'Ana' },
      { ...order(8), phone: '(11) 98888-7777' },
      { ...order(8), phone: '123' },
    ], [], cfg, now);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.name).toBe('Ana');
    expect(normalizeLoyalty({ enabled: true, cycle: 3 }).cycle).toBe(20);
    expect(progressText(cards[0]!, cfg)).toContain('Faltam 3 compras');
  });
});
