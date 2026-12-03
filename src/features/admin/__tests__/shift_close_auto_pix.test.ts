import { describe, it, expect } from 'vitest';
import { useTableStore } from '../../../stores/useTableStore';
import type { Payment, Tab } from '../../../types/domain';

const tab = (id: string, total: number, shift = 's1'): Tab =>
  ({ id, shift_id: shift, table_id: `mesa-${id}`, status: 'OPEN', total, subtotal: total, version: 1 } as unknown as Tab);

describe('Fechamento do turno: comandas abertas entram como PIX', () => {
  it('lança o que falta em PIX e encerra só as comandas abertas do turno', async () => {
    const parcial = { id: 'p0', shift_id: 's1', tab_id: 'b', amount: 30, method: 'DINHEIRO', status: 'PAID' } as Payment;
    useTableStore.setState({
      tabs: [tab('a', 50), tab('b', 80), tab('c', 40, 'outro'), { ...tab('d', 20), status: 'CLOSED' } as Tab],
      payments: [parcial],
      tables: [],
      orders: [],
      orderItems: [],
    });

    const res = await useTableStore.getState().settleOpenTabsWithPix('s1', 'user');
    const { tabs, payments } = useTableStore.getState();

    expect(res).toEqual({ closed: 2, failed: [] });
    expect(tabs.find((t) => t.id === 'a')?.status).toBe('CLOSED');
    expect(tabs.find((t) => t.id === 'b')?.status).toBe('CLOSED');
    expect(tabs.find((t) => t.id === 'c')?.status).toBe('OPEN');
    const pix = payments.filter((p) => p.method === 'PIX');
    expect(pix.map((p) => [p.tab_id, p.amount])).toEqual([['a', 50], ['b', 50]]);
  });
});
