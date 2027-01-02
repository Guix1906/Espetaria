// Lógica pura do pagamento online do Sanduba do Del (testada em src/lib/__tests__/pagamento_online.test.ts).
import { isApprovedFor, mpDate, type MpPayment, type PixOrder } from '../pix-mercadopago/logic.ts';

export interface OnlinePayment extends MpPayment {
  payment_type_id?: string;
  payment_method_id?: string;
  currency_id?: string;
  card?: { last_four_digits?: string | null } | null;
  transaction_details?: { net_received_amount?: number | null } | null;
}

/** Prazo mínimo do PIX no Mercado Pago. */
export const MIN_MINUTES = 30;
export const payMinutes = (configured: unknown) => Math.max(MIN_MINUTES, Number(configured) || MIN_MINUTES);

/** Forma gravada no pedido (relatórios e nota fiscal precisam saber se foi crédito ou débito). */
export function methodOf(p: OnlinePayment): 'PIX' | 'CREDITO' | 'DEBITO' | 'CARTAO_ONLINE' {
  if (p.payment_method_id === 'pix') return 'PIX';
  if (p.payment_type_id === 'credit_card') return 'CREDITO';
  if (p.payment_type_id === 'debit_card') return 'DEBITO';
  return 'CARTAO_ONLINE';
}

/** Bandeira com o mesmo nome usado no painel (src/lib/cardBrand.ts). */
const BRANDS: Record<string, string> = { visa: 'Visa', debvisa: 'Visa', master: 'Mastercard', debmaster: 'Mastercard', elo: 'Elo', debelo: 'Elo', hipercard: 'Hipercard', amex: 'Amex' };

/** O que o Financeiro mostra do pagamento online: bandeira, final do cartão e quanto sobra depois da taxa. Nada além disso é guardado. */
export function detailOfPayment(p: OnlinePayment): { provider_id: string; brand: string | null; last4: string | null; net: number | null } {
  const card = p.payment_type_id === 'credit_card' || p.payment_type_id === 'debit_card';
  const net = Number(p.transaction_details?.net_received_amount);
  return {
    provider_id: String(p.id),
    brand: card && p.payment_method_id ? BRANDS[p.payment_method_id] ?? p.payment_method_id : null,
    last4: card && /^\d{4}$/.test(p.card?.last_four_digits ?? '') ? p.card!.last_four_digits! : null,
    net: net > 0 ? net : null,
  };
}

export type Outcome = 'release' | 'refund' | 'ignore';

/** O que fazer com um pagamento consultado no Mercado Pago. */
export function outcomeOf(p: OnlinePayment, order: Pick<PixOrder, 'id' | 'total'>): Outcome {
  if (p.external_reference !== order.id || p.id == null) return 'ignore';
  if (p.status === 'refunded' || p.status === 'charged_back') return 'refund';
  return isApprovedFor(p, order) && (p.currency_id ?? 'BRL') === 'BRL' ? 'release' : 'ignore';
}

/** Desistir depois disto: o painel volta a pedir que a equipe devolva à mão. */
export const MAX_REFUND_TRIES = 10;
export type RefundStep = 'done' | 'wait' | 'send' | 'invalid';

/**
 * Próximo passo da devolução (064). Nunca manda outra enquanto o Mercado Pago ainda processa a primeira, e nunca devolve
 * pagamento que não seja deste pedido. `refundStatus`: situação da devolução já pedida (null = nenhuma).
 */
export function refundStep(p: OnlinePayment, orderId: string, refundStatus: string | null): RefundStep {
  if (p.external_reference !== orderId) return 'invalid';
  if (p.status === 'refunded' || p.status === 'charged_back' || refundStatus === 'approved') return 'done';
  if (refundStatus && refundStatus !== 'rejected' && refundStatus !== 'cancelled') return 'wait';
  return p.status === 'approved' ? 'send' : 'invalid';
}

/** Página de cartão do Mercado Pago (Checkout Pro): aprova ou recusa na hora, sem parcelar. */
export function buildPreference(order: PixOrder & { created_at: string }, opts: { notificationUrl: string; appUrl: string; minutes: number; storeName: string }) {
  const back = `${opts.appUrl.replace(/\/$/, '')}/?pedido=${order.id}`;
  return {
    items: [{ id: order.id, title: `${opts.storeName} - Pedido #${order.order_number}`.slice(0, 100), quantity: 1, currency_id: 'BRL', unit_price: Math.round(Number(order.total) * 100) / 100 }],
    external_reference: order.id,
    notification_url: opts.notificationUrl,
    back_urls: { success: back, pending: back, failure: back },
    auto_return: 'approved',
    binary_mode: true,
    payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'bank_transfer' }, { id: 'atm' }], installments: 1 },
    expires: true,
    expiration_date_to: mpDate(new Date(new Date(order.created_at).getTime() + opts.minutes * 60_000)),
  };
}
