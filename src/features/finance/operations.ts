import { CARD_BRANDS, brandFromNotes, isCardMethod } from '../../lib/cardBrand';
import { METHOD_LABELS, fetchAll, periodBounds } from '../../lib/financeData';
import { isLocalTable, localTabPhone, tabCustomerName, tableLabel } from '../../lib/localTables';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useAuthStore } from '../../stores/useAuthStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useTableStore } from '../../stores/useTableStore';
import { cancelledTooLate } from '../delivery/onlineRefund';
import { fetchByIds, groupBy, type Row } from '../fiscal/fiscalSales';

/**
 * Financeiro → Operações (27/12, pedido do dono, começou pelo Sanduba): uma linha por PAGAMENTO, para conferir de onde veio
 * cada real do dia. Mesa paga em duas formas são duas linhas. Mesma regra de "recebido" do resto do Financeiro.
 */
export type OperationStatus = 'PAID' | 'PENDING' | 'WAITING' | 'EXPIRED' | 'CANCELLED' | 'REFUND_DUE' | 'KEPT' | 'REFUNDED';
export const OPERATION_STATUS: Record<OperationStatus, string> = {
  PAID: 'Pago', PENDING: 'A receber', WAITING: 'Aguardando pagamento', EXPIRED: 'Não pago no prazo', CANCELLED: 'Cancelado', REFUND_DUE: 'Cancelado: devolver', KEPT: 'Cancelado após 1 hora', REFUNDED: 'Devolvido',
};

