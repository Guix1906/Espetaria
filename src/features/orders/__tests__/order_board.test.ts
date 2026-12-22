import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/brand', () => ({ BRAND: { id: 'pontox', name: 'Sanduba do Del' } }));

const { deadline, orderStage, sendLabel, tabStage } = await import('../orderBoard');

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

  it('pedido sem pagamento confirmado não vai para a produção', () => {
    expect(orderStage('AWAITING_PAYMENT')).toBe('awaiting');
  });

  it('mesa fica na produção enquanto faltar algum item, da cozinha ou do bar', () => {
    expect(tabStage([{ sector: 'KITCHEN', status: 'READY' }, { sector: 'BAR', status: 'RECEIVED' }])).toBe('production');
    expect(tabStage([{ sector: 'KITCHEN', status: 'READY' }, { sector: 'BAR', status: 'DELIVERED' }])).toBe('tables');
    expect(tabStage([])).toBe('tables');
  });

  it('prazo: em dia, perto de vencer e atrasado', () => {
    const start = '2026-12-21T23:00:00Z';
    const at = (min: number) => new Date(start).getTime() + min * 60000;
    expect(deadline(start, 40, at(10))).toEqual({ percent: 25, level: 'ok', text: 'Faltam 30 min' });
    expect(deadline(start, 40, at(32)).level).toBe('soon');
    expect(deadline(start, 40, at(45))).toEqual({ percent: 100, level: 'late', text: 'Atrasado 5 min' });
  });
});
