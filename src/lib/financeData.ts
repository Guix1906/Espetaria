import { supabase, isSupabaseConfigured } from './supabase';
import { BRAND } from './brand';
import { generateId } from './utils';
import { useTableStore } from '../stores/useTableStore';
import { useDeliveryStore } from '../stores/useDeliveryStore';
import { useStockStore } from '../stores/useStockStore';
import { useShiftStore } from '../stores/useShiftStore';
import { useAuthStore } from '../stores/useAuthStore';
import { loadProductCosts } from './productCosts';

// ============================================================================
// Financeiro e relatórios. As vendas vêm direto de payments (salão) e
// delivery_orders (delivery); contas a pagar/receber vêm de finance_entries.
// ============================================================================

export type FinanceKind = 'PAGAR' | 'RECEBER';

export interface FinanceEntry {
  id: string;
  kind: FinanceKind;
  description: string;
  category: string;
  amount: number;
  due_date: string;          // AAAA-MM-DD
  paid_at: string | null;
  payment_method: string | null;
  supplier: string | null;
  notes: string | null;
  created_at: string;
  /** Turno em que o dinheiro entrou/saiu da gaveta do caixa (só lançamentos em dinheiro). */
  shift_id?: string | null;
}

export interface SaleRecord { id: string; at: string; amount: number; method: string; channel: 'SALAO' | 'DELIVERY' }
export interface ItemRecord { at: string; product_id: string | null; product_name: string; quantity: number; total: number; sector: string; cancelled: boolean; channel: 'SALAO' | 'DELIVERY'; waiter_id: string | null }
export interface DeliveryRecord { at: string; total: number; fee: number; neighborhood: string; status: string; paid: boolean; method: string }
export interface LossRecord { at: string; product_name: string; quantity: number; type: string; reason: string | null }
export interface ShiftRecord { id: string; name: string; opened_at: string; closed_at: string | null; cash_start: number; cash_end: number | null; status: string }
/** Mesa fechada com pagamento válido. total = valor efetivamente pago (estornos não contam). */
export interface TabRecord { closed_at: string; total: number; people: number; discount: number; service_fee: number }

export interface FinanceDataset {
  from: string;
  to: string;
  sales: SaleRecord[];
  items: ItemRecord[];
  deliveries: DeliveryRecord[];
  losses: LossRecord[];
  shifts: ShiftRecord[];
  tabs: TabRecord[];
  entries: FinanceEntry[];
  /** Contas em aberto que vencem DEPOIS do período. Ficam à parte para não mexer no fluxo nem no lucro do período. */
  upcoming?: FinanceEntry[];
  /** Taxa do Mercado Pago em cada pagamento online do período. fee null = pagamento sem a taxa gravada (anterior a 27/12). */
  onlineFees?: { at: string; total: number; fee: number | null }[];
  openTabsTotal: number;
  staff: Record<string, string>;
  /** Custo por produto (product_costs, migração 00036). */
  productCosts?: Record<string, number>;
  /** false quando a migração 00036 ainda não rodou (custos indisponíveis). */
  costsAvailable?: boolean;
  /** Pagamentos dos entregadores calculados no período. */
  driverPayouts?: { at: string; total: number }[];
  /** Mesas em que o garçom marcou "Recebi o pagamento" (00077). Vazio sem a migração. */
  waiterReceipts?: WaiterReceiptRecord[];
}

export interface WaiterReceiptRecord { at: string; waiter_id: string; method: string | null; amount: number; closed: boolean }

/** Soma por garçom do que ele disse ter recebido (mesas), maior primeiro. */
export function summarizeWaiterReceipts(receipts: WaiterReceiptRecord[], staff: Record<string, string>) {
  const map = new Map<string, { tables: number; total: number; byMethod: Record<string, number>; open: number }>();
  for (const r of receipts) {
    const name = staff[r.waiter_id] || 'Não identificado';
    const row = map.get(name) ?? { tables: 0, total: 0, byMethod: {}, open: 0 };
    row.tables += 1;
    row.total = Math.round((row.total + r.amount) * 100) / 100;
    const method = r.method ?? 'OUTROS';
    row.byMethod[method] = Math.round(((row.byMethod[method] ?? 0) + r.amount) * 100) / 100;
    if (!r.closed) row.open += 1;
    map.set(name, row);
  }
  return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
}

