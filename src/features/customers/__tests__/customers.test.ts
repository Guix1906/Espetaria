import { describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY, buildCards, type LoyaltyOrder } from '../../loyalty/loyalty';
import { buildCustomers, filterCustomers, safeCell, type CustomerRecord } from '../customers';

const now = new Date('2026-12-21T18:00:00Z');
const rec = (id: string, phone: string | null, legacy_orders: number, last: string | null, name = id): CustomerRecord =>
  ({ id, phone, name, whatsapp: null, legacy_orders, legacy_last_order_on: last });
const order = (phone: string, at: string, extra: Partial<LoyaltyOrder> = {}): LoyaltyOrder =>
  ({ phone, at, subtotal: 40, status: 'DELIVERED', type: 'DELIVERY', customerName: 'Novo', ...extra });

const records = [
  rec('Ana', '99911110001', 12, '2026-12-10'),
  rec('Bia', '99911110002', 3, '2026-01-10'),
  rec('Caio', '99911110003', 0, null),
  rec('SemTelefone', null, 2, '2025-01-01'),
];

describe('clientes', () => {
  it('separa ativos, inativos e quem nunca comprou', () => {
    expect(buildCustomers(records, [], [], now).map((r) => r.group)).toEqual(['ACTIVE', 'INACTIVE', 'POTENTIAL', 'INACTIVE']);
  });

  it('inativo que compra de novo volta a ser ativo e soma os pedidos', () => {
    const orders = [order('+55 (99) 91111-0002', '2026-12-21T01:00:00Z')];
    const bia = buildCustomers(records, orders, buildCards(orders, [], DEFAULT_LOYALTY, now), now)[1]!;
    expect(bia).toMatchObject({ group: 'ACTIVE', legacyOrders: 3, newOrders: 1, orders: 4, name: 'Bia', pointsPending: true });
    expect(bia.card?.purchases).toBe(1);
  });

  it('cliente novo entra pelo pedido; cancelado e não pago não contam', () => {
    const orders = [
      order('99911119999', '2026-12-20T20:00:00Z'),
      order('99911118888', '2026-12-20T20:00:00Z', { status: 'CANCELLED' }),
      order('99911110003', '2026-12-20T20:00:00Z', { status: 'AWAITING_PAYMENT' }),
    ];
    const rows = buildCustomers(records, orders, [], now);
    expect(rows).toHaveLength(5);
    expect(rows[4]).toMatchObject({ name: 'Novo', group: 'ACTIVE', pointsPending: false });
    expect(rows[2]!.group).toBe('POTENTIAL');
  });

  it('filtra sumidos, busca sem acento e por telefone, e ordena', () => {
    const rows = buildCustomers([...records, rec('José', '99911110004', 40, '2026-10-01')], [], [], now);
    expect(filterCustomers(rows, 'AWAY60', '', 'NAME').map((r) => r.name)).toEqual(['Bia', 'José', 'SemTelefone']);
    expect(filterCustomers(rows, 'ALL', 'jose', 'NAME')).toHaveLength(1);
    expect(filterCustomers(rows, 'ALL', '1110001', 'NAME')[0]!.name).toBe('Ana');
    expect(filterCustomers(rows, 'ALL', '', 'ORDERS')[0]!.name).toBe('José');
  });

  it('nome que parece fórmula sai como texto na planilha', () => {
    expect(safeCell('=1+1')).toBe("'=1+1");
    expect(safeCell('Ana')).toBe('Ana');
  });
});
