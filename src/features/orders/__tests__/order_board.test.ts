import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/brand', () => ({ BRAND: { id: 'pontox', name: 'Sanduba do Del' } }));

const { createTapGuard, deadline, isReadyColumn, newestFirst, orderStage, sendLabel } = await import('../orderBoard');
const { isOnBoardProduction } = await import('../../../lib/productionStatus');

describe('quadro de pedidos do Sanduba', () => {
  it('o pedido sai da produção para os prontos e some quando termina', () => {
    expect(['PENDING', 'CONFIRMED', 'PREPARING'].map((s) => orderStage(s as never))).toEqual(['production', 'production', 'production']);
    expect(orderStage('READY')).toBe('ready');
    expect(orderStage('OUT_FOR_DELIVERY')).toBe('out');
    expect(orderStage('DELIVERED')).toBeNull();
    expect(orderStage('CANCELLED')).toBeNull();
  });

  it('o botão da produção diz para onde o pedido vai', () => {
    expect(sendLabel({ order_type: 'DELIVERY', notes: null })).toBe('Mandar para entrega');
    expect(sendLabel({ order_type: 'PICKUP', notes: null })).toBe('Mandar para retirada');
    expect(sendLabel({ order_type: 'PICKUP', notes: 'CONSUMIR NO LOCAL' })).toBe('Pronto para servir');
  });

  it('quem saiu para entrega continua no quadro roxo até confirmar', () => {
    expect(isReadyColumn('READY')).toBe(true);
    expect(isReadyColumn('OUT_FOR_DELIVERY')).toBe(true);
    expect(isReadyColumn('DELIVERED')).toBe(false);
    expect(isReadyColumn('PREPARING')).toBe(false);
  });

  it('clique repetido não confirma a entrega sem querer', () => {
    const allow = createTapGuard();
    expect(allow({ id: 'a', status: 'READY' }, 10_000)).toBe(true);
    expect(allow({ id: 'a', status: 'OUT_FOR_DELIVERY' }, 10_200)).toBe(false); // clique duplo
    expect(allow({ id: 'b', status: 'READY' }, 10_300)).toBe(false); // outro cartão embaixo do dedo
    expect(allow({ id: 'a', status: 'OUT_FOR_DELIVERY' }, 11_500)).toBe(false);
    expect(allow({ id: 'b', status: 'READY' }, 11_600)).toBe(true);
    expect(allow({ id: 'a', status: 'OUT_FOR_DELIVERY' }, 13_100)).toBe(true);
  });

  it('várias entregas no mesmo toque: nenhuma é confirmada por um clique repetido', () => {
    const allow = createTapGuard();
    expect(allow({ id: 'a', status: 'READY' }, 10_000, ['b', 'c'])).toBe(true);
    for (const id of ['a', 'b', 'c']) expect(allow({ id, status: 'OUT_FOR_DELIVERY' }, 12_900)).toBe(false);
    expect(allow({ id: 'c', status: 'OUT_FOR_DELIVERY' }, 13_100)).toBe(true);
  });

  it('produção: o mais novo em cima, com horário do banco ou do aparelho', () => {
    const times = ['2027-01-01T22:00:00.000Z', '2027-01-01T22:05:00+00:00', '2027-01-01T19:10:00-03:00'];
    expect([...times].sort(newestFirst)).toEqual([times[2], times[1], times[0]]);
  });

  it('chegou pedido novo em cima: o toque desse instante não cai no cartão errado', () => {
    const allow = createTapGuard();
    allow.moved(10_000);
    expect(allow({ id: 'a', status: 'PREPARING' }, 10_300)).toBe(false);
    expect(allow({ id: 'a', status: 'PREPARING' }, 10_800)).toBe(true);
  });

  it('pedido sem pagamento confirmado não vai para a produção', () => {
    expect(orderStage('AWAITING_PAYMENT')).toBe('awaiting');
  });

  it('mesa fica na produção enquanto faltar algum item, da cozinha ou do bar', () => {
    const now = Date.parse('2026-12-21T23:00:00Z');
    const old = '2026-12-21T21:00:00Z';
    expect(isOnBoardProduction({ sector: 'BAR', status: 'RECEIVED', created_at: old }, false, now)).toBe(true);
    // No Sanduba só sai quando a equipe marca, mesmo com a conta pedida
    expect(isOnBoardProduction({ sector: 'KITCHEN', status: 'IN_PREPARATION', created_at: old }, true, now)).toBe(true);
    expect(isOnBoardProduction({ sector: 'KITCHEN', status: 'READY', created_at: old }, false, now)).toBe(false);
  });

  it('prazo: em dia, perto de vencer e atrasado', () => {
    const start = '2026-12-21T23:00:00Z';
    const at = (min: number) => new Date(start).getTime() + min * 60000;
    expect(deadline(start, 40, at(10))).toEqual({ percent: 25, level: 'ok', text: 'Faltam 30 min' });
    expect(deadline(start, 40, at(32)).level).toBe('soon');
    expect(deadline(start, 40, at(45))).toEqual({ percent: 100, level: 'late', text: 'Atrasado 5 min' });
  });
});