/** Contas em aberto de um tipo, olhando para a frente: vencidas, próximos 7 dias, até o horizonte (30 dias ou o fim do período) e depois. */
export function openBills(data: Pick<FinanceDataset, 'to' | 'entries' | 'upcoming'>, kind: FinanceKind, today = todayISO()) {
  const plus = (days: number) => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() + days); return d.toLocaleDateString('sv-SE'); };
  const horizon = data.to > plus(30) ? data.to : plus(30);
  const all = [...data.entries, ...(data.upcoming ?? [])].filter((e) => e.kind === kind && !e.paid_at);
  return {
    all, horizon,
    due: all.filter((e) => e.due_date <= horizon),
    overdue: all.filter((e) => e.due_date < today),
    soon: all.filter((e) => e.due_date >= today && e.due_date <= plus(7)),
    // Conta repetida por 12 meses não pode virar uma dívida enorme de hoje: o que passa do horizonte é mostrado à parte
    later: all.filter((e) => e.due_date > horizon),
  };
}

/** Dinheiro do dono que sai ou entra no caixa: mexe no saldo, mas não é despesa nem venda. */
export const OWNER_WITHDRAWAL = 'Retirada do dono';
export const OWNER_CONTRIBUTION = 'Aporte do dono';

export const FINANCE_CATEGORIES: Record<FinanceKind, string[]> = {
  PAGAR: ['Carnes e insumos', 'Bebidas', 'Carvão e gás', 'Embalagens', 'Funcionários', 'Aluguel', 'Energia e água', 'Internet e sistemas', 'Impostos', 'Manutenção', 'Marketing', OWNER_WITHDRAWAL, 'Outros'],
  RECEBER: ['Eventos e encomendas', 'Convênios', 'Fiado de cliente', 'Cartão a receber', OWNER_CONTRIBUTION, 'Outros'],
};

/** Categorias que aparecem primeiro no lançamento rápido de entrada/saída. */
export const QUICK_CATEGORIES: Record<FinanceKind, string[]> = {
  PAGAR: ['Carnes e insumos', 'Bebidas', 'Carvão e gás', 'Embalagens', 'Funcionários', 'Manutenção', OWNER_WITHDRAWAL, 'Outros'],
  RECEBER: ['Eventos e encomendas', 'Fiado de cliente', 'Convênios', OWNER_CONTRIBUTION, 'Outros'],
};

/**
 * Dinheiro que entrou ou saiu da gaveta durante o turno (lançado no Financeiro com "Mexeu na gaveta do caixa").
 * Entra no "dinheiro esperado" do fechamento: fundo + vendas em dinheiro + entradas − saídas.
 */
export function drawerMovements(entries: Pick<FinanceEntry, 'kind' | 'amount' | 'paid_at' | 'payment_method' | 'shift_id'>[], shiftId: string) {
  const mine = entries.filter((e) => e.shift_id === shiftId && e.paid_at && e.payment_method === 'DINHEIRO');
  const sum = (kind: FinanceKind) => Math.round(mine.filter((e) => e.kind === kind).reduce((s, e) => s + e.amount, 0) * 100) / 100;
  return { in: sum('RECEBER'), out: sum('PAGAR') };
}

/** Lançamentos de dinheiro da gaveta de um turno (fechamento do caixa). */
export async function loadDrawerEntries(shiftId: string): Promise<FinanceEntry[]> {
  if (!isSupabaseConfigured) return loadLocalEntries().filter((e) => e.shift_id === shiftId);
  const { data, error } = await supabase.from('finance_entries').select('*').eq('shift_id', shiftId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((e) => ({ ...(e as FinanceEntry), amount: num(e.amount) }));
}

/** "Hoje" vira o momento atual; outro dia vira meio-dia daquele dia (não cai no dia vizinho por fuso). */
export function paidMomentFor(date: string, now = new Date()) {
  return date === now.toLocaleDateString('sv-SE') ? now.toISOString() : new Date(`${date}T12:00:00`).toISOString();
}

export const METHOD_LABELS: Record<string, string> = {
  DINHEIRO: 'Dinheiro', PIX: 'PIX', DEBITO: 'Débito', CREDITO: 'Crédito', CARTAO_ENTREGA: 'Cartão na entrega', CARTAO_ONLINE: 'Cartão online', OUTROS: 'Outros', BOLETO: 'Boleto', TRANSFERENCIA: 'Transferência',
};

const LOCAL_KEY = 'ponto_finance_entries_v1';

/** Início e fim do período como ISO (fim inclusivo até 23:59:59). */
export function periodBounds(from: string, to: string) {
  return { start: new Date(`${from}T00:00:00`).toISOString(), end: new Date(`${to}T23:59:59.999`).toISOString() };
}

/** O pagamento caiu dentro do período? (compara instantes, não texto: o banco devolve "+00:00", o app "Z"). */
export function paidWithin(period: { from: string; to: string }, paidAt: string | null | undefined) {
  if (!paidAt) return false;
  const t = Date.parse(paidAt);
  return t >= new Date(`${period.from}T00:00:00`).getTime() && t <= new Date(`${period.to}T23:59:59.999`).getTime();
}

export function todayISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso local
}

