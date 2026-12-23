import { describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY, buildCard, buildCards, cashbackForOrder, cashbackLedger, normalizeLoyalty, normalizePhone, progressText, type LoyaltyOrder } from '../loyalty';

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

  it('começa do progresso do Anota: soma os pedidos novos e não repete as metas que ficaram para trás', () => {
    const start = { done: 5, rewards: 0 };
    const card = buildCard('x', [order(7)], [], cfg, now, start);
    expect([card.inCycle, card.available.length]).toEqual([6, 0]); // já passou da 5ª lá
    expect(card.next).toMatchObject({ at: 10, missing: 4 });
    // 9 lá + 1 aqui = 10ª compra: ganha só a da 10ª
    expect(buildCard('x', [order(7)], [], cfg, now, { done: 9, rewards: 0 }).available.map((r) => r.at)).toEqual([10]);
    // 19 lá + 1 aqui completa o cartão e começa outro
    const full = buildCard('x', [order(7)], [], cfg, now, { done: 19, rewards: 0 });
    expect([full.cycleNo, full.inCycle, full.available.map((r) => r.at)]).toEqual([2, 0, [20]]);
  });

  it('cliente novo: 5ª, 10ª e 20ª no 1º cartão; do 2º em diante só 10ª e 20ª', () => {
    const mondays = (n: number) => Array.from({ length: n }, (_, i) => ({ ...order(1), at: new Date(Date.UTC(2026, 0, 5 + i * 7, 18)).toISOString() }));
    const won = (n: number) => buildCard('x', mondays(n), [], cfg, now).available.map((r) => `${r.cycleNo}:${r.at} ${r.label}`);
    expect(won(20)).toEqual(['1:5 Batata grátis', '1:10 30% de desconto em um lanche', '1:20 50% de desconto em um lanche']);
    expect(won(25)).toHaveLength(3); // 5ª do 2º cartão não dá nada
    expect(won(30).slice(3)).toEqual(['2:10 Batata de cortesia']);
    expect(won(40).slice(3)).toEqual(['2:10 Batata de cortesia', '2:20 50% de desconto em um lanche']);
    expect(buildCard('x', mondays(3), [], cfg, now)).toMatchObject({ returning: false, next: { at: 5, missing: 2 } });
  });

  it('cliente antigo não ganha as boas-vindas, mesmo com o cartão zerado', () => {
    const zero = { done: 0, rewards: 0 };
    const five = buildCard('x', [order(1), order(5), order(6), order(7), order(8)], [], cfg, now, zero);
    expect([five.inCycle, five.available.length]).toEqual([5, 0]);
    expect(five).toMatchObject({ returning: true, next: { at: 10, label: 'Batata de cortesia', missing: 5 } });
    // Passou da 10ª no Anota: não ganha a batata, só os 50%
    expect(buildCard('x', [order(7)], [], cfg, now, { done: 12, rewards: 0 }).available).toEqual([]);
    expect(buildCard('x', [order(7)], [], cfg, now, { done: 19, rewards: 0 }).available.map((r) => r.label)).toEqual(['50% de desconto em um lanche']);
    // Zerado e sem compra nova não entra na lista, mas continua sendo antigo quando compra
    expect(buildCards([], [], cfg, now, [{ phone: '99900000003', ...zero }])).toEqual([]);
    expect(buildCards([{ ...order(7), phone: '99900000003' }], [], cfg, now, [{ phone: '99900000003', ...zero }])[0]!.returning).toBe(true);
  });

  it('regra salva antes da divisão ganha as metas dos antigos sozinha', () => {
    const old = normalizeLoyalty({ enabled: true, rewards: [{ at: 20, label: 'X' }] });
    expect(old.returning_rewards.map((r) => r.at)).toEqual([10, 20]);
    expect(normalizeLoyalty({ returning_rewards: [{ at: 30, label: 'Y' }] }).cycle).toBe(30);
  });

  it('prêmios já ganhos no Anota ficam guardados e são usados um a um', () => {
    const start = { done: 3, rewards: 2 };
    expect(buildCard('x', [], [], cfg, now, start).available).toHaveLength(2);
    const used = buildCard('x', [], [{ id: 'u', kind: 'REWARD', reward_at: 1, cycle_no: 0, at: day(9) }], cfg, now, start);
    expect(used.available.map((r) => [r.cycleNo, r.at])).toEqual([[0, 2]]);
  });

  it('lista quem veio do Anota mesmo sem pedido novo', () => {
    const cards = buildCards([{ ...order(7), phone: '99900000001' }], [], cfg, now, [{ phone: '99900000002', name: 'Bia', done: 12, rewards: 1 }]);
    expect(cards.find((c) => c.phone === '99900000002')).toMatchObject({ name: 'Bia', inCycle: 12, orders: 0 });
    expect(cards).toHaveLength(2);
  });

  it('cashback: cada pedido concluído renova o prazo do saldo inteiro', () => {
    const list = [order(1, 200, { cashback: 2 }), order(12, 300, { cashback: 3 })];
    expect(cashbackLedger(list, [], 15, now)).toMatchObject({ earned: 5, balance: 5, expired: 0, expiresAt: day(27) });
    // Sem o segundo pedido, os R$ 2,00 do dia 1 venceram no dia 16
    expect(cashbackLedger([list[0]!], [], 15, now)).toMatchObject({ earned: 2, balance: 0, expired: 2, expiresAt: null });
    // Compra depois do vencimento não ressuscita o que venceu
    expect(cashbackLedger([order(1, 200, { cashback: 2 }), order(18, 100, { cashback: 1 })], [], 15, now)).toMatchObject({ balance: 1, expired: 2 });
  });

  it('cashback usado sai do saldo; pedido cancelado, aberto ou sem cashback não gera', () => {
    const list = [order(10, 300, { cashback: 3 }), order(11, 100, { cashback: 1, status: 'CANCELLED' }), order(12, 100, { cashback: 1, status: 'PREPARING' }), order(13, 500)];
    const card = buildCard('x', list, [{ id: 'c', kind: 'CASHBACK', amount: 3, at: day(14) }], cfg, now);
    expect([card.cashbackEarned, card.cashbackUsed, card.cashbackBalance]).toEqual([3, 3, 0]);
  });

  it('usa o saldo todo, mas sobra R$ 1,00 de produtos a pagar', () => {
    expect(cashbackForOrder(5.4, 40)).toBe(5.4);
    expect(cashbackForOrder(50, 40)).toBe(39);
    expect(cashbackForOrder(3, 40, 5)).toBe(0);
    expect(cashbackForOrder(0, 40)).toBe(0);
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
