import { useState } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { supabase } from '../../lib/supabase';
import type { DeliveryOrder } from '../../types/domain';

/** 2ª via do pedido de entrega ou retirada (Sanduba, 042): pergunta qual papel e só diz que foi quando o banco confirma. */
export function useReprintDelivery() {
  const { requestChoice, notify } = useFeedback();
  const [busy, setBusy] = useState(false);
  const reprint = async (order: DeliveryOrder) => {
    if (busy) return;
    const what = await requestChoice({
      title: `Reimprimir pedido #${order.order_number}`,
      message: 'Sai na impressora marcado como 2ª via.',
      choices: [
        { value: 'ALL', label: 'Os dois cupons' },
        { value: 'KITCHEN', label: 'Só o da cozinha' },
        { value: 'CUSTOMER', label: order.order_type === 'PICKUP' ? 'Só o do cliente' : 'Só o da entrega' },
      ],
    });
    if (!what) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('reprint_delivery_order', { p_order_id: order.id, p_what: what });
      if (error) throw error;
      notify(`Pedido #${order.order_number} enviado para a impressora.`, 'success');
    } catch (e) {
      const message = (e as { message?: string }).message ?? '';
      notify(/fetch|network|timeout|abort|load failed/i.test(message) ? 'Sem resposta do servidor. Confira a internet e veja se o cupom saiu antes de tentar de novo.' : message || 'Não foi possível reimprimir.', 'error');
    } finally { setBusy(false); }
  };
  return { reprint, busy };
}