/** Busca paginada (o Supabase limita 1000 linhas por consulta). */
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < 50; page++) {
    const { data, error } = await build(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const num = (v: unknown) => Number(v ?? 0) || 0;

function loadLocalEntries(): FinanceEntry[] {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '[]') as FinanceEntry[]; } catch { return []; }
}
function saveLocalEntries(entries: FinanceEntry[]) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(entries)); } catch { /* sem armazenamento */ }
}

type DeliveryMoment = { status: string; paid_at?: string | null; delivered_at?: string | null; created_at: string };
/** Quando o dinheiro do delivery entrou: pago (PIX/"Marcar pago") ou entregue (recebido na porta). Igual à Visão geral e ao fechamento do turno. */
const receivedAt = (d: DeliveryMoment): string | null =>
  d.status === 'CANCELLED' ? null : d.paid_at ?? (d.status === 'DELIVERED' ? d.delivered_at ?? d.created_at : null);

/** Só o Sanduba recebe pelo Mercado Pago; na Sabor da Carne a coluna do pagamento online nem existe. */
const HAS_ONLINE_PAYMENT = BRAND.id === 'pontox';

/** Taxa = valor do pedido − líquido informado. Sem o líquido, fica null (e a tela avisa). */
export const onlineFee = (at: string, total: number, net: number | null | undefined) =>
  ({ at, total, fee: net == null || net <= 0 || net > total ? null : Math.round((total - net) * 100) / 100 });

