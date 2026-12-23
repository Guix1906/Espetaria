import { BRAND } from './brand';
import type { OrderItem } from '../types/domain';

/** Depois desse tempo o aviso de "pronto para levar" some sozinho (o garçom não precisa tocar em "Servir"). */
export const READY_ALERT_MINUTES = 10;

/**
 * Na espetaria, só a churrasqueira acompanha o pedido na tela ("Espeto pronto").
 * No Sanduba do Del, cozinha e bar trabalham na fila de produção para avisar os garçons.
 */
export function isPendingProduction(item: Pick<OrderItem, 'sector' | 'status'>) {
  const pending = item.status === 'RECEIVED' || item.status === 'IN_PREPARATION';
  if (BRAND.id === 'pontox') {
    return (item.sector === 'KITCHEN' || item.sector === 'GRILL' || item.sector === 'BAR') && pending;
  }
  return item.sector === 'GRILL' && pending;
}

/** Item pronto que ainda deve aparecer como "levar à mesa". */
export function isFreshReady(item: Pick<OrderItem, 'status' | 'prepared_at' | 'updated_at'>, now = Date.now()) {
  if (item.status !== 'READY') return false;
  const at = item.prepared_at ?? item.updated_at;
  return !at || now - new Date(at).getTime() < READY_ALERT_MINUTES * 60000;
}
