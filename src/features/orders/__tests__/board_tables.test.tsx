import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const brand = vi.hoisted(() => ({ id: 'pontox' }));
vi.mock('../../../lib/brand', async (original) => {
  const mod = await original<typeof import('../../../lib/brand')>();
  return { ...mod, BRAND: new Proxy(mod.BRAND, { get: (target, key) => (key === 'id' ? brand.id : Reflect.get(target, key)) }) };
});

const { FeedbackProvider } = await import('../../../components/ui/FeedbackProvider');
const { useTableStore } = await import('../../../stores/useTableStore');
const { useStaffNames } = await import('../../../lib/staffNames');
const { computeDashboard } = await import('../../admin/dashboardMetrics');
const { OrdersBoard, fillHeight } = await import('../OrdersBoard');
const { byTableNeed, servedByBill, withAdditions } = await import('../orderBoard');

const now = Date.now();
const at = new Date(now - 5 * 60000).toISOString();
const now2 = new Date(now - 60000).toISOString();
const tab = (n: number, extra = {}) => ({ id: `tab-${n}`, table_id: `t-${n}`, status: 'OPEN', opened_at: at, customer_name: `Mesa ${n}`, ...extra }) as never;

/** Mesa 1 com pedido na cozinha, mesa 2 já servida, mesa 3 aberta sem pedido. */
function board(second = {}, more: { orders?: object[]; items?: object[]; first?: object; deliveries?: object[] } = {}) {
  useTableStore.setState({
    tables: [1, 2, 3].map((number) => ({ id: `t-${number}`, number, status: 'OCUPADA' })) as never,
    orders: [...[1, 2].map((n) => ({ id: `o-${n}`, order_number: n, tab_id: `tab-${n}`, created_at: at })), ...(more.orders ?? [])] as never,
    orderItems: [
      { id: 'i-1', order_id: 'o-1', product_name: 'Esfirra', quantity: 1, sector: brand.id === 'pontox' ? 'KITCHEN' : 'GRILL', status: 'RECEIVED', created_at: at },
      { id: 'i-2', order_id: 'o-2', product_name: 'Suco', quantity: 1, sector: 'KITCHEN', status: 'DELIVERED', created_at: at },
      ...(more.items ?? []),
    ] as never,
  });
  // No servidor o zustand entrega o estado inicial: aponta para o atual
  Object.assign(useTableStore.getInitialState(), useTableStore.getState());
  const html = renderToStaticMarkup(<FeedbackProvider><OrdersBoard now={now} openTabs={[tab(1, more.first), tab(2, second), tab(3)]} tabInfo={() => ({ ready: 0 })} activeDeliveries={(more.deliveries ?? []) as never} /></FeedbackProvider>);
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

  it('Sanduba: um cartão por mesa; o que pedir depois entra nele, marcado; Mesas não repete os itens', () => {
    brand.id = 'pontox';
    const b = board({}, {
      orders: [{ id: 'o-9', order_number: 9, tab_id: 'tab-1', created_at: now2 }],
      items: [{ id: 'i-9', order_id: 'o-9', product_name: 'Batata', quantity: 1, sector: 'KITCHEN', status: 'RECEIVED', created_at: now2 }],
    });
    expect(b.production.split('<li ').length - 1).toBe(1);
    expect(b.production).toMatch(/Esfirra[\s\S]*Acrescentado às[\s\S]*Batata/);
    expect(b.production.split('Pronto para servir').length - 1).toBe(1);
    expect(b.tables.split('<li ').length - 1).toBe(3);
    expect(b.tables).not.toMatch(/Esfirra|Batata|Suco/);
  });

  it('produção: no Sanduba o mais novo em cima e a mesa que pede de novo volta ao topo; na Sabor da Carne o mais antigo em cima', () => {
    const delivery = (n: number, min: number) => ({ id: `d-${n}`, order_number: n, order_type: 'DELIVERY', status: 'PREPARING', customer_name: `Cliente ${n}`, address_street: 'Rua A', address_number: '1', payment_method: 'PIX', total: 10, items: [], created_at: new Date(now - min * 60000).toISOString() });
    const deliveries = [delivery(71, 9), delivery(72, 3)];
    const order = (html: string) => [...html.matchAll(/>(?:Pedido )?(#7[12]|Mesa 01)</g)].map((m) => m[1]);
    brand.id = 'pontox';
    expect(order(board({}, { deliveries }).production)).toEqual(['#72', 'Mesa 01', '#71']);
    const again = { orders: [{ id: 'o-9', order_number: 9, tab_id: 'tab-1', created_at: now2 }], items: [{ id: 'i-9', order_id: 'o-9', product_name: 'Batata', quantity: 1, sector: 'KITCHEN', status: 'RECEIVED', created_at: now2 }] };
    expect(order(board({}, { deliveries, ...again }).production)).toEqual(['Mesa 01', '#72', '#71']);
    brand.id = 'sabor';
    expect(order(board({}, { deliveries }).production)).toEqual(['#71', 'Mesa 01', '#72']);
  });

  it('acréscimo: segue a ordem de envio, marca só o primeiro item e ignora envio cancelado', () => {
    const orders = [{ id: 'b', created_at: '2026-12-28T21:05:00Z' }, { id: 'a', created_at: '2026-12-28T21:00:00Z' }, { id: 'x', created_at: '2026-12-28T20:00:00Z' }];
    const items = [{ id: 1, order_id: 'b', status: 'RECEIVED' as const }, { id: 2, order_id: 'b', status: 'RECEIVED' as const }, { id: 3, order_id: 'a', status: 'RECEIVED' as const }, { id: 4, order_id: 'x', status: 'CANCELLED' as const }];
    const pending = items.filter((i) => i.status !== 'CANCELLED');
    expect(withAdditions(orders, items, pending).map((i) => [i.id, i.addedAt])).toEqual([[3, undefined], [1, '2026-12-28T21:05:00Z'], [2, undefined]]);
    // O começo já foi servido: o que falta continua marcado como acréscimo
    expect(withAdditions(orders, items, pending.filter((i) => i.order_id === 'b'))[0]?.addedAt).toBe('2026-12-28T21:05:00Z');
  });

  it('Sanduba: pediu a conta, o que já foi servido sai da produção; o que pedir depois entra', () => {
    brand.id = 'pontox';
    const asked = new Date(now - 2 * 60000).toISOString();
    expect(board({}, { first: { bill_requested_at: asked } }).production).not.toContain('Esfirra');
    const b = board({}, {
      first: { bill_requested_at: asked },
      orders: [{ id: 'o-9', order_number: 9, tab_id: 'tab-1', created_at: now2 }],
      items: [{ id: 'i-9', order_id: 'o-9', product_name: 'Batata', quantity: 1, sector: 'KITCHEN', status: 'RECEIVED', created_at: now2 }],
    });
    expect(b.production).toContain('Batata');
    expect(b.production).not.toContain('Esfirra');
    // Horário do banco (+00:00) e do aparelho (Z) valem igual; sem horário, vale a situação da mesa
    expect(servedByBill({ created_at: '2026-12-28T22:00:00+00:00' }, { bill_requested_at: '2026-12-28T22:00:01.000Z' }, false)).toBe(true);
    expect(servedByBill({ created_at: '2026-12-28T22:00:05+00:00' }, { bill_requested_at: '2026-12-28T22:00:01.000Z' }, true)).toBe(false);
    expect(servedByBill({ created_at: at }, {}, true)).toBe(true);
    expect(servedByBill({ created_at: at }, {}, false)).toBe(false);
  });

  it('Sanduba: em Mesas, quem precisa de alguém fica em cima; o resto por número', () => {
    const rows = [{ need: 'preparing', number: 3 }, { need: 'none', number: 1 }, { need: 'ready', number: 9 }, { need: 'bill', number: 7 }, { need: 'received', number: 8 }] as const;
    expect([...rows].sort(byTableNeed).map((r) => r.number)).toEqual([8, 7, 9, 1, 3]);
  });

  it('garçom marcou que recebeu: não continua "Conta pedida"', () => {
    brand.id = 'pontox';
    useStaffNames.setState({ names: { 'g-1': 'Laice Souza' }, loadedAt: now });
    Object.assign(useStaffNames.getInitialState(), useStaffNames.getState());
    const b = board({ payment_received_by: 'g-1', payment_received_method: 'PIX' });
    expect(b.tables).toContain('Laice recebeu · PIX');
    expect(b.tables).toContain('Conferir e encerrar');
  });

  it('aviso do topo separa quem pediu a conta de quem já pagou ao garçom', () => {
    const alerts = (id: string) => {
      brand.id = id;
      const open = (n: number, extra = {}) => ({ id: `tab-${n}`, table_id: `t-${n}`, shift_id: 's1', status: 'OPEN', opened_at: at, subtotal: 18, service_fee: 0, discount: 0, total: 18, people_count: 1, ...extra });
      const d = computeDashboard({ shiftId: 's1', tables: [1, 2].map((number) => ({ id: `t-${number}`, number, status: 'AGUARDANDO_CONTA', active: true })), tabs: [open(1, { payment_received_by: 'g-1' }), open(2)], orders: [], orderItems: [], payments: [], deliveryOrders: [], stockMovements: [], jobs: [], printerMonitored: false, now } as never);
      return d.alerts.filter((a) => a.target === 'cashier').map((a) => a.text);
    };
    expect(alerts('pontox')).toEqual(['Mesa 01: garçom já recebeu, falta encerrar', 'Mesa 02 pediu a conta']);
    expect(alerts('sabor')).toEqual(['Mesa 01, Mesa 02 pediram a conta']);
  });

  it('Sanduba não avisa "itens prontos esperando o garçom" (pedido do dono); a Sabor da Carne segue avisando', () => {
    const ids = (id: string) => {
      brand.id = id;
      const old = new Date(now - 9 * 60000).toISOString();
      return computeDashboard({ shiftId: 's1', tables: [], tabs: [], orders: [], orderItems: [{ id: 'i', order_id: 'o', shift_id: 's1', product_id: 'p', product_name: 'Texas', unit_price: 10, quantity: 4, status: 'READY', sector: 'GRILL', created_at: old, prepared_at: old, updated_at: old }], payments: [], deliveryOrders: [], stockMovements: [], jobs: [], printerMonitored: false, now } as never).alerts.map((a) => a.id);
    };
    expect(ids('pontox')).not.toContain('ready');
    expect(ids('sabor')).toContain('ready');
  });

  it('Sanduba: as colunas vão até o fim da tela, e em janela baixa não encolhem demais', () => {
    expect(fillHeight(1080, 205)).toBe(865);
    expect(fillHeight(768, 204.6)).toBe(553);
    expect(fillHeight(500, 205)).toBe(416);
  });

  it('o cartão do Sanduba conta os minutos desde o pedido, sem "Faltam"; o da Sabor da Carne segue com o prazo', () => {
    brand.id = 'pontox';
    const html = board().production;
    expect(html).toContain('>5 min<');
    expect(html).not.toContain('Faltam');
    brand.id = 'sabor';
    expect(board().production).toContain('Faltam');
  });

  it('Sabor da Carne não muda: cada mesa em uma coluna só', () => {
    brand.id = 'sabor';
    const b = board();
    expect(b.mesas(b.production)).toEqual([1]);
    expect(b.mesas(b.tables)).toEqual([2, 3]);
  });
});
