import { beforeEach, describe, expect, it } from 'vitest';
import { useTableStore } from '../../../stores/useTableStore';

const now = '2026-12-28T20:00:00.000Z';
const tab = (id: string, table: string, extra = {}) => ({ id, table_id: table, shift_id: 's', status: 'OPEN', customer_name: id, subtotal: 30, service_fee: 0, discount: 0, total: 30, bill_requested_by: 'g', bill_requested_at: now, version: 1, ...extra });
const item = (id: string, order: string, status = 'RECEIVED') => ({ id, order_id: order, product_id: 'p', product_name: 'Item', quantity: 1, unit_price: 15, status });

describe('cancelar todos os pedidos e deixar a mesa aberta', () => {
  beforeEach(() => {
    useTableStore.setState({
      tables: [{ id: 'm1', number: 1, status: 'AGUARDANDO_CONTA' }, { id: 'm2', number: 2, status: 'OCUPADA' }],
      tabs: [tab('t1', 'm1'), tab('t2', 'm2')],
      orders: [{ id: 'o1', tab_id: 't1' }, { id: 'o2', tab_id: 't1' }, { id: 'o3', tab_id: 't2' }],
      orderItems: [item('i1', 'o1'), item('i2', 'o2', 'READY'), item('i3', 'o3')],
      payments: [],
    } as never);
  });

  it('cancela os itens de todos os pedidos, zera a conta e a mesa segue ocupada', () => {
    useTableStore.getState().cancelTabItems('t1', 'Cliente desistiu', 'eu');
    const s = useTableStore.getState();
    expect(s.orderItems.map((i) => i.status)).toEqual(['CANCELLED', 'CANCELLED', 'RECEIVED']);
    expect(s.tabs[0]).toMatchObject({ status: 'OPEN', total: 0, bill_requested_at: null });
    expect(s.tables.map((t) => t.status)).toEqual(['OCUPADA', 'OCUPADA']);
    expect(s.tabs[1]?.total).toBe(30);
  });

  it('com pagamento lançado não deixa: ficaria dinheiro sem item', () => {
    useTableStore.setState({ payments: [{ id: 'p1', tab_id: 't1', status: 'PAID', amount: 10 }] } as never);
    expect(() => useTableStore.getState().cancelTabItems('t1', 'x', 'eu')).toThrow('já tem pagamento');
    expect(useTableStore.getState().orderItems[0]?.status).toBe('RECEIVED');
  });

  it('mesa já encerrada não muda', () => {
    useTableStore.setState({ tabs: [tab('t1', 'm1', { status: 'CLOSED' })] } as never);
    expect(() => useTableStore.getState().cancelTabItems('t1', 'x', 'eu')).toThrow('já foi encerrada');
  });
});
