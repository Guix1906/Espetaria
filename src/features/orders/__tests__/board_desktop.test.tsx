import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/brand', async (original) => {
  const mod = await original<typeof import('../../../lib/brand')>();
  return { ...mod, BRAND: { ...mod.BRAND, id: 'pontox' } };
});
// Tela de computador
vi.mock('../useMinWidth', () => ({ useMinWidth: () => true }));

const { FeedbackProvider } = await import('../../../components/ui/FeedbackProvider');
const { useTableStore } = await import('../../../stores/useTableStore');
const { OrdersBoard } = await import('../OrdersBoard');
const { readyGroups } = await import('../orderBoard');

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60000).toISOString();

describe('Visão geral do Sanduba no computador', () => {
  const delivery = (n: number, min: number, extra = {}) => ({ id: `d-${n}`, order_number: n, order_type: 'DELIVERY', status: 'PREPARING', customer_name: `Cliente ${n}`, address_street: 'Rua A', address_number: '1', payment_method: 'PIX', total: 10, items: [{ id: `i-${n}`, product_name: 'Texas', quantity: 1 }], created_at: ago(min), ...extra });
  useTableStore.setState({ tables: [{ id: 't-3', number: 3, status: 'AGUARDANDO_CONTA' }, { id: 't-5', number: 5, status: 'OCUPADA' }, { id: 't-901', number: 901, status: 'OCUPADA' }] as never, orders: [{ id: 'o-5', order_number: 5, tab_id: 'c', created_at: ago(5) }, { id: 'o-901', order_number: 6, tab_id: 'b', created_at: ago(4) }] as never, orderItems: ['o-5', 'o-901'].map((order_id) => ({ id: `i${order_id}`, order_id, product_name: 'Esfirra', quantity: 1, sector: 'KITCHEN', status: 'RECEIVED', created_at: ago(5) })) as never });
  Object.assign(useTableStore.getInitialState(), useTableStore.getState());
  const tabs = [{ id: 'a', table_id: 't-3', status: 'OPEN', opened_at: ago(5), customer_name: null }, { id: 'b', table_id: 't-901', status: 'OPEN', opened_at: ago(5), customer_name: 'Fulana' }, { id: 'c', table_id: 't-5', status: 'OPEN', opened_at: ago(5), customer_name: null }];
  const html = renderToStaticMarkup(<FeedbackProvider><OrdersBoard now={now} openTabs={tabs as never} tabInfo={() => ({ ready: 0 })} activeDeliveries={[delivery(1, 2), delivery(2, 4), delivery(3, 300), delivery(4, 30, { status: 'READY', ready_at: ago(3) })] as never} /></FeedbackProvider>);
  const sections = (name: string) => html.split('<section ').filter((part) => part.startsWith(`aria-label="${name}"`));
  const column = (name: string) => sections(name).at(-1) ?? '';

  it('produção: cardápio (com o consumo no local) de um lado, mesas do outro, o mais novo em cima', () => {
    expect(column('Em produção')).toContain('1 atrasado');
    const menu = column('Cardápio');
    const tables = sections('Mesas')[0]!;
    const titles = (part: string) => [...part.matchAll(/text-ink">(#\d|Mesa \d+|Consumo local[^<]*)</g)].map((m) => m[1]!.slice(0, 13));
    expect(titles(menu)).toEqual(['#1', '#2', 'Consumo local', '#3']);
    expect(titles(tables)).toEqual(['Mesa 05']);
    expect(menu.split('data-late=').length - 1).toBe(1);
  });

  it('prontos: quem espera em cima, o mais antigo primeiro; quem saiu embaixo, na ordem da saída', () => {
    const o = (id: string, status: string, ready: number, out?: number) => ({ id, status, created_at: ago(90), ready_at: ago(ready), dispatched_at: out === undefined ? null : ago(out) }) as never;
    const list = [o('rua2', 'OUT_FOR_DELIVERY', 50, 5), o('novo', 'READY', 2), o('rua1', 'OUT_FOR_DELIVERY', 20, 15), o('velho', 'READY', 22), o('agora', 'OUT_FOR_DELIVERY', 60)];
    expect(readyGroups<{ id: string } & Parameters<typeof readyGroups>[0][number]>(list).map((g) => [g.title, g.orders.map((x) => x.id)])).toEqual([['Esperando sair', ['velho', 'novo']], ['Na rua', ['rua1', 'rua2', 'agora']]]);
    expect(readyGroups([])).toEqual([]);
    expect(column('Prontos para entrega')).toContain('Esperando sair');
    expect(column('Prontos para entrega')).not.toContain('Na rua');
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
