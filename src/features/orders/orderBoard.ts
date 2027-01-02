import { orderKind } from '../../lib/deliveryStatus';
import type { DeliveryOrder, Order, OrderItem, Tab, WhatsAppMessage } from '../../types/domain';

/**
 * Quadro de pedidos das duas lojas (Sanduba 21/12, Sabor da Carne 27/12): Em produção → Prontos para entrega.
 * O pedido só muda de quadro quando a equipe toca no botão do cartão.
 */
export type OrderStage = 'awaiting' | 'production' | 'ready' | 'out';

export function orderStage(status: DeliveryOrder['status']): OrderStage | null {
  switch (status) {
    case 'AWAITING_PAYMENT': return 'awaiting';
    case 'PENDING':
    case 'CONFIRMED':
    case 'PREPARING': return 'production';
    case 'READY': return 'ready';
    case 'OUT_FOR_DELIVERY': return 'out';
    default: return null;
  }
}

/** Quadro roxo: quem saiu continua no mesmo lugar, até alguém confirmar a entrega (pedido do dono, 21/12). */
export const isReadyColumn = (status: DeliveryOrder['status']) => ['ready', 'out'].includes(orderStage(status) ?? '');

/** Produção do Sanduba (01/01, pedido do dono): o pedido mais novo em cima. Na mesa vale o último envio, então quem pede de novo volta ao topo. */
export const newestFirst = (a: string, b: string) => Date.parse(b) - Date.parse(a);

/** Ordem de chegada no quadro roxo: os novos entram embaixo e ninguém muda de lugar. */
export const byReadyTime = (a: Pick<DeliveryOrder, 'ready_at' | 'created_at'>, b: Pick<DeliveryOrder, 'ready_at' | 'created_at'>) => (a.ready_at ?? a.created_at).localeCompare(b.ready_at ?? b.created_at);

/**
 * Sanduba (28/12, pedido do dono): pediu a conta (ou já pagou), o que foi pedido antes disso já foi servido e sai de
 * "Em produção" sozinho. O que a mesa pedir depois da conta entra de novo na produção.
 */
export function servedByBill(item: Pick<OrderItem, 'created_at'>, tab: Pick<Tab, 'bill_requested_at' | 'payment_received_at'>, waitingBill: boolean): boolean {
  const asked = [tab.bill_requested_at, tab.payment_received_at].filter((at): at is string => !!at).map((at) => Date.parse(at));
  if (!asked.length) return waitingBill;
  return Date.parse(item.created_at) <= Math.max(...asked);
}

/**
 * Sanduba (28/12, pedido do dono): a mesa é um cartão só. O que foi lançado depois entra nele, na ordem de envio, e o
 * primeiro item de cada acréscimo leva o horário (`addedAt`). Envio todo cancelado não conta como o primeiro.
 */
export function withAdditions<I extends Pick<OrderItem, 'order_id'>>(tabOrders: Pick<Order, 'id' | 'created_at'>[], all: Pick<OrderItem, 'order_id' | 'status'>[], items: I[]): (I & { addedAt?: string })[] {
  const alive = new Set(all.filter((i) => i.status !== 'CANCELLED').map((i) => i.order_id));
  return tabOrders.filter((o) => alive.has(o.id)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .flatMap((o, sent) => items.filter((i) => i.order_id === o.id).map((i, n) => ({ ...i, addedAt: sent > 0 && n === 0 ? o.created_at : undefined })));
}

export type TableNeed = 'received' | 'bill' | 'ready' | 'preparing' | 'none';
const NEED_ORDER: Record<TableNeed, number> = { received: 0, bill: 1, ready: 2, preparing: 3, none: 3 };
/** Coluna Mesas do Sanduba: quem precisa de alguém agora fica em cima (pagou, pediu a conta, item pronto); o resto por número. */
export const byTableNeed = (a: { need: TableNeed; number: number }, b: { need: TableNeed; number: number }) => NEED_ORDER[a.need] - NEED_ORDER[b.need] || a.number - b.number;

/**
 * Coluna de prontos do Sanduba (02/01, aprovado pelo dono; substitui a regra de 21/12 de não mudar de lugar): em cima quem ainda
 * espera, o mais antigo primeiro; embaixo quem já saiu, na ordem da saída. O toque no instante da mudança não vale (`useSteadyOrder`).
 */
export function readyGroups<O extends Pick<DeliveryOrder, 'status' | 'ready_at' | 'created_at' | 'dispatched_at'>>(orders: O[]): { title: string; orders: O[] }[] {
  const left = (o: O) => Date.parse(o.dispatched_at ?? '') || Infinity;
  return [
    { title: 'Esperando sair', orders: orders.filter((o) => orderStage(o.status) === 'ready').sort(byReadyTime) },
    { title: 'Na rua', orders: orders.filter((o) => orderStage(o.status) === 'out').sort((a, b) => (left(a) === left(b) ? byReadyTime(a, b) : left(a) - left(b))) },
  ].filter((g) => g.orders.length > 0);
}

const REPEAT_MS = 700;
const CONFIRM_AFTER_MS = 3000;
/**
 * Protege contra clique repetido: o botão muda de "Saiu para entrega" para "Confirmar entrega" no mesmo
 * lugar, e um clique duplo encerrava a entrega sem querer.
 */
export function createTapGuard() {
  let last = -Infinity;
  const left = new Map<string, number>();
  /** `together`: entregas que saem no mesmo toque; em todas o "Confirmar entrega" espera igual. */
  const allow = (order: Pick<DeliveryOrder, 'id' | 'status'>, now: number, together: string[] = []): boolean => {
    if (now - last < REPEAT_MS) return false;
    if (order.status === 'OUT_FOR_DELIVERY' && now - (left.get(order.id) ?? -Infinity) < CONFIRM_AFTER_MS) return false;
    last = now;
    if (order.status === 'READY') [order.id, ...together].forEach((id) => left.set(id, now));
    return true;
  };
  /** Os cartões acabaram de andar sozinhos (entrou pedido novo em cima): o toque deste instante era para outro cartão. */
  return Object.assign(allow, { moved: (now: number) => { last = Math.max(last, now); } });
}

/** Botão da produção: diz para onde o pedido vai (quadro Prontos para entrega). */
export function sendLabel(order: Pick<DeliveryOrder, 'order_type' | 'notes'>): string {
  const kind = orderKind(order);
  return kind === 'DELIVERY' ? 'Mandar para entrega' : kind === 'PICKUP' ? 'Mandar para retirada' : 'Pronto para servir';
}

/** Quanto do prazo já passou, para a barra do cartão. */
export function deadline(createdAt: string, limitMinutes: number, now: number) {
  const elapsed = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60000));
  const left = limitMinutes - elapsed;
  return {
    percent: limitMinutes > 0 ? Math.min(100, Math.round((elapsed / limitMinutes) * 100)) : 100,
    level: left < 0 ? 'late' as const : elapsed >= limitMinutes * 0.75 ? 'soon' as const : 'ok' as const,
    text: left < 0 ? `Atrasado ${-left} min` : left === 0 ? 'Vence agora' : `Faltam ${left} min`,
  };
}