export async function loadFinanceData(from: string, to: string): Promise<FinanceDataset> {
  const { start, end } = periodBounds(from, to);
  if (!isSupabaseConfigured) return { ...loadDemoData(from, to, start, end), productCosts: (await loadProductCosts()).costs, costsAvailable: true };

  type Row = Record<string, unknown>;
  // Tudo que não depende de outra consulta vai junto (cada ida ao banco custa ~0,3 s)
  const [payments, deliveries, items, orders, losses, shifts, tabs, entriesInRange, overdue, upcoming, paidInRange, profiles, openTabs, { costs: productCosts, available: costsAvailable }, payoutsResult] = await Promise.all([
    fetchAll<Row>((a, b) => supabase.from('payments').select('id, amount, method, status, paid_at').gte('paid_at', start).lte('paid_at', end).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('delivery_orders').select(`id, total, delivery_fee, payment_method, status, created_at, paid_at, delivered_at, address_neighborhood${HAS_ONLINE_PAYMENT ? ', pix_provider_id' : ''}`).gte('created_at', start).lte('created_at', end).range(a, b) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>),
    fetchAll<Row>((a, b) => supabase.from('order_items').select('order_id, product_id, product_name, quantity, unit_price, sector, status, created_at').gte('created_at', start).lte('created_at', end).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('orders').select('id, created_by').gte('created_at', start).lte('created_at', end).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('stock_movements').select('product_id, quantity, movement_type, reason, created_at').in('movement_type', ['PERDA', 'DESCARTE', 'CANCELAMENTO_RETORNO']).gte('created_at', start).lte('created_at', end).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('shifts').select('id, name, opened_at, closed_at, cash_drawer_start, cash_drawer_end, status').gte('opened_at', start).lte('opened_at', end).order('opened_at', { ascending: false }).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('tabs').select('id, closed_at, total, people_count, discount, service_fee').eq('status', 'CLOSED').gte('closed_at', start).lte('closed_at', end).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('finance_entries').select('*').gte('due_date', from).lte('due_date', to).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('finance_entries').select('*').lt('due_date', from).is('paid_at', null).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('finance_entries').select('*').gt('due_date', to).is('paid_at', null).order('due_date').range(a, b)),
    // Conta com vencimento fora do período, mas paga dentro dele: o dinheiro saiu/entrou no período
    fetchAll<Row>((a, b) => supabase.from('finance_entries').select('*').gte('paid_at', start).lte('paid_at', end).range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('profiles').select('id, name').range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('tabs').select('total').eq('status', 'OPEN').range(a, b)),
    loadProductCosts(),
    supabase.from('driver_payouts').select('created_at, total').gte('created_at', start).lte('created_at', end),
  ]);
  // Sem a migração 00077 a coluna não existe: o relatório segue sem esse quadro
  const receiptsResult = await supabase.from('tabs').select('status, payment_received_by, payment_received_at, payment_received_method, payment_received_amount')
    .not('payment_received_by', 'is', null).gte('payment_received_at', start).lte('payment_received_at', end).limit(5000);
  const waiterReceipts: WaiterReceiptRecord[] = receiptsResult.error ? [] : ((receiptsResult.data ?? []) as Row[]).map((r) => ({
    at: r.payment_received_at as string, waiter_id: r.payment_received_by as string, method: (r.payment_received_method as string) ?? null,
    amount: num(r.payment_received_amount), closed: r.status === 'CLOSED',
  }));

  // Segunda rodada (depende dos ids acima), também em paralelo, em lotes de 200 ids
  const chunks = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ids.slice(i * 200, i * 200 + 200));
  const online = deliveries.filter((d) => d.pix_provider_id && d.paid_at && receivedAt(d as DeliveryMoment));
  const [itemChunks, paymentChunks, feeChunks] = await Promise.all([
    // Itens do delivery (ligados aos pedidos do período)
    Promise.all(chunks(deliveries.map((d) => d.id as string)).map(async (chunk) => {
      const { data, error } = await supabase.from('delivery_order_items').select('delivery_order_id, product_id, product_name, quantity, unit_price, sector').in('delivery_order_id', chunk);
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    })),
    // Pagamentos válidos das mesas fechadas: estorno tira a mesa do ticket médio
    Promise.all(chunks(tabs.map((t) => t.id as string)).map(async (chunk) => {
      const { data, error } = await supabase.from('payments').select('tab_id, amount').eq('status', 'PAID').in('tab_id', chunk);
      if (error) throw new Error(error.message);
      return data ?? [];
    })),
    // Valor líquido que o Mercado Pago informou de cada pagamento online
    Promise.all(chunks(online.map((d) => d.id as string)).map(async (chunk) => {
      const { data, error } = await supabase.from('audit_logs').select('entity_id, new_data').eq('action', 'PAGAMENTO_ONLINE_DETALHE').in('entity_id', chunk);
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    })),
  ]);
  const deliveryItems = itemChunks.flat();
  const paidByTab = new Map<string, number>();
  paymentChunks.flat().forEach((p) => paidByTab.set(p.tab_id as string, (paidByTab.get(p.tab_id as string) ?? 0) + num(p.amount)));
  const netOf = new Map(feeChunks.flat().map((l) => { const n = (l.new_data ?? {}) as { provider_id?: string; net?: number | null }; return [`${l.entity_id}|${n.provider_id}`, n.net ?? null] as const; }));
  const deliveryById = new Map(deliveries.map((d) => [d.id as string, d]));
  const waiterByOrder = new Map(orders.map((o) => [o.id as string, (o.created_by as string) ?? null]));
  const productName = new Map(useStockStore.getState().products.map((p) => [p.id, p.name]));

  return {
    from, to,
    sales: [
      ...payments.filter((p) => p.status === 'PAID').map((p) => ({ id: p.id as string, at: p.paid_at as string, amount: num(p.amount), method: String(p.method), channel: 'SALAO' as const })),
      ...deliveries.filter((d) => receivedAt(d as DeliveryMoment)).map((d) => ({ id: d.id as string, at: receivedAt(d as DeliveryMoment)!, amount: num(d.total), method: String(d.payment_method), channel: 'DELIVERY' as const })),
    ],
    items: [
      ...items.map((i) => ({ at: i.created_at as string, product_id: (i.product_id as string) ?? null, product_name: String(i.product_name), quantity: num(i.quantity), total: num(i.unit_price) * num(i.quantity), sector: String(i.sector), cancelled: i.status === 'CANCELLED', channel: 'SALAO' as const, waiter_id: waiterByOrder.get(i.order_id as string) ?? null })),
      ...deliveryItems.map((i) => { const d = deliveryById.get(i.delivery_order_id as string); return { at: (d?.created_at as string) ?? start, product_id: (i.product_id as string) ?? null, product_name: String(i.product_name), quantity: num(i.quantity), total: num(i.unit_price) * num(i.quantity), sector: String(i.sector), cancelled: d?.status === 'CANCELLED', channel: 'DELIVERY' as const, waiter_id: null }; }),
    ],
    deliveries: deliveries.map((d) => ({ at: d.created_at as string, total: num(d.total), fee: num(d.delivery_fee), neighborhood: String(d.address_neighborhood ?? '—'), status: String(d.status), paid: !!receivedAt(d as DeliveryMoment), method: String(d.payment_method) })),
    losses: losses.map((l) => ({ at: l.created_at as string, product_name: productName.get(l.product_id as string) ?? 'Produto', quantity: Math.abs(num(l.quantity)), type: String(l.movement_type), reason: (l.reason as string) ?? null })),
    shifts: shifts.map((s) => ({ id: s.id as string, name: String(s.name), opened_at: s.opened_at as string, closed_at: (s.closed_at as string) ?? null, cash_start: num(s.cash_drawer_start), cash_end: s.cash_drawer_end == null ? null : num(s.cash_drawer_end), status: String(s.status) })),
    tabs: tabs.map((t) => ({ paid: paidByTab.get(t.id as string) ?? 0, t })).filter((x) => x.paid > 0.009)
      .map(({ paid, t }) => ({ closed_at: t.closed_at as string, total: paid, people: num(t.people_count), discount: num(t.discount), service_fee: num(t.service_fee) })),
    entries: [...new Map([...entriesInRange, ...overdue, ...paidInRange].map((e) => [e.id as string, e])).values()].map((e) => ({ ...(e as unknown as FinanceEntry), amount: num(e.amount) })),
    upcoming: upcoming.map((e) => ({ ...(e as unknown as FinanceEntry), amount: num(e.amount) })),
    onlineFees: online.map((d) => onlineFee(receivedAt(d as DeliveryMoment)!, num(d.total), netOf.get(`${d.id}|${d.pix_provider_id}`))),
    openTabsTotal: openTabs.reduce((s, t) => s + num(t.total), 0),
    staff: Object.fromEntries(profiles.map((p) => [p.id as string, String(p.name)])),
    productCosts,
    costsAvailable,
    driverPayouts: (payoutsResult.data ?? []).map((p) => ({ at: p.created_at as string, total: num(p.total) })),
    waiterReceipts,
  };
}

