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

/** Pedido de mesa sai sozinho da tela da churrasqueira depois desse tempo (cozinha à la carte do Sanduba: 120 min). */
export const SALON_PRODUCTION_MINUTES = BRAND.id === 'pontox' ? 120 : 30;

/**
 * Item de mesa que ainda segura a comanda em "Em produção" no quadro.
 * Sabor da Carne: quase nunca alguém toca em "Espeto pronto", então vale a regra da churrasqueira (30 min)
 * e mesa com a conta pedida já não está em produção. Sanduba: só sai quando a equipe marca.
 */
export function isOnBoardProduction(item: Pick<OrderItem, 'sector' | 'status' | 'created_at'>, bill: boolean, now: number) {
  if (!isPendingProduction(item)) return false;
  if (BRAND.id === 'pontox') return true;
  return !bill && now - new Date(item.created_at).getTime() <= SALON_PRODUCTION_MINUTES * 60000;
}

/** Item pronto que ainda deve aparecer como "levar à mesa". */
export function isFreshReady(item: Pick<OrderItem, 'status' | 'prepared_at' | 'updated_at'>, now = Date.now()) {
  if (item.status !== 'READY') return false;
  const at = item.prepared_at ?? item.updated_at;
  return !at || now - new Date(at).getTime() < READY_ALERT_MINUTES * 60000;
}