/* ---------- cartão do Sanduba (01/01, aprovado pelo dono) ---------- */

/** Próxima etapa do pedido. */
export function nextStep(order: Pick<DeliveryOrder, 'status' | 'order_type' | 'notes'>): 'READY' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | null {
  switch (orderStage(order.status)) {
    case 'production': return 'READY';
    case 'ready': return orderKind(order) === 'DELIVERY' ? 'OUT_FOR_DELIVERY' : 'DELIVERED';
    case 'out': return 'DELIVERED';
    default: return null;
  }
}

/** "Troco p/ 100" e "Tem recado": o que a operadora precisa saber sem abrir o pedido. */
export function orderFlags(order: Pick<DeliveryOrder, 'order_type' | 'notes' | 'payment_method' | 'paid_at' | 'cash_change_for' | 'total'>): { change: string | null; message: string | null } {
  const change = Number(order.cash_change_for);
  const needsChange = order.payment_method === 'DINHEIRO' && !order.paid_at && change > Number(order.total);
  return {
    change: needsChange ? `Troco p/ ${change.toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(change) ? 0 : 2 })}` : null,
    message: (orderKind(order) === 'DELIVERY' && order.notes?.trim()) || null,
  };
}

/**
 * O cliente já foi avisado desta etapa? (Sanduba, 01/01, pedido do dono: o aviso sai sozinho por um dos dois números e ninguém
 * via.) `lines`: final de cada número, para saber em qual celular olhar. null = esta etapa não mandou aviso.
 */
export function clientNotice(order: Pick<DeliveryOrder, 'id' | 'status'>, messages: WhatsAppMessage[], lines: Record<number, string>, now: number): { text: string; level: 'ok' | 'soon' | 'late' } | null {
  const event = order.status === 'READY' || order.status === 'OUT_FOR_DELIVERY' ? order.status : null;
  const message = event && messages.find((m) => m.delivery_order_id === order.id && m.event === event);
  if (!message || message.status === 'SKIPPED') return null;
  if (message.status === 'FAILED') return { text: 'Aviso não saiu', level: 'late' };
  if (message.status !== 'SENT') return now - Date.parse(message.created_at) < 60_000 ? { text: 'Avisando o cliente', level: 'ok' } : { text: 'Aviso ainda não saiu', level: 'soon' };
  const at = new Date(message.sent_at ?? message.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const line = message.line ? lines[message.line] : undefined;
  return { text: `Avisado ${at}${line ? ` pelo ${line}` : ''}`, level: 'ok' };
}

/** Minutos que o pedido pronto está esperando para sair. Âmbar com 10, vermelho com 20: a comida esfria. */
export function readyWait(readyAt: string | null | undefined, now: number): { minutes: number; level: 'ok' | 'soon' | 'late' } | null {
  const at = Date.parse(readyAt ?? '');
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  return { minutes, level: minutes >= 20 ? 'late' : minutes >= 10 ? 'soon' : 'ok' };
}
