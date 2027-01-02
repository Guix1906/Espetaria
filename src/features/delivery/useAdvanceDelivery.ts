import { useLayoutEffect, useRef } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { BRAND } from '../../lib/brand';
import { isPickupOrder } from '../../lib/deliveryStatus';
import { useAuthStore } from '../../stores/useAuthStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import type { DeliveryOrder } from '../../types/domain';
import { createTapGuard } from '../orders/orderBoard';

/** Uma trava só para o quadro todo: o cartão sai e o de baixo sobe para o mesmo lugar, então o segundo clique cairia nele. */
export const allowTap = createTapGuard();

/** Com o mais novo em cima, pedido que chega empurra os outros para baixo: o toque desse instante não vale. */
export function useNewOnTop(newest: string | undefined, enabled: boolean) {
  const seen = useRef(newest);
  useLayoutEffect(() => {
    if (enabled && newest && (!seen.current || Date.parse(newest) > Date.parse(seen.current))) allowTap.moved(Date.now());
    seen.current = newest;
  }, [newest, enabled]);
}

/** Cartão que sai do lugar (foi para "Na rua", outro aparelho confirmou) puxa os de baixo: o toque desse instante não vale. Entrar no fim não mexe em ninguém. */
export function useSteadyOrder(ids: string[], enabled: boolean) {
  const key = ids.map((id) => `${id},`).join('');
  const seen = useRef(key);
  useLayoutEffect(() => {
    if (enabled && !key.startsWith(seen.current)) allowTap.moved(Date.now());
    seen.current = key;
  }, [key, enabled]);
}

/** Leva o pedido para a próxima etapa. Na saída para entrega pergunta quem leva (no Sanduba sai direto, pedido do dono, 21/12). */
export function useAdvanceDelivery() {
  const { requestText, notify } = useFeedback();
  const updateDeliveryStatus = useDeliveryStore((s) => s.updateDeliveryStatus);
  const currentProfile = useAuthStore((s) => s.currentProfile);

  /** Devolve false quando o clique foi ignorado (repetido) ou falhou. */
  return async (order: DeliveryOrder): Promise<boolean> => {
    if (!allowTap(order, Date.now())) return false;
    try {
      if (order.status === 'CONFIRMED') {
        updateDeliveryStatus(order.id, 'PREPARING');
      } else if (order.status === 'PREPARING') {
        updateDeliveryStatus(order.id, 'READY');
      } else if (order.status === 'READY' && isPickupOrder(order)) {
        updateDeliveryStatus(order.id, 'DELIVERED');
      } else if (order.status === 'READY' && BRAND.id === 'pontox' && currentProfile.role !== 'ENTREGADOR') {
        updateDeliveryStatus(order.id, 'OUT_FOR_DELIVERY');
        notify(`Pedido #${order.order_number} saiu para entrega. Confirme quando for entregue.`, 'success');
      } else if (order.status === 'READY') {
        // Entregador: um toque só, com o próprio nome. Caixa/gerente informam quem levou.
        const driverName = currentProfile.role === 'ENTREGADOR'
          ? currentProfile.name
          : await requestText({ title: 'Saiu para entrega', label: 'Nome do entregador', confirmText: 'Confirmar saída', multiline: false, message: 'Quem está levando o pedido? O cliente recebe o aviso no WhatsApp.', initialValue: order.driver_name ?? '' });
        if (driverName) {
          updateDeliveryStatus(order.id, 'OUT_FOR_DELIVERY', driverName);
          notify(`Pedido #${order.order_number} saiu para entrega. Cliente avisado.`, 'success');
        }
      } else if (order.status === 'OUT_FOR_DELIVERY') {
        updateDeliveryStatus(order.id, 'DELIVERED');
      }
    } catch (error: unknown) {
      notify(error instanceof Error ? error.message : 'Não foi possível concluir a operação. Tente novamente.', 'error');
      return false;
    }
    return true;
  };
}
