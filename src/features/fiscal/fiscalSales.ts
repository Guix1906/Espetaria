import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { METHOD_LABELS, fetchAll, periodBounds } from '../../lib/financeData';
import { getDeliveryStatusConfig, localOrderLabel } from '../../lib/deliveryStatus';
import { tabCustomerName, tableLabel } from '../../lib/localTables';
import { useTableStore } from '../../stores/useTableStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import type { DeliveryOrder, Tab } from '../../types/domain';
import { canIssue, hasRealNote, isPending, noteLabel, type FiscalNote } from './fiscalNotes';

// ============================================================================
// Vendas para nota fiscal. Uma linha por VENDA (não por pagamento): a mesa paga
// metade PIX, metade dinheiro é uma nota só com duas formas de pagamento.
// A nota de cada venda (fiscalNotes.ts) entra em `note`.
// ============================================================================

export type FiscalChannel = 'DELIVERY' | 'SALAO';
export interface FiscalItem { product_id: string | null; name: string; quantity: number; unitPrice: number }
export interface FiscalPayment { method: string; amount: number }

export interface FiscalSale {
  /** Canal + id: mesa e delivery nunca se confundem na seleção. */
  key: string;
  channel: FiscalChannel;
  /** "#123", "Mesa 05" ou "Consumo local". */
  code: string;
  /** Mesa, Consumo local, Entrega, Retirada ou Consumir no local. */
  type: string;
  customer: string | null;
  at: string;
  status: string;
  cancelled: boolean;
  items: FiscalItem[];
  payments: FiscalPayment[];
  serviceFee: number;
  deliveryFee: number;
  discount: number;
  total: number;
  /** O que impede uma nota correta. Vazio = pronta. */
  issues: string[];
  /** Nota atual desta venda, se já foi pedida. */
  note?: FiscalNote;
}

/** Dá para pedir a nota desta venda agora? */
export const isIssuable = (s: FiscalSale) => !s.cancelled && canIssue(s.note);

const cents = (v: number) => Math.round(v * 100);
const num = (v: unknown) => Number(v ?? 0) || 0;

/** Pendências da própria venda (a categoria tributária dos produtos é conferida no lote). */
export function saleIssues(sale: Omit<FiscalSale, 'issues'>, received: boolean): string[] {
  if (sale.cancelled) return [];
  const issues: string[] = [];
  if (!received) issues.push('Pagamento ainda não confirmado');
  if (sale.payments.some((p) => p.method === 'CARTAO_ENTREGA')) issues.push('Cartão sem informar se foi débito ou crédito');
  if (!sale.items.length) issues.push('Venda sem itens');
  else {
    const expected = sale.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0) + sale.serviceFee + sale.deliveryFee - sale.discount;
    if (cents(expected) !== cents(sale.total)) issues.push('Valor pago diferente da soma dos itens');
  }
  return issues;
}

type TabInput = Pick<Tab, 'id' | 'customer_name' | 'opened_at' | 'closed_at' | 'service_fee' | 'discount'>;

/** Mesa encerrada. Sem pagamento válido (tudo estornado) não é venda: devolve null. */
export function saleFromTab(tab: TabInput, table: { number: number } | null | undefined, items: FiscalItem[], payments: FiscalPayment[]): FiscalSale | null {
  const byMethod = new Map<string, number>();
  payments.forEach((p) => byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + cents(num(p.amount))));
  const total = [...byMethod.values()].reduce((s, v) => s + v, 0) / 100;
  if (total <= 0) return null;
  const label = tableLabel(table);
  const base = {
    key: `SALAO:${tab.id}`, channel: 'SALAO' as const, code: label, type: label === 'Consumo local' ? label : 'Mesa',
    customer: tabCustomerName(table, tab.customer_name), at: tab.closed_at ?? tab.opened_at, status: 'Encerrada', cancelled: false,
    items, payments: [...byMethod].map(([method, amount]) => ({ method, amount: amount / 100 })),
    serviceFee: num(tab.service_fee), deliveryFee: 0, discount: num(tab.discount), total,
  };
  return { ...base, issues: saleIssues(base, true) };
}

type DeliveryInput = Pick<DeliveryOrder, 'id' | 'order_number' | 'order_type' | 'customer_name' | 'created_at' | 'status' | 'notes' | 'payment_method' | 'delivery_fee' | 'total' | 'paid_at' | 'cashback_used'>;

/** Pedido do delivery/retirada. Esperando o PIX automático ainda não é venda: devolve null. */
export function saleFromDelivery(order: DeliveryInput, items: FiscalItem[]): FiscalSale | null {
  if (order.status === 'AWAITING_PAYMENT') return null;
  const total = num(order.total);
  const base = {
    key: `DELIVERY:${order.id}`, channel: 'DELIVERY' as const, code: `#${order.order_number}`,
    type: order.order_type === 'PICKUP' ? localOrderLabel(order) : 'Entrega',
    customer: order.customer_name || null, at: order.created_at,
    status: order.status === 'PREPARING' ? 'Em preparo' : getDeliveryStatusConfig(order.status, order.order_type).label,
    cancelled: order.status === 'CANCELLED', items, payments: [{ method: String(order.payment_method), amount: total }],
    serviceFee: 0, deliveryFee: num(order.delivery_fee), discount: num(order.cashback_used), total,
  };
  return { ...base, issues: saleIssues(base, Boolean(order.paid_at) || order.status === 'DELIVERED') };
}

