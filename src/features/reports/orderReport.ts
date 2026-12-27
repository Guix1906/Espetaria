import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { METHOD_LABELS, fetchAll, periodBounds } from '../../lib/financeData';
import { isLocalTable, localTabPhone, tabCustomerName, tableLabel } from '../../lib/localTables';
import { useTableStore } from '../../stores/useTableStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { currentNotes, loadFiscalNotes, noteLabel, type FiscalNote } from '../fiscal/fiscalNotes';
import { fetchByIds, groupBy, type Row } from '../fiscal/fiscalSales';

/**
 * Relatório de pedidos do Sanduba (27/12, pedido do dono, mesmos campos do Anota AI): uma linha por PEDIDO, de qualquer
 * canal. Tudo sai do que a venda já grava; ninguém preenche nada. Regras puras e testadas (__tests__/orderReport.test.ts).
 */
export type OrderOrigin = 'GARCOM' | 'PAINEL' | 'CARDAPIO' | 'QR';
export type OrderWay = 'LOCAL' | 'ENTREGA' | 'RETIRADA';
export type OrderState = 'DONE' | 'OPEN' | 'WAITING' | 'EXPIRED' | 'CANCELLED';

export const ORIGINS: Record<OrderOrigin, string> = { GARCOM: 'Garçom', PAINEL: 'Painel (atendente)', CARDAPIO: 'Link do cardápio', QR: 'QR Code da mesa' };
export const WAYS: Record<OrderWay, string> = { LOCAL: 'Consumo no local', ENTREGA: 'Entrega', RETIRADA: 'Retirada no local' };
export const STATES: Record<OrderState, string> = { DONE: 'Finalizado', OPEN: 'Em andamento', WAITING: 'Aguardando pagamento', EXPIRED: 'Pgto. online expirado', CANCELLED: 'Cancelado' };

