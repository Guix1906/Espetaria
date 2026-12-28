import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const brand = vi.hoisted(() => ({ id: 'pontox' }));
vi.mock('../../../lib/brand', async (original) => {
  const mod = await original<typeof import('../../../lib/brand')>();
  return { ...mod, BRAND: new Proxy(mod.BRAND, { get: (target, key) => (key === 'id' ? brand.id : Reflect.get(target, key)) }) };
});

const { FeedbackProvider } = await import('../../../components/ui/FeedbackProvider');
const { useTableStore } = await import('../../../stores/useTableStore');
const { OrdersBoard } = await import('../OrdersBoard');

const now = Date.now();
const at = new Date(now - 5 * 60000).toISOString();
const tab = (n: number) => ({ id: `tab-${n}`, table_id: `t-${n}`, status: 'OPEN', opened_at: at, customer_name: `Mesa ${n}` }) as never;

/** Mesa 1 com pedido na cozinha, mesa 2 já servida, mesa 3 aberta sem pedido. */
function board() {
  useTableStore.setState({
    tables: [1, 2, 3].map((number) => ({ id: `t-${number}`, number, status: 'OCUPADA' })) as never,
    orders: [1, 2].map((n) => ({ id: `o-${n}`, tab_id: `tab-${n}`, created_at: at })) as never,
    orderItems: [
      { id: 'i-1', order_id: 'o-1', product_name: 'Esfirra', quantity: 1, sector: brand.id === 'pontox' ? 'KITCHEN' : 'GRILL', status: 'RECEIVED', created_at: at },
      { id: 'i-2', order_id: 'o-2', product_name: 'Suco', quantity: 1, sector: 'KITCHEN', status: 'DELIVERED', created_at: at },
    ] as never,
  });
  // No servidor o zustand entrega o estado inicial: aponta para o atual
  Object.assign(useTableStore.getInitialState(), useTableStore.getState());
  const html = renderToStaticMarkup(<FeedbackProvider><OrdersBoard now={now} openTabs={[tab(1), tab(2), tab(3)]} tabInfo={() => ({ ready: 0 })} activeDeliveries={[]} /></FeedbackProvider>);
  const column = (name: string) => html.split('<section ').find((part) => part.startsWith(`aria-label="${name}"`)) ?? '';
  const mesas = (part: string) => [...part.matchAll(/Mesa 0?(\d)</g)].map((m) => Number(m[1]));
  return { production: column('Em produção'), tables: column('Mesas'), mesas: (part: string) => [...new Set(mesas(part))] };
}

describe('coluna Mesas do quadro', () => {
  it('Sanduba: mostra toda mesa aberta, e a que está em preparo continua na produção', () => {
    brand.id = 'pontox';
    const b = board();
    expect(b.mesas(b.production)).toEqual([1]);
    expect(b.mesas(b.tables)).toEqual([1, 2, 3]);
    expect(b.tables).toContain('Em preparo');
    // O botão fica só na produção
    expect(b.production).toContain('Pronto para servir');
    expect(b.tables).not.toContain('Pronto para servir');
  });

  it('Sabor da Carne não muda: cada mesa em uma coluna só', () => {
    brand.id = 'sabor';
    const b = board();
    expect(b.mesas(b.production)).toEqual([1]);
    expect(b.mesas(b.tables)).toEqual([2, 3]);
  });
});
