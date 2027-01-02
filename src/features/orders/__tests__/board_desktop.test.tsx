import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/brand', async (original) => {
  const mod = await original<typeof import('../../../lib/brand')>();
  return { ...mod, BRAND: { ...mod.BRAND, id: 'pontox' } };
});
// Tela de computador
vi.mock('../cardRows', async (original) => ({ ...(await original<typeof import('../cardRows')>()), useMinWidth: () => true }));

const { FeedbackProvider } = await import('../../../components/ui/FeedbackProvider');
const { useTableStore } = await import('../../../stores/useTableStore');
const { OrdersBoard } = await import('../OrdersBoard');

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60000).toISOString();

describe('Visão geral do Sanduba no computador', () => {
  const delivery = (n: number, min: number, extra = {}) => ({ id: `d-${n}`, order_number: n, order_type: 'DELIVERY', status: 'PREPARING', customer_name: `Cliente ${n}`, address_street: 'Rua A', address_number: '1', payment_method: 'PIX', total: 10, items: [{ id: `i-${n}`, product_name: 'Texas', quantity: 1 }], created_at: ago(min), ...extra });
  useTableStore.setState({ tables: [{ id: 't-3', number: 3, status: 'AGUARDANDO_CONTA' }, { id: 't-901', number: 901, status: 'OCUPADA' }] as never, orders: [], orderItems: [] });
  Object.assign(useTableStore.getInitialState(), useTableStore.getState());
  const tabs = [{ id: 'a', table_id: 't-3', status: 'OPEN', opened_at: ago(5), customer_name: null }, { id: 'b', table_id: 't-901', status: 'OPEN', opened_at: ago(5), customer_name: 'Fulana' }];
  const html = renderToStaticMarkup(<FeedbackProvider><OrdersBoard now={now} openTabs={tabs as never} tabInfo={() => ({ ready: 0 })} activeDeliveries={[delivery(1, 2), delivery(2, 4), delivery(3, 300), delivery(4, 30, { status: 'READY', ready_at: ago(3) })] as never} /></FeedbackProvider>);
  const column = (name: string) => html.split('<section ').find((part) => part.startsWith(`aria-label="${name}"`)) ?? '';

  it('produção em duas fileiras, sem repetir pedido, e o aviso de atraso no cabeçalho', () => {
    const production = column('Em produção');
    expect(production.split('<ul').length - 1).toBe(2);
    expect([...production.matchAll(/>(#\d)</g)].map((m) => m[1]).sort()).toEqual(['#1', '#2', '#3']);
    expect(production).toContain('1 atrasado');
    expect(production.split('data-late=').length - 1).toBe(1);
  });

  it('os botões de entrega ficam dentro do cabeçalho, uma vez só', () => {
    const ready = column('Prontos para entrega');
    expect(ready.slice(0, ready.indexOf('</header>'))).toContain('Marcar prontos');
    expect(ready.split('Marcar prontos').length - 1).toBe(1);
  });

  it('mesa em quadradinho: número, situação e nome completo para leitor de tela; consumo local mostra o cliente', () => {
    const tables = column('Mesas');
    expect(tables).toContain('aria-label="Mesa 03, Conta pedida"');
    expect(tables).toContain('>03<');
    expect(tables).toContain('Fulana');
  });
});