/** Demonstração: usa os dados que estão na memória deste aparelho. */
function loadDemoData(from: string, to: string, start: string, end: string): FinanceDataset {
  const inRange = (at?: string | null) => !!at && at >= start && at <= end;
  const { payments, orderItems, orders, tabs } = useTableStore.getState();
  const { deliveryOrders } = useDeliveryStore.getState();
  const { stockMovements } = useStockStore.getState();
  const { shiftsHistory } = useShiftStore.getState();
  const waiterByOrder = new Map(orders.map((o) => [o.id, o.created_by]));
  const entries = loadLocalEntries().filter((e) => (e.due_date >= from && e.due_date <= to) || (e.due_date < from && !e.paid_at) || inRange(e.paid_at));
  return {
    from, to,
    sales: [
      ...payments.filter((p) => p.status === 'PAID' && inRange(p.paid_at)).map((p) => ({ id: p.id, at: p.paid_at, amount: p.amount, method: p.method, channel: 'SALAO' as const })),
      ...deliveryOrders.filter((d) => inRange(receivedAt(d))).map((d) => ({ id: d.id, at: receivedAt(d)!, amount: d.total, method: d.payment_method, channel: 'DELIVERY' as const })),
    ],
    items: [
      ...orderItems.filter((i) => inRange(i.created_at)).map((i) => ({ at: i.created_at, product_id: i.product_id, product_name: i.product_name, quantity: i.quantity, total: i.unit_price * i.quantity, sector: i.sector, cancelled: i.status === 'CANCELLED', channel: 'SALAO' as const, waiter_id: waiterByOrder.get(i.order_id) ?? null })),
      ...deliveryOrders.filter((d) => inRange(d.created_at)).flatMap((d) => (d.items ?? []).map((i) => ({ at: d.created_at, product_id: i.product_id, product_name: i.product_name, quantity: i.quantity, total: i.unit_price * i.quantity, sector: i.sector, cancelled: d.status === 'CANCELLED', channel: 'DELIVERY' as const, waiter_id: null }))),
    ],
    deliveries: deliveryOrders.filter((d) => inRange(d.created_at)).map((d) => ({ at: d.created_at, total: d.total, fee: d.delivery_fee, neighborhood: d.address_neighborhood, status: d.status, paid: !!receivedAt(d), method: d.payment_method })),
    losses: stockMovements.filter((m) => ['PERDA', 'DESCARTE', 'CANCELAMENTO_RETORNO'].includes(m.movement_type) && inRange(m.created_at)).map((m) => ({ at: m.created_at, product_name: m.product_name ?? 'Produto', quantity: Math.abs(m.quantity), type: m.movement_type, reason: m.reason ?? null })),
    shifts: shiftsHistory.filter((s) => inRange(s.opened_at)).map((s) => ({ id: s.id, name: s.name, opened_at: s.opened_at, closed_at: s.closed_at, cash_start: s.cash_drawer_start, cash_end: s.cash_drawer_end, status: s.status })),
    tabs: tabs.filter((t) => t.status === 'CLOSED' && inRange(t.closed_at))
      .map((t) => ({ t, paid: payments.filter((p) => p.tab_id === t.id && p.status === 'PAID').reduce((s, p) => s + p.amount, 0) }))
      .filter((x) => x.paid > 0.009)
      .map(({ t, paid }) => ({ closed_at: t.closed_at!, total: paid, people: t.people_count, discount: t.discount, service_fee: t.service_fee })),
    entries,
    upcoming: loadLocalEntries().filter((e) => !e.paid_at && e.due_date > to),
    onlineFees: deliveryOrders.filter((d) => (d as { pix_provider_id?: string }).pix_provider_id && d.paid_at && inRange(receivedAt(d))).map((d) => onlineFee(receivedAt(d)!, d.total, (d as { demo_online?: { net?: number } }).demo_online?.net)),
    openTabsTotal: tabs.filter((t) => t.status === 'OPEN').reduce((s, t) => s + t.total, 0),
    staff: Object.fromEntries(useAuthStore.getState().availableProfiles.map((p) => [p.id, p.name])),
    waiterReceipts: tabs.filter((t) => t.payment_received_by && inRange(t.payment_received_at)).map((t) => ({
      at: t.payment_received_at!, waiter_id: t.payment_received_by!, method: t.payment_received_method ?? null,
      amount: Number(t.payment_received_amount ?? 0), closed: t.status === 'CLOSED',
    })),
  };
}