export interface Operation {
  key: string;
  /** Pago: hora em que o dinheiro entrou. Sem pagamento: hora do pedido. */
  at: string;
  /** "#12" ou "#12, #13" (mesa com mais de um pedido). */
  number: string;
  customer: string | null;
  phone: string | null;
  /** "Mesa 05", "Consumo local", "Entrega" ou "Retirada". */
  place: string;
  /** Quem lançou o recebimento no caixa. */
  staff: string | null;
  method: string;
  online: boolean;
  brand: string | null;
  last4: string | null;
  amount: number;
  /** Valor que sobra depois da taxa do Mercado Pago, quando ele informou. */
  net: number | null;
  status: OperationStatus;
  /** Número do pagamento no Mercado Pago, para procurar lá. */
  providerId: string | null;
  detail: string | null;
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const cents = (v: number) => Math.round(v * 100);

export interface PaymentInput { id: string; tab_id: string; amount: number; method: string; status: string; notes?: string | null; received_by?: string | null; paid_at: string }
export interface TabInfo { customer_name?: string | null; notes?: string | null }

export function operationFromPayment(p: PaymentInput, tab: TabInfo | undefined, table: { number: number } | null | undefined, orderNumbers: number[], staff: string | null): Operation {
  const brand = isCardMethod(p.method) ? brandFromNotes(p.notes) : null;
  const automatic = /^mesa \d+$/i.test(tab?.customer_name?.trim() ?? '');
  return {
    key: `SALAO:${p.id}`, at: p.paid_at, number: [...new Set(orderNumbers)].sort((a, b) => a - b).map((n) => `#${n}`).join(', ') || '—',
    customer: automatic ? null : tabCustomerName(table, tab?.customer_name), phone: isLocalTable(table) ? localTabPhone(tab?.notes) : null,
    place: tableLabel(table), staff, method: p.method, online: false, brand: brand && CARD_BRANDS[brand], last4: null,
    amount: num(p.amount), net: null, status: p.status === 'PAID' ? 'PAID' : p.status === 'REFUNDED' ? 'REFUNDED' : p.status === 'CANCELLED' || p.status === 'FAILED' ? 'CANCELLED' : 'PENDING',
    providerId: null, detail: p.notes || null,
  };
}

export interface DeliveryInput {
  id: string; order_number: number; order_type?: string | null; status: string; customer_name: string; phone?: string | null; created_at: string; total: number; payment_method: string;
  paid_at?: string | null; delivered_at?: string | null; cancelled_at?: string | null; cancel_reason?: string | null; updated_by?: string | null; pix_provider_id?: string | null;
}
/** O que o Mercado Pago contou sobre o pagamento (audit_logs). */
export interface OnlineDetail { brand?: string | null; last4?: string | null; net?: number | null; refunded?: boolean }

/** O prazo do banco é de cerca de 33 min; depois de 1 h sem pagar já venceu, mesmo que a limpeza não tenha rodado. */
const EXPIRES_MS = 3_600_000;

export function operationFromDelivery(d: DeliveryInput, detail: OnlineDetail = {}, now = Date.now()): Operation {
  const expired = !d.paid_at && ((d.status === 'CANCELLED' && (d.updated_by === 'PIX_AUTOMATICO' || /^Pagamento não feito no prazo/i.test(d.cancel_reason ?? '')))
    || (d.status === 'AWAITING_PAYMENT' && now - Date.parse(d.created_at) > EXPIRES_MS));
  const online = Boolean(d.pix_provider_id) || d.payment_method === 'CARTAO_ONLINE' || d.status === 'AWAITING_PAYMENT' || expired;
  const received = d.paid_at ?? (d.status === 'DELIVERED' ? d.delivered_at ?? d.created_at : null);
  const status: OperationStatus = detail.refunded ? 'REFUNDED' : expired ? 'EXPIRED' : d.status === 'AWAITING_PAYMENT' ? 'WAITING'
    : d.status === 'CANCELLED' ? (d.paid_at && d.pix_provider_id ? (cancelledTooLate(d) ? 'KEPT' : 'REFUND_DUE') : 'CANCELLED') : received ? 'PAID' : 'PENDING';
  return {
    key: `DELIVERY:${d.id}`, at: status === 'PAID' || status === 'REFUND_DUE' || status === 'KEPT' ? received ?? d.created_at : d.created_at, number: `#${d.order_number}`,
    customer: d.customer_name || null, phone: d.phone || null, place: d.order_type === 'PICKUP' ? 'Retirada' : 'Entrega', staff: null, method: d.payment_method, online,
    brand: detail.brand ?? null, last4: detail.last4 ?? null, amount: num(d.total), net: detail.net ?? null, status,
    // O número do PIX existe desde o QR Code; só vale como comprovante quando houve pagamento
    providerId: ['PAID', 'REFUND_DUE', 'KEPT', 'REFUNDED'].includes(status) ? d.pix_provider_id ?? null : null, detail: expired ? null : d.cancel_reason || null,
  };
}

/** PIX, Dinheiro, Crédito, Débito... e o cartão da maquininha da entrega, que não diz se foi crédito ou débito. */
export const methodLabel = (method: string) => METHOD_LABELS[method] ?? method;
export const paymentText = (o: Operation) => [`${methodLabel(o.method)}${o.online && o.method !== 'CARTAO_ONLINE' ? ' online' : ''}`, o.brand, o.last4 && `final ${o.last4}`].filter(Boolean).join(' · ');

const sum = (list: Operation[], of: (o: Operation) => number = (o) => o.amount) => list.reduce((s, o) => s + cents(of(o)), 0) / 100;

export function operationTotals(list: Operation[]) {
  const paid = list.filter((o) => o.status === 'PAID');
  const open = list.filter((o) => o.status === 'PENDING' || o.status === 'WAITING');
  const lost = list.filter((o) => ['CANCELLED', 'EXPIRED', 'REFUNDED', 'REFUND_DUE', 'KEPT'].includes(o.status));
  const byMethod = [...new Set(paid.map((o) => o.method))].map((method) => { const mine = paid.filter((o) => o.method === method); return { method, count: mine.length, total: sum(mine) }; }).sort((a, b) => b.total - a.total);
  const withNet = paid.filter((o) => o.net != null);
  return {
    paid: sum(paid), paidCount: paid.length, open: sum(open), openCount: open.length, lost: sum(lost), lostCount: lost.length, byMethod,
    refundDue: list.filter((o) => o.status === 'REFUND_DUE'),
    /** Só quando o Mercado Pago informou o líquido de TODOS os pagos; senão a taxa sairia pela metade. */
    net: paid.length > 0 && withNet.length === paid.length ? sum(withNet, (o) => o.net!) : null,
  };
}

export interface OperationFilters { method: string; status: '' | OperationStatus; search: string }
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterOperations(list: Operation[], f: OperationFilters): Operation[] {
  const q = plain(f.search.trim());
  const digits = q.replace(/\D/g, '');
  return list.filter((o) => (!f.method || o.method === f.method) && (!f.status || o.status === f.status)
    && (!q || (/^#?\d+$/.test(q) && o.number.split(', ').includes(`#${digits}`)) || (digits.length > 3 && (o.phone?.replace(/\D/g, '').includes(digits) || o.providerId?.includes(digits)))
      || (/[a-z]/.test(q) && plain([o.customer, o.place, o.staff, o.brand].filter(Boolean).join(' ')).includes(q))));
}

/** Um grupo por dia, do mais novo para o mais antigo, com o total recebido no dia. */
export function groupByDay(list: Operation[]) {
  const days = new Map<string, Operation[]>();
  [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).forEach((o) => {
    const day = new Date(o.at).toLocaleDateString('sv-SE');
    days.set(day, [...(days.get(day) ?? []), o]);
  });
  return [...days].map(([day, rows]) => { const paid = rows.filter((o) => o.status === 'PAID'); return { day, rows, paid: sum(paid), count: paid.length }; });
}

export const OPERATIONS_CSV_HEADER = ['Data', 'Hora', 'Pedido', 'Cliente', 'Telefone', 'Local', 'Recebido por', 'Forma de pagamento', 'Pago online', 'Bandeira', 'Final do cartão', 'Situação', 'Valor', 'Valor líquido', 'Nº Mercado Pago', 'Observação'];
// Texto digitado pelo cliente começando com = + - @ viraria fórmula no Excel
const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
export const operationsCsvRows = (list: Operation[]): (string | number)[][] => list.map((o) => {
  const d = new Date(o.at);
  return [d.toLocaleDateString('pt-BR'), d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }), o.number, safe(o.customer ?? ''), safe(o.phone ?? ''), o.place, safe(o.staff ?? ''), methodLabel(o.method), o.online ? 'Sim' : 'Não',
    o.brand ?? '', o.last4 ?? '', OPERATION_STATUS[o.status], o.amount, o.net ?? '', o.providerId ?? '', safe(o.detail ?? '')];
});