export interface ReportItem { name: string; quantity: number; unitPrice: number; notes: string | null; cancelled: boolean }
export interface OrderRow {
  key: string;
  /** Venda para a nota fiscal: a mesa inteira tem UMA nota, então os pedidos dela mostram a mesma. */
  saleKey: string;
  number: number;
  state: OrderState;
  customer: string | null;
  phone: string | null;
  origin: OrderOrigin;
  /** Quem lançou (garçom ou atendente). */
  staff: string | null;
  way: OrderWay;
  /** "Mesa 05" nos pedidos de mesa. */
  place: string | null;
  at: string;
  methods: string[];
  value: number;
  items: ReportItem[];
  address: string | null;
  notes: string | null;
  cancelReason: string | null;
  deliveryFee: number;
  note?: FiscalNote;
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const cents = (v: number) => Math.round(v * 100);
const toItem = (r: Row): ReportItem => ({ name: String(r.product_name), quantity: num(r.quantity), unitPrice: num(r.unit_price), notes: (r.notes as string) || null, cancelled: r.status === 'CANCELLED' });
const sumItems = (items: ReportItem[]) => items.reduce((s, i) => s + cents(i.unitPrice * i.quantity), 0);
/** Observação escrita pelo próprio sistema não é recado do cliente. */
const SYSTEM_NOTE = /^(PEDIDO DO CLIENTE|CARDÁPIO ·|CONSUMO LOCAL ·)/i;

export interface OrderInput { id: string; tab_id: string; order_number: number; status: string; notes: string | null; created_by: string | null; created_at: string; source: string | null }
export interface TabInput { id: string; customer_name: string | null; status: string; subtotal: number; total: number; notes: string | null }
export type Staff = Map<string, { name: string; role: string }>;

/** Pedido de mesa ou de consumo no local. O valor já vem com a parte dele no desconto e na taxa da comanda. */
export function rowFromTable(o: OrderInput, tab: TabInput | undefined, table: { number: number } | undefined, items: ReportItem[], methods: string[], staff: Staff): OrderRow {
  const valid = items.filter((i) => !i.cancelled);
  const cancelled = o.status === 'CANCELLED' || tab?.status === 'CANCELLED' || (items.length > 0 && valid.length === 0);
  const local = isLocalTable(table);
  const who = o.created_by ? staff.get(o.created_by) : undefined;
  const origin: OrderOrigin = o.source === 'QR' ? (local ? 'CARDAPIO' : 'QR') : who?.role === 'GARCOM' ? 'GARCOM' : 'PAINEL';
  const share = !cancelled && tab && num(tab.subtotal) > 0 ? num(tab.total) / num(tab.subtotal) : 1;
  return {
    key: `MESA:${o.id}`, saleKey: `SALAO:${o.tab_id}`, number: num(o.order_number),
    state: cancelled ? 'CANCELLED' : tab?.status === 'CLOSED' ? 'DONE' : 'OPEN',
    // "Mesa 9" é nome automático, mesmo depois de a comanda passar para outra mesa
    customer: /^mesa \d+$/i.test(tab?.customer_name?.trim() ?? '') ? null : tabCustomerName(table, tab?.customer_name), phone: local ? localTabPhone(tab?.notes) : null,
    origin, staff: o.source === 'QR' ? null : who?.name ?? null, way: 'LOCAL', place: local ? null : tableLabel(table), at: o.created_at,
    methods: [...new Set(methods)], value: Math.round(sumItems(cancelled ? items : valid) * share) / 100, items,
    address: null, notes: o.notes && !SYSTEM_NOTE.test(o.notes) ? o.notes : null, cancelReason: null, deliveryFee: 0,
  };
}

export interface DeliveryInput {
  id: string; order_number: number; order_type?: string | null; status: string; customer_name: string; phone: string; created_at: string; payment_method: string; total: number; delivery_fee: number;
  notes?: string | null; cancel_reason?: string | null; source?: string | null; updated_by?: string | null;
  address_street?: string | null; address_number?: string | null; address_neighborhood?: string | null; address_complement?: string | null; address_reference?: string | null;
}
/** Prazo do banco para o pagamento online é de cerca de 33 min; depois de 1 h sem pagar, já venceu mesmo sem a limpeza ter rodado. */
const EXPIRES_MS = 3_600_000;

export function rowFromDelivery(d: DeliveryInput, items: ReportItem[], now = Date.now()): OrderRow {
  const unpaid = d.status === 'CANCELLED' && (d.updated_by === 'PIX_AUTOMATICO' || /^Pagamento não feito no prazo/i.test(d.cancel_reason ?? ''));
  const late = d.status === 'AWAITING_PAYMENT' && now - Date.parse(d.created_at) > EXPIRES_MS;
  const pickup = d.order_type === 'PICKUP';
  const street = [d.address_street, d.address_number].filter(Boolean).join(', ');
  return {
    key: `DELIVERY:${d.id}`, saleKey: `DELIVERY:${d.id}`, number: num(d.order_number),
    state: unpaid || late ? 'EXPIRED' : d.status === 'CANCELLED' ? 'CANCELLED' : d.status === 'AWAITING_PAYMENT' ? 'WAITING' : d.status === 'DELIVERED' ? 'DONE' : 'OPEN',
    customer: d.customer_name || null, phone: d.phone || null, origin: d.source === 'PAINEL' ? 'PAINEL' : 'CARDAPIO', staff: null,
    way: pickup ? 'RETIRADA' : 'ENTREGA', place: null, at: d.created_at, methods: [d.payment_method], value: num(d.total), items,
    address: pickup ? null : [street, d.address_neighborhood, d.address_complement, d.address_reference].filter(Boolean).join(' · ') || null,
    notes: d.notes || null, cancelReason: unpaid || late ? 'Pagamento não feito no prazo' : d.cancel_reason || null, deliveryFee: num(d.delivery_fee),
  };
}

/** Venda = não cancelada e sem pagamento online pendente ou vencido. */
export const isSale = (r: OrderRow) => r.state === 'DONE' || r.state === 'OPEN';

export function orderTotals(rows: OrderRow[]) {
  const sales = rows.filter(isSale);
  const sum = (list: OrderRow[]) => list.reduce((s, r) => s + cents(r.value), 0) / 100;
  const group = <K extends string>(keys: K[], of: (r: OrderRow) => K) => keys.map((k) => { const list = sales.filter((r) => of(r) === k); return { key: k, count: list.length, total: sum(list) }; });
  return {
    count: rows.length, cancelled: rows.filter((r) => r.state === 'CANCELLED').length, expired: rows.filter((r) => r.state === 'EXPIRED').length,
    value: sum(sales), open: rows.filter((r) => r.state === 'OPEN').length,
    byWay: group(Object.keys(WAYS) as OrderWay[], (r) => r.way), byOrigin: group(Object.keys(ORIGINS) as OrderOrigin[], (r) => r.origin),
  };
}

export interface OrderFilters { method: string; way: '' | OrderWay; state: '' | OrderState; origin: '' | OrderOrigin; search: string }
export type OrderSort = 'number' | 'state' | 'customer' | 'origin' | 'at' | 'way' | 'value' | 'note';
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterOrders(rows: OrderRow[], f: OrderFilters): OrderRow[] {
  const q = plain(f.search.trim().replace(/^#/, ''));
  const digits = q.replace(/\D/g, '');
  return rows.filter((r) => (!f.method || r.methods.includes(f.method)) && (!f.way || r.way === f.way) && (!f.state || r.state === f.state) && (!f.origin || r.origin === f.origin)
    && (!q || String(r.number) === q || plain([r.customer, r.place, r.staff, ...r.items.map((i) => i.name)].filter(Boolean).join(' ')).includes(q) || (digits.length > 3 && !!r.phone?.replace(/\D/g, '').includes(digits))));
}

export function sortOrders(rows: OrderRow[], by: OrderSort, desc: boolean): OrderRow[] {
  const text: Partial<Record<OrderSort, (r: OrderRow) => string>> = { state: (r) => STATES[r.state], customer: (r) => r.customer ?? '', origin: (r) => ORIGINS[r.origin], way: (r) => WAYS[r.way], note: (r) => noteLabel(r.note), at: (r) => new Date(r.at).toISOString() };
  const get = text[by];
  const compare = (a: OrderRow, b: OrderRow) => (get ? get(a).localeCompare(get(b), 'pt-BR') : by === 'value' ? a.value - b.value : a.number - b.number);
  return [...rows].sort((a, b) => (desc ? -compare(a, b) : compare(a, b)) || Date.parse(b.at) - Date.parse(a.at));
}

export const methodsText = (r: OrderRow) => r.methods.map((m) => METHOD_LABELS[m] ?? m).join(' + ');

export const ORDER_CSV_HEADER = ['Nº pedido', 'Status', 'Cliente', 'Telefone', 'Origem', 'Lançado por', 'Data', 'Hora', 'Forma de entrega', 'Mesa', 'Itens', 'Pagamento', 'Valor', 'Nota fiscal'];
const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
export const orderCsvRows = (rows: OrderRow[]): (string | number)[][] => rows.map((r) => {
  const d = new Date(r.at);
  return [r.number, STATES[r.state], safe(r.customer ?? ''), r.phone ?? '', ORIGINS[r.origin], safe(r.staff ?? ''), d.toLocaleDateString('pt-BR'), d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }), WAYS[r.way], r.place ?? '',
    safe(r.items.filter((i) => !i.cancelled).map((i) => `${i.quantity}x ${i.name}`).join(', ')), methodsText(r), r.value, noteLabel(r.note)];
});

export async function loadOrderReport(from: string, to: string): Promise<OrderRow[]> {
  const { start, end } = periodBounds(from, to);
  if (!isSupabaseConfigured) return withNotes(demoRows(start, end), await loadFiscalNotes(from, to));
  const page = (table: string, columns: string) => fetchAll<Row>((a, b) => supabase.from(table).select(columns).gte('created_at', start).lte('created_at', end).order('id').range(a, b) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>);
  const [orders, deliveries, tables, profiles, notes] = await Promise.all([
    page('orders', 'id, tab_id, table_id, order_number, status, notes, created_by, created_at, source'),
    page('delivery_orders', '*'),
    fetchAll<Row>((a, b) => supabase.from('restaurant_tables').select('id, number').order('id').range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('profiles').select('id, name, role').order('id').range(a, b)),
    loadFiscalNotes(from, to),
  ]);
  const tabIds = [...new Set(orders.map((o) => o.tab_id as string))];
  const [tabs, payments, items, deliveryItems] = await Promise.all([
    fetchByIds('tabs', 'id, customer_name, status, subtotal, total, notes', 'id', tabIds),
    fetchByIds('payments', 'id, tab_id, method, status', 'tab_id', tabIds),
    fetchByIds('order_items', 'id, order_id, product_name, quantity, unit_price, notes, status', 'order_id', orders.map((o) => o.id as string)),
    fetchByIds('delivery_order_items', 'id, delivery_order_id, product_name, quantity, unit_price, notes', 'delivery_order_id', deliveries.map((d) => d.id as string)),
  ]);
  const tabOf = new Map(tabs.map((t) => [t.id as string, t as unknown as TabInput]));
  const tableOf = new Map(tables.map((t) => [t.id as string, { number: num(t.number) }]));
  const staff: Staff = new Map(profiles.map((p) => [p.id as string, { name: String(p.name), role: String(p.role) }]));
  const itemsOf = groupBy(items, 'order_id', toItem);
  const methodsOf = groupBy(payments.filter((p) => p.status === 'PAID'), 'tab_id', (p) => String(p.method));
  const itemsOfDelivery = groupBy(deliveryItems, 'delivery_order_id', toItem);
  return withNotes([
    ...orders.map((o) => rowFromTable(o as unknown as OrderInput, tabOf.get(o.tab_id as string), tableOf.get(o.table_id as string), itemsOf.get(o.id as string) ?? [], methodsOf.get(o.tab_id as string) ?? [], staff)),
    ...deliveries.map((d) => rowFromDelivery(d as unknown as DeliveryInput, itemsOfDelivery.get(d.id as string) ?? [])),
  ], notes);
}

function withNotes(rows: OrderRow[], notes: FiscalNote[]): OrderRow[] {
  const current = currentNotes(notes);
  return rows.map((r) => ({ ...r, note: current.get(r.saleKey) })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Demonstração: o que está na memória deste aparelho. */
function demoRows(start: string, end: string): OrderRow[] {
  const inRange = (at: string) => at >= start && at <= end;
  const { tabs, tables, orders, orderItems, payments } = useTableStore.getState();
  const staff: Staff = new Map([['33333333-3333-3333-3333-333333333333', { name: 'Lucas Garçom', role: 'GARCOM' }]]);
  return [
    ...orders.filter((o) => inRange(o.created_at)).map((o) => rowFromTable({ ...o, created_by: o.created_by ?? null, notes: o.notes ?? null, source: (o as { source?: string }).source ?? 'STAFF' }, tabs.find((t) => t.id === o.tab_id) as TabInput | undefined,
      tables.find((t) => t.id === o.table_id), orderItems.filter((i) => i.order_id === o.id).map((i) => toItem(i as unknown as Row)), payments.filter((p) => p.tab_id === o.tab_id && p.status === 'PAID').map((p) => p.method), staff)),
    ...useDeliveryStore.getState().deliveryOrders.filter((d) => inRange(d.created_at)).map((d) => rowFromDelivery(d as unknown as DeliveryInput, (d.items ?? []).map((i) => toItem(i as unknown as Row)))),
  ];
}
