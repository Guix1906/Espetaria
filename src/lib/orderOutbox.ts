import { create } from 'zustand';
import { appStorage } from './storage';
import { callRpc, useRemoteErrorStore } from './remote';
import type { CartItem } from '../stores/useCartStore';

/**
 * Pedidos a caminho do banco. Ficam guardados no aparelho até o banco confirmar: se a internet cair,
 * a tela recarregar ou o celular fechar o navegador no meio do envio, o pedido sai depois.
 * A chave de idempotência é sempre a mesma, então repetir nunca duplica o pedido.
 */
export interface OutboxOrder {
  /** Id do pedido */
  id: string;
  tableId: string;
  /** "Mesa 05" ou o nome do cliente, para os avisos */
  label: string;
  args: Record<string, unknown>;
  /** Para devolver ao carrinho se o banco recusar */
  cart: CartItem[];
  at: number;
}

export interface PendingOrder { id: string; tableId: string; label: string; waiting: boolean }

/** Cada loja tem o seu endereço, então o armazenamento já é separado. */
const KEY = 'ponto_pedidos_a_enviar';
/** Insiste por cerca de 10 minutos sem internet antes de devolver ao carrinho. */
const RETRIES = 80;
/** Pedido guardado há mais tempo que isso não vai sozinho para a cozinha: volta ao carrinho para o garçom decidir. */
export const OUTBOX_MAX_AGE_MS = 15 * 60_000;

export const usePendingOrders = create<{ pending: PendingOrder[] }>(() => ({ pending: [] }));

export function readOutbox(): OutboxOrder[] {
  try {
    const list = JSON.parse(appStorage.getItem(KEY) ?? '[]') as OutboxOrder[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
const writeOutbox = (list: OutboxOrder[]) => (list.length ? appStorage.setItem(KEY, JSON.stringify(list)) : appStorage.removeItem(KEY));

export const isOrderPending = (orderId: string) => usePendingOrders.getState().pending.some((p) => p.id === orderId);

/** Envia o pedido e só devolve quando o banco confirmar (dados) ou recusar (null). `before` = abertura da comanda ainda a caminho. */
export async function sendOrder(order: OutboxOrder, before?: Promise<unknown>): Promise<{ order_id: string; order_number: number } | null> {
  writeOutbox([...readOutbox().filter((o) => o.id !== order.id), order]);
  const { id, tableId, label } = order;
  usePendingOrders.setState((s) => ({ pending: [...s.pending.filter((p) => p.id !== id), { id, tableId, label, waiting: false }] }));
  try {
    await before;
    return await callRpc<{ order_id: string; order_number: number }>('create_order_atomic', order.args, 'TableStore', RETRIES, () => {
      if (usePendingOrders.getState().pending.some((p) => p.id === id && !p.waiting)) {
        usePendingOrders.setState((s) => ({ pending: s.pending.map((p) => (p.id === id ? { ...p, waiting: true } : p)) }));
      }
    });
  } finally {
    writeOutbox(readOutbox().filter((o) => o.id !== id));
    usePendingOrders.setState((s) => ({ pending: s.pending.filter((p) => p.id !== id) }));
  }
}

let replayed = false;

/** Ao abrir o sistema: termina de enviar o que ficou no caminho da última vez. Devolve true se algum pedido entrou. */
export async function replayOutbox(restore: (tableId: string, items: CartItem[]) => void, now = Date.now()): Promise<boolean> {
  if (replayed) return false;
  replayed = true;
  let sent = false;
  for (const order of readOutbox()) {
    if (isOrderPending(order.id)) continue;
    const old = now - order.at > OUTBOX_MAX_AGE_MS;
    if (old) writeOutbox(readOutbox().filter((o) => o.id !== order.id));
    const result = old ? null : await sendOrder(order);
    if (result) { sent = true; continue; }
    const reason = old ? 'Ele ficou guardado por muito tempo.' : useRemoteErrorStore.getState().lastError ?? '';
    restore(order.tableId, order.cart);
    useRemoteErrorStore.setState({ lastError: `Confira o pedido de ${order.label}: ele pode NÃO ter sido enviado. ${reason} Os itens voltaram para o carrinho.` });
  }
  return sent;
}

/** Só para os testes. */
export function resetOutboxForTests() { replayed = false; writeOutbox([]); usePendingOrders.setState({ pending: [] }); }
