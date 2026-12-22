import { orderKind } from '../../lib/deliveryStatus';
import { isPendingProduction } from '../../lib/productionStatus';
import type { DeliveryOrder, OrderItem } from '../../types/domain';

/**
 * Quadro de pedidos do Sanduba do Del (21/12, pedido do dono): Em produção → Prontos para entrega.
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

/** Botão da produção: diz para onde o pedido vai (quadro Prontos para entrega). */
export function sendLabel(order: Pick<DeliveryOrder, 'order_type' | 'notes'>): string {
  const kind = orderKind(order);
  return kind === 'DELIVERY' ? 'Mandar para entrega' : kind === 'PICKUP' ? 'Mandar para retirada' : 'Pronto para servir';
}

/** Mesa com algo ainda por fazer fica na produção; o resto (servida, conta pedida) fica em Mesas. */
export function tabStage(items: Pick<OrderItem, 'sector' | 'status'>[]): 'production' | 'tables' {
  return items.some(isPendingProduction) ? 'production' : 'tables';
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