// ---------------------------------------------------------------- lançamentos

export type FinanceEntryInput = Omit<FinanceEntry, 'id' | 'created_at'>;

export const financeEntriesApi = {
  /**
   * Cria ou edita. `previous` = como o lançamento estava (na edição), para saber se a baixa mudou.
   * A RPC save_finance_entry não grava a baixa: ela é feita em seguida por set_finance_paid (auditoria)
   * e a data exata do pagamento/turno é gravada direto na tabela (RLS: Master e Gerente).
   */
  async save(input: FinanceEntryInput, id?: string, previous?: Pick<FinanceEntry, 'paid_at' | 'payment_method' | 'shift_id'> | null): Promise<void> {
    if (!isSupabaseConfigured) {
      const all = loadLocalEntries();
      const entry: FinanceEntry = { ...input, id: id ?? generateId(), created_at: new Date().toISOString() };
      saveLocalEntries(id ? all.map((e) => (e.id === id ? { ...e, ...input } : e)) : [entry, ...all]);
      return;
    }
    const { data, error } = await supabase.rpc('save_finance_entry', {
      p_kind: input.kind,
      p_description: input.description,
      p_amount: input.amount,
      p_due_date: input.due_date,
      p_category: input.category ?? 'Outros',
      p_supplier: input.supplier ?? null,
      p_notes: input.notes ?? null,
      p_id: id ?? null,
    });
    if (error) throw new Error(error.message.includes('save_finance_entry') && error.message.includes('exist') ? 'Função save_finance_entry não encontrada: rode a migração 00017 no Supabase.' : error.message);
    const savedId = id ?? ((data as { id?: string } | null)?.id ?? null);
    if (!savedId) return;
    const wasPaid = previous?.paid_at ?? null;
    if (input.paid_at) {
      if (!wasPaid || previous?.payment_method !== input.payment_method) {
        const { error: payError } = await supabase.rpc('set_finance_paid', { p_id: savedId, p_paid: true, p_method: input.payment_method ?? null });
        if (payError) throw new Error(`Lançamento salvo, mas a baixa não foi gravada: ${payError.message}`);
      }
      const patch: Record<string, unknown> = { paid_at: input.paid_at };
      if (input.shift_id !== undefined) patch.shift_id = input.shift_id;
      const { error: patchError } = await supabase.from('finance_entries').update(patch).eq('id', savedId);
      if (patchError) throw new Error(`Lançamento salvo, mas a data do pagamento não foi gravada: ${patchError.message}`);
    } else if (wasPaid) {
      const { error: undoError } = await supabase.rpc('set_finance_paid', { p_id: savedId, p_paid: false, p_method: null });
      if (undoError) throw new Error(undoError.message);
      if (previous?.shift_id) await supabase.from('finance_entries').update({ shift_id: null }).eq('id', savedId);
    }
  },
  async setPaid(id: string, paid: boolean, method?: string | null): Promise<void> {
    if (!isSupabaseConfigured) {
      const patch = { paid_at: paid ? new Date().toISOString() : null, payment_method: paid ? method ?? null : null };
      saveLocalEntries(loadLocalEntries().map((e) => (e.id === id ? { ...e, ...patch } : e)));
      return;
    }
    const { error } = await supabase.rpc('set_finance_paid', {
      p_id: id,
      p_paid: paid,
      p_method: method ?? null,
    });
    if (error) throw new Error(error.message);
  },
  async remove(id: string): Promise<void> {
    if (!isSupabaseConfigured) { saveLocalEntries(loadLocalEntries().filter((e) => e.id !== id)); return; }
    const { error } = await supabase.rpc('remove_finance_entry', { p_id: id });
    if (error) throw new Error(error.message);
  },
};

// ---------------------------------------------------------------- vendas (gerência)

export const SALE_METHODS: Record<'SALAO' | 'DELIVERY', string[]> = {
  SALAO: ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO', 'OUTROS'],
  DELIVERY: ['PIX', 'DINHEIRO', 'CARTAO_ENTREGA', ...(BRAND.id === 'pontox' ? ['CREDITO', 'DEBITO'] : [])],
};