export type FiscalSituation = 'ALL' | 'READY' | 'ISSUES' | 'ISSUED' | 'REJECTED' | 'CANCELLED';
export interface FiscalFilters { channel: FiscalChannel; type: string; method: string; situation: FiscalSituation; search: string }

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterFiscalSales(sales: FiscalSale[], f: FiscalFilters): FiscalSale[] {
  const query = plain(f.search.trim());
  return sales.filter((s) => {
    if (s.channel !== f.channel) return false;
    if (f.type && s.type !== f.type) return false;
    if (f.method && !s.payments.some((p) => p.method === f.method)) return false;
    // Cancelado só aparece no filtro próprio, a não ser que tenha nota valendo ou em andamento
    if (s.cancelled && f.situation === 'ALL' && !hasRealNote(s.note) && !isPending(s.note)) return false;
    if (f.situation === 'READY' && (!isIssuable(s) || s.issues.length > 0)) return false;
    if (f.situation === 'ISSUED' && s.note?.status !== 'issued') return false;
    if (f.situation === 'REJECTED' && s.note?.status !== 'error') return false;
    if (f.situation === 'ISSUES' && (s.cancelled || s.issues.length === 0)) return false;
    if (f.situation === 'CANCELLED' && !s.cancelled) return false;
    return !query || plain([s.code, s.customer ?? '', ...s.items.map((i) => i.name)].join(' ')).includes(query);
  });
}

/** Totais dos cartões: pedido cancelado não entra no valor. */
export function fiscalTotals(sales: FiscalSale[]) {
  const valid = sales.filter((s) => !s.cancelled);
  const issued = valid.filter((s) => hasRealNote(s.note)).length;
  const withIssues = valid.filter((s) => s.issues.length > 0 && !hasRealNote(s.note)).length;
  return { value: valid.reduce((sum, s) => sum + cents(s.total), 0) / 100, count: valid.length, issued, ready: valid.filter((s) => isIssuable(s) && !s.issues.length).length, withIssues, cancelled: sales.length - valid.length };
}

/** Conferência antes de emitir: total, formas de pagamento e tudo que falta corrigir. */
export function reviewBatch(sales: FiscalSale[], productCategoryMap: Record<string, string>) {
  const methods = new Map<string, number>();
  const missing = new Map<string, string>();
  for (const s of sales) {
    s.payments.forEach((p) => methods.set(p.method, (methods.get(p.method) ?? 0) + cents(p.amount)));
    s.items.forEach((i) => { if (!i.product_id || !productCategoryMap[i.product_id]) missing.set(i.product_id ?? i.name, i.name); });
  }
  return {
    ...fiscalTotals(sales),
    byMethod: [...methods].map(([method, v]) => ({ method, amount: v / 100 })).sort((a, b) => b.amount - a.amount),
    withIssuesList: sales.filter((s) => s.issues.length > 0),
    productsWithoutCategory: [...missing.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')),
  };
}

export const paymentText = (sale: FiscalSale) => sale.payments.map((p) => METHOD_LABELS[p.method] ?? p.method).join(' + ');

export const FISCAL_CSV_HEADER = ['Venda', 'Tipo', 'Cliente', 'Data', 'Hora', 'Situação do pedido', 'Itens', 'Pagamento', 'Taxa de serviço', 'Taxa de entrega', 'Desconto', 'Valor', 'Nota fiscal', 'Chave da nota', 'Pendências'];
const money = (v: number) => v.toFixed(2).replace('.', ',');
// Nome digitado pelo cliente começando com = + - @ viraria fórmula no Excel
const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

export function fiscalCsvRows(sales: FiscalSale[]): (string | number)[][] {
  return sales.map((s) => {
    const d = new Date(s.at);
    return [
      s.code, s.type, safe(s.customer ?? ''), d.toLocaleDateString('pt-BR'), d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }), s.status,
      safe(s.items.map((i) => `${i.quantity}x ${i.name} (${money(i.unitPrice)})`).join(', ')),
      s.payments.map((p) => `${METHOD_LABELS[p.method] ?? p.method} ${money(p.amount)}`).join(' + '),
      s.serviceFee, s.deliveryFee, s.discount, s.total, s.cancelled && !s.note ? 'Não se aplica' : noteLabel(s.note), s.note?.access_key ? `'${s.note.access_key}` : '', s.issues.join(', '),
    ];
  });
}

const newestFirst = (sales: (FiscalSale | null)[]) =>
  sales.filter((s): s is FiscalSale => s !== null).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

