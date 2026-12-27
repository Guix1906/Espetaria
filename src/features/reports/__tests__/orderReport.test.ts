import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../lib/supabase', () => ({ isSupabaseConfigured: false, supabase: {}, DB_SCHEMA: 'pontox' }));
import { filterOrders, orderCsvRows, orderTotals, rowFromDelivery, rowFromTable, sortOrders, type DeliveryInput, type OrderInput, type ReportItem, type TabInput } from '../orderReport';

const staff = new Map([['g', { name: 'Lucas', role: 'GARCOM' }], ['m', { name: 'Ana', role: 'MASTER' }]]);
const item = (unitPrice: number, quantity = 1, cancelled = false): ReportItem => ({ name: 'Texas', quantity, unitPrice, notes: null, cancelled });
const order = (x: Partial<OrderInput> = {}): OrderInput => ({ id: 'o', tab_id: 't', order_number: 5, status: 'CONFIRMED', notes: null, created_by: 'g', created_at: '2026-12-26T22:00:00Z', source: 'STAFF', ...x });
const tab = (x: Partial<TabInput> = {}): TabInput => ({ id: 't', customer_name: 'Mesa 5', status: 'CLOSED', subtotal: 100, total: 100, notes: null, ...x });
const now = Date.parse('2026-12-26T22:10:00Z');
const dlv = (x: Partial<DeliveryInput> = {}): DeliveryInput => ({ id: 'd', order_number: 1002, order_type: 'DELIVERY', status: 'DELIVERED', customer_name: 'Lara', phone: '99900000001', created_at: '2026-12-26T22:00:00Z', payment_method: 'PIX', total: 57.68, delivery_fee: 5, source: 'CARDAPIO', ...x });
const T5 = { number: 5 }; const LOCAL = { number: 901 };

describe('relatório de pedidos', () => {
  it('origem: garçom, painel, QR da mesa e link do cardápio', () => {
    const origin = (o: Partial<OrderInput>, t: { number: number }) => rowFromTable(order(o), tab(), t, [item(100)], [], staff).origin;
    expect(origin({}, T5)).toBe('GARCOM');
    expect(origin({ created_by: 'm' }, T5)).toBe('PAINEL');
    expect(origin({ source: 'QR', created_by: 'm' }, T5)).toBe('QR');
    expect(origin({ source: 'QR', created_by: 'm' }, LOCAL)).toBe('CARDAPIO');
    expect(origin({ created_by: 'm' }, LOCAL)).toBe('PAINEL');
    expect(rowFromDelivery(dlv(), []).origin).toBe('CARDAPIO');
    expect(rowFromDelivery(dlv({ source: 'PAINEL' }), []).origin).toBe('PAINEL');
  });

  it('status de mesa e de entrega', () => {
    const st = (o: Partial<OrderInput>, t: Partial<TabInput>, items = [item(10)]) => rowFromTable(order(o), tab(t), T5, items, [], staff).state;
    expect([st({}, {}), st({}, { status: 'OPEN' }), st({}, { status: 'CANCELLED' }), st({}, {}, [item(10, 1, true)])]).toEqual(['DONE', 'OPEN', 'CANCELLED', 'CANCELLED']);
    const sd = (x: Partial<DeliveryInput>, at = now) => rowFromDelivery(dlv(x), [], at).state;
    expect([sd({}), sd({ status: 'PREPARING' }), sd({ status: 'AWAITING_PAYMENT' }), sd({ status: 'AWAITING_PAYMENT' }, now + 3_600_000), sd({ status: 'CANCELLED', cancel_reason: 'Pagamento não feito no prazo' }), sd({ status: 'CANCELLED', cancel_reason: 'Desistiu' })])
      .toEqual(['DONE', 'OPEN', 'WAITING', 'EXPIRED', 'EXPIRED', 'CANCELLED']);
  });

  it('desconto da comanda é repartido e a soma dos pedidos bate com o que a mesa pagou', () => {
    const t = tab({ subtotal: 100, total: 90 });
    const a = rowFromTable(order(), t, T5, [item(60), item(20, 1, true)], ['PIX', 'PIX', 'DINHEIRO'], staff);
    const b = rowFromTable(order({ id: 'o2' }), t, T5, [item(40)], [], staff);
    expect([a.value, b.value]).toEqual([54, 36]);
    expect(a.methods).toEqual(['PIX', 'DINHEIRO']);
    expect(a).toMatchObject({ way: 'LOCAL', place: 'Mesa 05', customer: null });
  });

  it('totais: cancelado, vencido e aguardando não entram nas vendas', () => {
    const rows = [rowFromTable(order(), tab(), T5, [item(100)], ['PIX'], staff), rowFromDelivery(dlv(), [], now), rowFromDelivery(dlv({ id: 'r', order_type: 'PICKUP', total: 20, delivery_fee: 0, status: 'READY', source: 'PAINEL' }), [], now),
      rowFromDelivery(dlv({ id: 'x', status: 'CANCELLED' }), [], now), rowFromDelivery(dlv({ id: 'y', status: 'CANCELLED', updated_by: 'PIX_AUTOMATICO' }), [], now), rowFromDelivery(dlv({ id: 'z', status: 'AWAITING_PAYMENT' }), [], now)];
    const t = orderTotals(rows);
    expect(t).toMatchObject({ count: 6, cancelled: 1, expired: 1, value: 177.68, open: 1 });
    expect(t.byWay.map((g) => g.total)).toEqual([100, 57.68, 20]);
    expect(t.byOrigin.map((g) => g.total)).toEqual([100, 20, 57.68, 0]);
    expect(filterOrders(rows, { method: 'PIX', way: 'RETIRADA', state: '', origin: '', search: '' })).toHaveLength(1);
    expect(filterOrders(rows, { method: '', way: '', state: '', origin: '', search: '#5' }).map((r) => r.number)).toEqual([5]);
    expect(filterOrders(rows, { method: '', way: '', state: '', origin: '', search: '90000' })).toHaveLength(5);
    expect(sortOrders(rows, 'value', true)[0]!.value).toBe(100);
  });

  it('planilha: nome que parece fórmula sai como texto; aviso do sistema não vira observação', () => {
    expect(orderCsvRows([rowFromDelivery(dlv({ customer_name: '=1+1' }), [])])[0]![2]).toBe("'=1+1");
    expect(rowFromTable(order({ notes: 'PEDIDO DO CLIENTE (QR DA MESA)' }), tab(), T5, [], [], staff).notes).toBeNull();
  });
});
