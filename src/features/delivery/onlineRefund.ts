/**
 * Cancelou em até 1 hora do pagamento online, o dinheiro volta sozinho; passou de 1 hora, não volta (Sanduba, 01/01, regra do
 * dono). Quem decide é o banco (supabase/pontox/064_cancelamento_com_devolucao.sql); aqui é o que as telas mostram.
 */
import { useCallback, useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useLivePolling } from '../../lib/useLivePolling';
import type { DeliveryOrder } from '../../types/domain';

export const REFUND_WINDOW_MS = 3_600_000;
type PaidOrder = Pick<DeliveryOrder, 'paid_at'> & { pix_provider_id?: string | null; cancelled_at?: string | null };

const paidOnline = (o: PaidOrder) => Boolean(o.paid_at && o.pix_provider_id);
/** Ainda dá para cancelar e o dinheiro voltar sozinho. */
export const refundsOnCancel = (o: PaidOrder, now = Date.now()) => paidOnline(o) && now - Date.parse(o.paid_at!) < REFUND_WINDOW_MS;
/** Cancelado depois de 1 hora do pagamento: pela regra da loja, não devolve. (Pago DEPOIS de cancelado não é este caso.) */
export const cancelledTooLate = (o: PaidOrder) => paidOnline(o) && !!o.cancelled_at && Date.parse(o.cancelled_at) - Date.parse(o.paid_at!) >= REFUND_WINDOW_MS;

export type RefundStatus = 'PENDING' | 'DONE' | 'FAILED';
export interface Cancellation { /** Até quando o cliente pode cancelar; null = não pode. */ until: string | null; refund: RefundStatus | null; amount: number }

export const REFUND_TEXT: Record<RefundStatus, (amount: string, pix: boolean) => string> = {
  PENDING: (amount, pix) => `Estamos devolvendo ${amount}. ${pix ? 'Cai na conta que fez o PIX, normalmente em poucos minutos.' : 'No cartão, aparece na fatura.'}`,
  DONE: (amount, pix) => `Devolvemos ${amount}. ${pix ? 'O dinheiro voltou para a conta que fez o PIX.' : 'No cartão, aparece na fatura.'}`,
  FAILED: (amount) => `A devolução de ${amount} não saiu sozinha. Fale com a loja, que resolve com você.`,
};

/** Prazo e devolução do pedido na página do cliente. */
export function useCancellation(order: DeliveryOrder): { info: Cancellation | null; reload: () => Promise<void> } {
  const [info, setInfo] = useState<Cancellation | null>(null);
  const online = (order as PaidOrder).pix_provider_id;
  const load = useCallback(async () => {
    if (!isSupabaseConfigured) {
      const open = order.status === 'PREPARING' && refundsOnCancel(order as PaidOrder);
      setInfo({ until: open ? new Date(Date.parse(order.paid_at!) + REFUND_WINDOW_MS).toISOString() : null, refund: order.status === 'CANCELLED' && online ? 'PENDING' : null, amount: order.total });
      return;
    }
    const { data, error } = await supabase.rpc('get_order_cancellation', { p_order_id: order.id });
    const d = data as { until: string | null; refund: RefundStatus | null; amount: number } | null;
    if (!error && d) setInfo({ until: d.until, refund: d.refund, amount: Number(d.amount) });
  }, [order.id, order.status, order.paid_at, order.total, online]);
  useEffect(() => { void load(); }, [load]);
  // Enquanto dá para cancelar ou a devolução está saindo; senão, para de perguntar
  useLivePolling(load, info?.refund === 'PENDING' ? 5_000 : 30_000, isSupabaseConfigured && (!!info?.until || info?.refund === 'PENDING'));
  return { info, reload: load };
}

/** Cancela e pede a devolução. Devolve o problema em uma frase, ou null se deu certo. */
export async function cancelAsCustomer(orderId: string): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await supabase.functions.invoke('pagamento-online?action=cancel', { body: { order_id: orderId } });
  const res = (data ?? {}) as { ok?: boolean; message?: string };
  if (res.ok) return null;
  return (!error && res.message) || 'Não conseguimos cancelar agora. Confira a internet e tente de novo, ou fale com a loja.';
}
