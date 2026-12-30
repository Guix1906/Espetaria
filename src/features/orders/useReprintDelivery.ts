import { useState } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { supabase } from '../../lib/supabase';
import type { DeliveryOrder } from '../../types/domain';

/** 2ª via do pedido de entrega ou retirada (Sanduba): um cupom só, o completo (044), e só diz que foi quando o banco confirma. */
export function useReprintDelivery() {
  const { notify } = useFeedback();
  const [busy, setBusy] = useState(false);
  const reprint = async (order: DeliveryOrder) => {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('reprint_delivery_order', { p_order_id: order.id, p_what: 'CUSTOMER' });
      if (error) throw error;
      notify(`Pedido #${order.order_number} enviado para a impressora.`, 'success');
    } catch (e) {
      const message = (e as { message?: string }).message ?? '';
      notify(/fetch|network|timeout|abort|load failed/i.test(message) ? 'Sem resposta do servidor. Confira a internet e veja se o cupom saiu antes de tentar de novo.' : message || 'Não foi possível reimprimir.', 'error');
    } finally { setBusy(false); }
  };
  return { reprint, busy };
}
