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
  /** Mesa aberta sem internet: a abertura vai junto, senão o pedido reenviado não acharia a comanda. */
  open?: Record<string, unknown>;
  /** Para devolver ao carrinho se o banco recusar */
  cart: CartItem[];
  at: number;
}

export interface PendingOrder { id: string; tableId: string; label: string; waiting: boolean }

/** Cada loja tem o seu endereço, então o armazenamento já é separado. */
const KEY = 'ponto_pedidos_a_enviar';
/** Insiste por cerca de 30 minutos sem internet (uma tentativa a cada 8 s) antes de devolver ao carrinho. */
export const RETRIES = 225;
/** Pedido guardado há mais tempo que isso não vai sozinho para a cozinha: volta ao carrinho para o garçom decidir. */
export const OUTBOX_MAX_AGE_MS = 30 * 60_000;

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

/** Espera o pedido desta mesa sair da fila. false = ainda sem internet (ele continua guardado e sai sozinho). */
export function outboxSettled(tableId: string, ms = 6000): Promise<boolean> {
  const waiting = () => usePendingOrders.getState().pending.some((p) => p.tableId === tableId);
  if (!waiting()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (settled: boolean) => { stop(); clearTimeout(timer); resolve(settled); };
    const stop = usePendingOrders.subscribe(() => { if (!waiting()) finish(true); });
    const timer = setTimeout(() => finish(false), ms);
  });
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
    // Reabrir a mesma comanda é seguro: se ela já entrou no banco, o pedido segue do mesmo jeito
    const opening = !old && order.open ? callRpc('open_tab_atomic', order.open, 'TableStore', RETRIES) : undefined;
    const result = old ? null : await sendOrder(order, opening);
    if (result) { if (opening) useRemoteErrorStore.setState({ lastError: null }); sent = true; continue; }
    const reason = old ? 'Ele ficou guardado por muito tempo.' : useRemoteErrorStore.getState().lastError ?? '';
    restore(order.tableId, order.cart);
    useRemoteErrorStore.setState({ lastError: `Confira o pedido de ${order.label}: ele pode NÃO ter sido enviado. ${reason} Os itens voltaram para o carrinho.` });
  }
  return sent;
}

/** Só para os testes. */
export function resetOutboxForTests() { replayed = false; writeOutbox([]); usePendingOrders.setState({ pending: [] }); }
