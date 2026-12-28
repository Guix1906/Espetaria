import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/brand', async (original) => {
  const mod = await original<typeof import('../../../lib/brand')>();
  return { ...mod, BRAND: { ...mod.BRAND, id: 'pontox' } };
});

const { FeedbackProvider } = await import('../../../components/ui/FeedbackProvider');
const { useTableStore } = await import('../../../stores/useTableStore');
const { billLines } = await import('../tableItems');
const { WaiterOrderPad } = await import('../WaiterOrderPad');

const table = { id: 't-1', number: 1, status: 'OCUPADA', active: true } as never;
const item = (id: string, product_name: string, unit_price: number, quantity = 1, status = 'RECEIVED', at = '2026-12-28T21:52:00Z') =>
  ({ id, order_id: 'o-1', product_name, unit_price, quantity, status, created_at: at, sector: 'KITCHEN' });

function open(items: unknown[], props: { startOnBill?: boolean; dedicated?: boolean }) {
  useTableStore.setState({
    tables: [table],
    tabs: [{ id: 'tab-1', table_id: 't-1', status: 'OPEN', opened_at: '2026-12-28T21:50:00Z', customer_name: 'Mesa 1', people_count: 2, subtotal: 28, service_fee: 0, discount: 0, total: 28 }] as never,
    orders: [{ id: 'o-1', tab_id: 'tab-1', created_at: '2026-12-28T21:52:00Z' }] as never,
    orderItems: items as never,
    payments: [],
  });
  Object.assign(useTableStore.getInitialState(), useTableStore.getState());
  return renderToStaticMarkup(<FeedbackProvider><WaiterOrderPad table={table} onBackToTables={() => {}} {...props} /></FeedbackProvider>);
}

describe('conta da mesa no Sanduba', () => {
  it('soma os itens iguais, na ordem do pedido, e deixa o cancelado de fora', () => {
    const lines = billLines([
      item('b', 'Suco no Copo', 8, 1, 'RECEIVED', '2026-12-28T21:53:00Z'),
      item('a', 'Esfirra de Calabresa', 10),
      item('c', 'Esfirra de Calabresa', 10, 1, 'DELIVERED', '2026-12-28T21:54:00Z'),
      item('d', 'Texas', 30, 1, 'CANCELLED'),
    ] as never);
    expect(lines.map((l) => [l.quantity, l.name, l.total])).toEqual([[2, 'Esfirra de Calabresa', 20], [1, 'Suco no Copo', 8]]);
  });

  it('mesmo produto com preço diferente fica em outra linha', () => {
    expect(billLines([item('a', 'Pizza', 40), item('b', 'Pizza', 55)] as never)).toHaveLength(2);
  });

  it.each([true, false])('tocar na mesa com itens abre a conta direto (celular: %s)', (dedicated) => {
    const html = open([item('a', 'Esfirra de Calabresa', 10, 2), item('b', 'Suco no Copo', 8)], { startOnBill: true, dedicated });
    expect(html).toContain('aria-label="Conta de Mesa 01"');
    expect(html).toContain('Adicionar itens');
    expect(html).toContain('Voltar às mesas');
    expect(html).toContain('Dividindo por 2');
  });

  it('mesa sem item, ou só com item cancelado, vai para o cardápio', () => {
    expect(open([], { startOnBill: true })).not.toContain('aria-label="Conta de Mesa 01"');
    expect(open([item('a', 'Texas', 30, 1, 'CANCELLED')], { startOnBill: true })).not.toContain('aria-label="Conta de Mesa 01"');
  });

  it('sem o pedido de abrir na conta (recarregou, voltou do "Adicionar itens"), fica no cardápio', () => {
    expect(open([item('a', 'Esfirra de Calabresa', 10)], {})).not.toContain('aria-label="Conta de Mesa 01"');
  });
});