export async function loadOperations(from: string, to: string): Promise<Operation[]> {
  const { start, end } = periodBounds(from, to);
  if (!isSupabaseConfigured) return demoOperations(start, end);
  const [payments, deliveries, tables, profiles] = await Promise.all([
    fetchAll<Row>((a, b) => supabase.from('payments').select('id, tab_id, amount, method, status, notes, received_by, paid_at').gte('paid_at', start).lte('paid_at', end).order('id').range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('delivery_orders').select('id, order_number, order_type, status, customer_name, phone, created_at, total, payment_method, paid_at, delivered_at, cancelled_at, cancel_reason, updated_by, pix_provider_id').gte('created_at', start).lte('created_at', end).order('id').range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('restaurant_tables').select('id, number').order('id').range(a, b)),
    fetchAll<Row>((a, b) => supabase.from('profiles').select('id, name').order('id').range(a, b)),
  ]);
  const tabIds = [...new Set(payments.map((p) => p.tab_id as string).filter(Boolean))];
  const [tabs, orders, details] = await Promise.all([
    fetchByIds('tabs', 'id, table_id, customer_name, notes', 'id', tabIds),
    fetchByIds('orders', 'id, tab_id, order_number', 'tab_id', tabIds),
    fetchByIds('audit_logs', 'id, action, entity_id, new_data', 'entity_id', deliveries.filter((d) => d.pix_provider_id).map((d) => d.id as string)),
  ]);
  const tabOf = new Map(tabs.map((t) => [t.id as string, t]));
  const tableOf = new Map(tables.map((t) => [t.id as string, { number: num(t.number) }]));
  const staffOf = new Map(profiles.map((p) => [p.id as string, String(p.name)]));
  const numbersOf = groupBy(orders, 'tab_id', (o) => num(o.order_number));
  return [
    ...payments.map((p) => { const tab = tabOf.get(p.tab_id as string); return operationFromPayment(p as unknown as PaymentInput, tab as TabInfo | undefined, tableOf.get(tab?.table_id as string), numbersOf.get(p.tab_id as string) ?? [], staffOf.get(p.received_by as string) ?? null); }),
    ...deliveries.map((d) => operationFromDelivery(d as unknown as DeliveryInput, detailOf(details.filter((l) => l.entity_id === d.id), d.pix_provider_id as string | null))),
  ];
}

/** Junta os registros do Mercado Pago de um pedido (só os do pagamento que valeu). */
export function detailOf(logs: Row[], providerId: string | null): OnlineDetail {
  const out: OnlineDetail = {};
  for (const log of logs) {
    const data = (log.new_data ?? {}) as { provider_id?: string; brand?: string | null; last4?: string | null; net?: number | null };
    if (!providerId || String(data.provider_id ?? '') !== providerId) continue;
    if (log.action === 'PAGAMENTO_ONLINE_DEVOLVIDO') out.refunded = true;
    if (log.action === 'PAGAMENTO_ONLINE_DETALHE') { out.brand = data.brand ?? null; out.last4 = data.last4 ?? null; out.net = data.net ?? null; }
  }
  return out;
}

/** Demonstração: o que está na memória deste aparelho. */
function demoOperations(start: string, end: string): Operation[] {
  const inRange = (at: string) => at >= start && at <= end;
  const { payments, tabs, tables, orders } = useTableStore.getState();
  const people = new Map(useAuthStore.getState().availableProfiles.map((p) => [p.id, p.name]));
  return [
    ...payments.filter((p) => inRange(p.paid_at)).map((p) => { const tab = tabs.find((t) => t.id === p.tab_id); return operationFromPayment(p, tab, tables.find((t) => t.id === tab?.table_id), orders.filter((o) => o.tab_id === p.tab_id).map((o) => o.order_number), people.get(p.received_by) ?? null); }),
    ...useDeliveryStore.getState().deliveryOrders.filter((d) => inRange(d.created_at)).map((d) => operationFromDelivery(d as unknown as DeliveryInput, (d as { demo_online?: OnlineDetail }).demo_online)),
  ];
}
