/** Quais pedidos fazem o sininho tocar. Puro e testado; quem toca é o NewOrderChime. */
import { isDineInOrder } from '../../lib/deliveryStatus';
import type { DeliveryOrder } from '../../types/domain';

type ChimeOrder = Pick<DeliveryOrder, 'id' | 'status' | 'notes'> & { source?: string | null };

/**
 * Entrega ou retirada que o cliente fez e ainda está para preparar. Esperando o pagamento não conta (toca quando pagar);
 * o que a própria operadora lançou também não.
 */
export const isNewForStore = (o: ChimeOrder) => ['PENDING', 'CONFIRMED', 'PREPARING'].includes(o.status) && o.source !== 'PAINEL' && !isDineInOrder(o);
export const ringingOrders = <T extends ChimeOrder>(orders: T[], seen: ReadonlySet<string>): T[] => orders.filter((o) => isNewForStore(o) && !seen.has(o.id));

/** Tempo entre um toque e outro, e quanto o primeiro toca antes de um clique valer como "vi": quem já estava digitando ouve pelo menos uma vez. */
export const REPEAT_MS = 5000;
export const MIN_RING_MS = 2000;

const KEY = 'ponto_pedidos_vistos';
const LIMIT = 200;
/** null = primeira vez neste aparelho: o que já está na tela não toca. */
export function readSeen(): Set<string> | null {
  try { const raw = localStorage.getItem(KEY); return raw ? new Set(JSON.parse(raw) as string[]) : null; } catch { return null; }
}
export function saveSeen(seen: ReadonlySet<string>) {
  try { localStorage.setItem(KEY, JSON.stringify([...seen].slice(-LIMIT))); } catch { /* sem espaço: vale até recarregar */ }
}
