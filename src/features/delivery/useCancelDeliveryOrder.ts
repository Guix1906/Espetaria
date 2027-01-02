import { useFeedback } from '../../components/ui/FeedbackProvider';
import { askReturnToStock } from '../../lib/askReturnToStock';
import { BRAND } from '../../lib/brand';
import { hasGrillItems } from '../../lib/deliveryStatus';
import { formatBRL } from '../../lib/formatters';
import { useAuthStore } from '../../stores/useAuthStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import type { DeliveryOrder } from '../../types/domain';
import { refundsOnCancel } from './onlineRefund';

/** Sanduba (01/01, regra do dono): quem cancela precisa saber se o dinheiro volta, porque não dá para desfazer. */
export function moneyNote(order: DeliveryOrder, now = Date.now()): string {
  if (BRAND.id !== 'pontox' || !order.paid_at || !(order as { pix_provider_id?: string | null }).pix_provider_id) return '';
  return refundsOnCancel(order, now) ? ` O cliente pagou ${formatBRL(order.total)} pelo site: ao cancelar, o dinheiro volta sozinho para ele.` : ' Já passou de 1 hora do pagamento: o dinheiro não volta para o cliente.';
}

/**
 * Cancelar pedido de delivery/retirada (mesma regra do banco, cancel_delivery_order):
 * gerência e caixa logados; pede motivo e, se estiver na brasa, se volta ao estoque.
 * Nada é apagado: o pedido fica como cancelado e registrado na auditoria.
 */
export function useCancelDeliveryOrder() {
  const { requestText, requestChoice, notify } = useFeedback();
  const { currentProfile, isAuthenticated } = useAuthStore();
  const canCancel = isAuthenticated && ['MASTER', 'GERENTE', 'CAIXA'].includes(currentProfile.role);
  const isCancellable = (order: DeliveryOrder) => order.status !== 'DELIVERED' && order.status !== 'CANCELLED';

  const cancel = async (order: DeliveryOrder) => {
    try {
      const reason = await requestText({ title: `Cancelar pedido #${order.order_number}`, label: 'Motivo do cancelamento', confirmText: 'Cancelar pedido', danger: true, message: `O pedido sai da fila e da produção e fica registrado como cancelado.${moneyNote(order)}`, initialValue: 'Desistência do cliente' });
      if (!reason) return false;
      let returnStock: boolean | undefined;
      if (order.status === 'PREPARING' && hasGrillItems(order)) {
        const answer = await askReturnToStock(requestChoice, `pedido #${order.order_number}`);
        if (answer === null) return false;
        returnStock = answer;
      }
      useDeliveryStore.getState().cancelDeliveryOrderAtomic(order.id, reason, currentProfile.id, returnStock);
      notify(`Pedido #${order.order_number} cancelado.`, 'success');
      return true;
    } catch (error: unknown) {
      notify(error instanceof Error ? error.message : 'Não foi possível cancelar o pedido. Tente novamente.', 'error');
      return false;
    }
  };

  return { canCancel, isCancellable, cancel };
}