/** Corrigir forma de pagamento / estornar venda já registrada (migração 00024). */
export const salesApi = {
  async adjust(sale: SaleRecord, method: string, reason: string): Promise<void> {
    if (!isSupabaseConfigured) {
      if (sale.channel === 'SALAO') useTableStore.setState({ payments: useTableStore.getState().payments.map((p) => (p.id === sale.id ? { ...p, method: method as typeof p.method } : p)) });
      else useDeliveryStore.setState({ deliveryOrders: useDeliveryStore.getState().deliveryOrders.map((d) => (d.id === sale.id ? { ...d, payment_method: method as typeof d.payment_method } : d)) });
      return;
    }
    const { error } = await supabase.rpc('adjust_sale', { p_channel: sale.channel, p_id: sale.id, p_method: method, p_reason: reason });
    if (error) throw new Error(error.message.includes('adjust_sale') ? 'Rode a migração 00024 no Supabase para corrigir vendas.' : error.message);
  },
  async void(sale: SaleRecord, reason: string): Promise<void> {
    if (!isSupabaseConfigured) {
      if (sale.channel === 'SALAO') useTableStore.setState({ payments: useTableStore.getState().payments.map((p) => (p.id === sale.id ? { ...p, status: 'CANCELLED' as const } : p)) });
      else useDeliveryStore.setState({ deliveryOrders: useDeliveryStore.getState().deliveryOrders.map((d) => (d.id !== sale.id ? d : d.status === 'DELIVERED' ? { ...d, status: 'CANCELLED' as const, cancel_reason: `Venda excluída no Financeiro: ${reason}` } : { ...d, paid_at: undefined })) });
      return;
    }
    const { error } = await supabase.rpc('void_sale', { p_channel: sale.channel, p_id: sale.id, p_reason: reason });
    if (error) throw new Error(error.message.includes('void_sale') ? 'Rode a migração 00024 no Supabase para estornar vendas.' : error.message);
  },
};
// ---------------------------------------------------------------- cálculos

export interface CashFlowBucket { key: string; label: string; inflow: number; outflow: number; inflowForecast: number; outflowForecast: number; balance: number; projected: number }

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');

/**
 * Fluxo de caixa por dia (ou por mês em períodos longos).
 * Realizado: vendas pagas (salão + delivery) e contas quitadas.
 * Previsto: contas em aberto pela data de vencimento e delivery ainda não pago.
 */
export type CashFlowGrouping = 'day' | 'week' | 'month' | 'year' | 'auto';

/** Segunda-feira da semana da data (AAAA-MM-DD). */
function weekStart(date: string) {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toLocaleDateString('sv-SE');
}