export type Row = Record<string, unknown>;
const toItem = (r: Row): FiscalItem => ({ product_id: (r.product_id as string) ?? null, name: String(r.product_name), quantity: num(r.quantity), unitPrice: num(r.unit_price) });

export function groupBy<T>(rows: Row[], field: string, map: (r: Row) => T): Map<string, T[]> {
  const out = new Map<string, T[]>();
  rows.forEach((r) => { const id = r[field] as string; const list = out.get(id); if (list) list.push(map(r)); else out.set(id, [map(r)]); });
  return out;
}

/** Linhas ligadas a uma lista de ids: lotes de 100 ids, cada lote paginado. */
export async function fetchByIds(table: string, columns: string, field: string, ids: string[]): Promise<Row[]> {
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100));
  const out: Row[] = [];
  // No máximo 6 consultas ao mesmo tempo, para não pesar no banco durante o movimento
  for (let i = 0; i < chunks.length; i += 6) {
    const pages = await Promise.all(chunks.slice(i, i + 6).map((chunk) =>
      fetchAll<Row>((a, b) => supabase.from(table).select(columns).in(field, chunk).order('id').range(a, b) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>)));
    out.push(...pages.flat());
  }
  return out;
}

export async function loadFiscalSales(from: string, to: string): Promise<FiscalSale[]> {
  const { start, end } = periodBounds(from, to);
  if (!isSupabaseConfigured) return loadDemoSales(start, end);

  const [tabs, deliveries, tables] = await Promise.all([
    fetchAll<Row>((a, b) => supabase.from('tabs').select('id, table_id, customer_name, opened_at, closed_at, service_fee, discount').eq('status', 'CLOSED').gte('closed_at', start).lte('closed_at', end).order('id').range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('delivery_orders').select('id, order_number, order_type, customer_name, created_at, status, notes, payment_method, delivery_fee, total, paid_at, cashback_used').gte('created_at', start).lte('created_at', end).order('id').range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('restaurant_tables').select('id, number').order('id').range(a, b)),
  ]);
  const tabIds = tabs.map((t) => t.id as string);
  const [payments, orders, deliveryItems] = await Promise.all([
    fetchByIds('payments', 'id, tab_id, amount, method, status', 'tab_id', tabIds),
    fetchByIds('orders', 'id, tab_id', 'tab_id', tabIds),
    fetchByIds('delivery_order_items', 'id, delivery_order_id, product_id, product_name, quantity, unit_price', 'delivery_order_id', deliveries.map((d) => d.id as string)),
  ]);
  const orderItems = await fetchByIds('order_items', 'id, order_id, product_id, product_name, quantity, unit_price, status', 'order_id', orders.map((o) => o.id as string));

  const tabOfOrder = new Map(orders.map((o) => [o.id as string, o.tab_id as string]));
  const itemsByTab = groupBy(orderItems.filter((i) => i.status !== 'CANCELLED').map((i) => ({ ...i, tab_id: tabOfOrder.get(i.order_id as string) })), 'tab_id', toItem);
  const paymentsByTab = groupBy(payments.filter((p) => p.status === 'PAID'), 'tab_id', (p) => ({ method: String(p.method), amount: num(p.amount) }));
  const itemsByDelivery = groupBy(deliveryItems, 'delivery_order_id', toItem);
  const tableById = new Map(tables.map((t) => [t.id as string, { number: num(t.number) }]));

  return newestFirst([
    ...tabs.map((t) => saleFromTab(t as unknown as TabInput, tableById.get(t.table_id as string), itemsByTab.get(t.id as string) ?? [], paymentsByTab.get(t.id as string) ?? [])),
    ...deliveries.map((d) => saleFromDelivery(d as unknown as DeliveryInput, itemsByDelivery.get(d.id as string) ?? [])),
  ]);
}

/** Demonstração: usa o que está na memória deste aparelho. */
function loadDemoSales(start: string, end: string): FiscalSale[] {
  const inRange = (at?: string | null) => !!at && at >= start && at <= end;
  const { tabs, tables, payments, getTabOrderItems } = useTableStore.getState();
  const item = (i: { product_id: string; product_name: string; quantity: number; unit_price: number }): FiscalItem => ({ product_id: i.product_id, name: i.product_name, quantity: i.quantity, unitPrice: i.unit_price });
  return newestFirst([
    ...tabs.filter((t) => t.status === 'CLOSED' && inRange(t.closed_at)).map((t) => saleFromTab(
      t, tables.find((x) => x.id === t.table_id || `table-${x.number}` === t.table_id),
      getTabOrderItems(t.id).filter((i) => i.status !== 'CANCELLED').map(item),
      payments.filter((p) => p.tab_id === t.id && p.status === 'PAID'),
    )),
    ...useDeliveryStore.getState().deliveryOrders.filter((d) => inRange(d.created_at)).map((d) => saleFromDelivery(d, (d.items ?? []).map(item))),
  ]);
}
