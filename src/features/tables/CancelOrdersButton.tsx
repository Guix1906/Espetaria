import { Trash2 } from 'lucide-react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { BRAND } from '../../lib/brand';
import { askReturnToStock } from '../../lib/askReturnToStock';
import { formatBRL } from '../../lib/formatters';
import { isLocalTable, tableShortLabel } from '../../lib/localTables';
import { tabBalance } from '../../lib/tabBalance';
import { useAuthStore } from '../../stores/useAuthStore';
import { useStockStore } from '../../stores/useStockStore';
import { useTableStore } from '../../stores/useTableStore';
import type { RestaurantTable, Tab } from '../../types/domain';

/** "Deixar a mesa aberta" depende da cancel_tab_items (supabase/pontox/034). Ligar só depois de aplicar a 034 no banco. */
const CAN_KEEP_OPEN: boolean = false;

/**
 * "Cancelar pedidos" na tela da mesa (Sanduba, 28/12, pedido do dono): todos os itens de uma vez, sem excluir um por um.
 * Só proprietário e gerente, no computador (o celular do garçom não altera o que já foi lançado).
 */
export function CancelOrdersButton({ table, tab, onDone }: { table: RestaurantTable; tab: Tab; onDone: (freed: boolean) => void }) {
  const role = useAuthStore((s) => s.currentProfile.role);
  const { notify, requestText, requestChoice } = useFeedback();
  const items = useTableStore.getState().getTabOrderItems(tab.id).filter((i) => i.status !== 'CANCELLED');
  if (BRAND.id !== 'pontox' || !['MASTER', 'GERENTE'].includes(role) || !items.length) return null;

  const run = async () => {
    const name = tableShortLabel(table, tab.customer_name);
    const units = items.reduce((sum, i) => sum + i.quantity, 0);
    const paid = tabBalance(tab, useTableStore.getState().payments).paid;
    const answer = await requestChoice({
      title: `Cancelar todos os pedidos? ${name}`,
      message: `${units} ${units === 1 ? 'item' : 'itens'}, ${formatBRL(tab.total)}. A cozinha recebe o aviso para não preparar.${paid > 0 ? ` O pagamento de ${formatBRL(paid)} é estornado: devolva ao cliente.` : ''}`,
      choices: [
        { value: 'free', label: isLocalTable(table) ? 'Cancelar tudo e encerrar' : 'Cancelar tudo e liberar a mesa' },
        // Com pagamento lançado, a conta ficaria com dinheiro e sem item
        ...(paid > 0 || !CAN_KEEP_OPEN ? [] : [{ value: 'keep', label: 'Cancelar tudo e deixar a mesa aberta' }]),
        { value: 'no', label: 'Não cancelar' },
      ],
    });
    if (answer !== 'free' && answer !== 'keep') return;
    const reason = await requestText({ title: 'Por que cancelar?', label: 'Motivo', message: 'Fica registrado na auditoria.', initialValue: 'Cliente desistiu', confirmText: 'Cancelar pedidos', danger: true });
    if (!reason?.trim()) return;
    let returnStock: boolean | undefined;
    const products = useStockStore.getState().products;
    const cooking = items.filter((i) => i.status === 'IN_PREPARATION' && products.find((p) => p.id === i.product_id)?.tracks_stock).reduce((sum, i) => sum + i.quantity, 0);
    if (cooking > 0) {
      const back = await askReturnToStock(requestChoice, cooking === 1 ? '1 item' : `${cooking} itens`);
      if (back === null) return;
      returnStock = back;
    }
    try {
      const store = useTableStore.getState(), me = useAuthStore.getState().currentProfile.id;
      if (answer === 'free') store.voidTabAtomic(tab.id, reason.trim(), me, returnStock);
      else store.cancelTabItems(tab.id, reason.trim(), me, returnStock);
      notify(answer === 'free' ? `Pedidos cancelados. ${name} liberada.` : `Pedidos cancelados. ${name} continua aberta.`, 'success');
      onDone(answer === 'free');
    } catch (error: unknown) {
      notify(error instanceof Error ? error.message : 'Não foi possível cancelar os pedidos.', 'error');
    }
  };

  return <button type="button" onClick={() => void run()} className="btn-danger-soft min-h-[44px] w-full text-base"><Trash2 className="h-4 w-4" aria-hidden="true" />Cancelar pedidos</button>;
}
