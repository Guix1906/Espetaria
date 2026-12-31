import { outboxSettled } from '../../lib/orderOutbox';
import { useCartStore } from '../../stores/useCartStore';

/**
 * O garçom já voltou para as mesas: espera o banco responder para só então dizer que o pedido foi enviado.
 * false = recusado (os itens voltaram para o carrinho, e há aviso próprio) ou ainda sem internet (faixa "Aguardando internet").
 */
export async function orderConfirmed(tableId: string, ms = 60_000): Promise<boolean> {
  const settled = await outboxSettled(tableId, ms);
  // A devolução ao carrinho acontece logo depois de o pedido sair da fila
  await new Promise((resolve) => setTimeout(resolve, 0));
  return settled && useCartStore.getState().getCart(tableId).length === 0;
}
