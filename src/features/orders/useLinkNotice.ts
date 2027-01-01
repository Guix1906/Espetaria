import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

/** SENDING: saindo agora. SENT: o WhatsApp aceitou. MANUAL: não saiu, a atendente manda pelo botão. */
export type LinkNotice = 'SENDING' | 'SENT' | 'MANUAL';

const EVERY_MS = 1500;
/** O envio leva de 1 a 3 s. Passou disto, a atendente não fica esperando. */
export const LINK_WAIT_MS = 20_000;

/** Situação do link na fila (pura, testada). `row` null = ainda não entrou na fila. */
export function linkNoticeOf(row: { status: string; last_error?: string | null } | null | undefined, waitedMs: number): LinkNotice {
  if (row?.status === 'SENT') return 'SENT';
  if (row && (row.status === 'FAILED' || row.status === 'SKIPPED' || row.last_error)) return 'MANUAL';
  return waitedMs >= LINK_WAIT_MS ? 'MANUAL' : 'SENDING';
}

/** Acompanha o link de pagamento que o banco mandou sozinho para o cliente. Continua olhando depois do prazo: a fila tenta de novo. */
export function useLinkNotice(orderId: string | null): LinkNotice {
  const [notice, setNotice] = useState<LinkNotice>('SENDING');
  useEffect(() => {
    setNotice(isSupabaseConfigured ? 'SENDING' : 'MANUAL');
    if (!orderId || !isSupabaseConfigured) return undefined;
    const since = Date.now();
    let timer = 0;
    let alive = true;
    const look = async () => {
      const { data } = await supabase.from('whatsapp_outbox').select('status, last_error').eq('delivery_order_id', orderId).eq('event', 'PAYMENT_LINK').maybeSingle();
      if (!alive) return;
      const waited = Date.now() - since;
      const now = linkNoticeOf(data, waited);
      setNotice(now);
      if (now !== 'SENT') timer = window.setTimeout(() => void look(), waited > LINK_WAIT_MS ? 10_000 : EVERY_MS);
    };
    void look();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [orderId]);
  return notice;
}