/** Divide o período em dias/semanas/meses/anos (todos os intervalos, mesmo os vazios). */
function periodBuckets<T>(data: FinanceDataset, grouping: CashFlowGrouping, make: (key: string, label: string) => T) {
  const days = Math.round((new Date(data.to).getTime() - new Date(data.from).getTime()) / 86_400_000) + 1;
  const mode = grouping === 'auto' ? (days > 62 ? 'month' : 'day') : grouping;
  const keyOf = (date: string) => (mode === 'month' ? date.slice(0, 7) : mode === 'year' ? date.slice(0, 4) : mode === 'week' ? weekStart(date) : date);
  const labelOf = (key: string) => {
    if (mode === 'year') return key;
    if (mode === 'month') return new Date(`${key}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
    const d = new Date(`${key}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    return mode === 'week' ? `Sem. ${d}` : d;
  };
  const buckets = new Map<string, T>();
  const cursor = new Date(`${data.from}T12:00:00`);
  const last = new Date(`${data.to}T12:00:00`);
  while (cursor <= last) {
    const key = keyOf(cursor.toLocaleDateString('sv-SE'));
    if (!buckets.has(key)) buckets.set(key, make(key, labelOf(key)));
    cursor.setDate(cursor.getDate() + 1);
  }
  return { buckets, keyOf };
}

export function buildCashFlow(data: FinanceDataset, grouping: CashFlowGrouping = 'auto'): CashFlowBucket[] {
  const { buckets, keyOf } = periodBuckets<CashFlowBucket>(data, grouping, (key, label) => ({ key, label, inflow: 0, outflow: 0, inflowForecast: 0, outflowForecast: 0, balance: 0, projected: 0 }));
  const add = (date: string, field: 'inflow' | 'outflow' | 'inflowForecast' | 'outflowForecast', value: number) => {
    const bucket = buckets.get(keyOf(date));
    if (bucket) bucket[field] += value;
  };
  const today = todayISO();
  data.sales.forEach((s) => add(dayKey(s.at), 'inflow', s.amount));
  data.deliveries.filter((d) => !d.paid && d.status !== 'CANCELLED').forEach((d) => add(dayKey(d.at), 'inflowForecast', d.total));
  data.entries.forEach((e) => {
    if (e.paid_at) add(dayKey(e.paid_at), e.kind === 'RECEBER' ? 'inflow' : 'outflow', e.amount);
    else add(e.due_date < data.from ? data.from : e.due_date, e.kind === 'RECEBER' ? 'inflowForecast' : 'outflowForecast', e.amount);
  });
  // Comandas abertas agora entram como entrada prevista de hoje
  if (data.openTabsTotal > 0) add(today, 'inflowForecast', data.openTabsTotal);
  // Saldo: só o realizado. Projetado: realizado + previsto (o que deve sobrar no fim de cada período)
  let running = 0;
  let projected = 0;
  return [...buckets.values()].map((b) => {
    running += b.inflow - b.outflow;
    projected += b.inflow - b.outflow + b.inflowForecast - b.outflowForecast;
    return { ...b, balance: running, projected };
  });
}

/** Compras de mercadoria: já entram no lucro pelo custo dos produtos, então não são descontadas de novo. */
export const MERCHANDISE_CATEGORIES = ['Carnes e insumos', 'Bebidas'];

export interface ProfitTotals {
  gross: number;          // tudo que os clientes pagaram (salão + delivery, com taxa de serviço e entrega)
  discounts: number;      // descontos dados nas mesas (já fora do bruto)
  drivers: number;        // pagamentos dos entregadores
  onlineFees: number;     // taxa do Mercado Pago nos pagamentos online
  net: number;            // bruto - entregadores - taxa do pagamento online
  productCost: number;    // custo dos produtos vendidos
  expenses: number;       // contas pagas, menos compras de mercadoria
  merchandise: number;    // compras de mercadoria pagas (informativo)
  withdrawals: number;    // retiradas do dono (informativo: não é despesa)
  profit: number;         // líquido - custo dos produtos - despesas
}
export interface ProfitBucket extends ProfitTotals { key: string; label: string }

const emptyProfit = (): ProfitTotals => ({ gross: 0, discounts: 0, drivers: 0, onlineFees: 0, net: 0, productCost: 0, expenses: 0, merchandise: 0, withdrawals: 0, profit: 0 });

/**
 * Faturamento bruto, líquido e lucro do período, no total e por dia/semana/mês/ano.
 * Produtos vendidos sem custo cadastrado entram com custo zero e são listados em `missingCost`.
 */
export function buildProfit(data: FinanceDataset, grouping: CashFlowGrouping = 'auto') {
  const { buckets, keyOf } = periodBuckets<ProfitBucket>(data, grouping, (key, label) => ({ key, label, ...emptyProfit() }));
  const total = emptyProfit();
  const add = (iso: string, field: keyof ProfitTotals, value: number) => {
    total[field] += value;
    const bucket = buckets.get(keyOf(dayKey(iso)));
    if (bucket) bucket[field] += value;
  };
  const costs = data.productCosts ?? {};
  const missing = new Set<string>();

  data.sales.forEach((s) => add(s.at, 'gross', s.amount));
  data.tabs.forEach((t) => add(t.closed_at, 'discounts', t.discount));
  (data.driverPayouts ?? []).forEach((p) => add(p.at, 'drivers', p.total));
  (data.onlineFees ?? []).forEach((f) => add(f.at, 'onlineFees', f.fee ?? 0));
  data.items.filter((i) => !i.cancelled).forEach((i) => {
    const cost = i.product_id ? costs[i.product_id] : undefined;
    if (cost == null) { missing.add(i.product_name); return; }
    add(i.at, 'productCost', cost * i.quantity);
  });
  data.entries.filter((e) => e.kind === 'PAGAR' && paidWithin(data, e.paid_at)).forEach((e) => {
    add(e.paid_at!, e.category === OWNER_WITHDRAWAL ? 'withdrawals' : MERCHANDISE_CATEGORIES.includes(e.category) ? 'merchandise' : 'expenses', e.amount);
  });

  const finish = <T extends ProfitTotals>(row: T): T => {
    row.net = row.gross - row.drivers - row.onlineFees;
    row.profit = row.net - row.productCost - row.expenses;
    return row;
  };
  return { total: finish(total), buckets: [...buckets.values()].map(finish), missingCost: [...missing].sort() };
}

export function sumBy<T>(rows: T[], key: (row: T) => string, value: (row: T) => number) {
  const map = new Map<string, number>();
  rows.forEach((row) => map.set(key(row), (map.get(key(row)) ?? 0) + value(row)));
  return [...map.entries()].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
}

/** Exporta linhas como CSV (abre no Excel, com ; e acentos). */
export function downloadCsv(filename: string, header: string[], rows: (string | number)[][]) {
  const escape = (v: string | number) => {
    const s = typeof v === 'number' ? String(v).replace('.', ',') : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [header, ...rows].map((r) => r.map(escape).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
