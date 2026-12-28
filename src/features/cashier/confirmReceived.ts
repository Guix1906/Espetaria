import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { METHOD_LABELS } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import { tableLabel } from '../../lib/localTables';
import { isTabInClosing, staffNameOf } from '../../lib/staffNames';
import { tabBalance } from '../../lib/tabBalance';
import { useAuthStore } from '../../stores/useAuthStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useTableStore } from '../../stores/useTableStore';
import type { RestaurantTable, Tab } from '../../types/domain';

type ReceivedTab = Pick<Tab, 'status' | 'payment_received_by' | 'payment_received_method' | 'payment_received_amount' | 'payment_received_notes'>;

/**
 * Dá para encerrar com um toque? Só quando o que o garçom recebeu é exatamente o que falta e numa forma só.
 * Conta que mudou depois, ou com observação ("metade no PIX, metade no cartão"), passa pelo fechamento completo.
 */
export function canConfirmReceived(tab: ReceivedTab | undefined | null, due: number): boolean {
  if (!tab || !isTabInClosing(tab as Tab) || !tab.payment_received_method || tab.payment_received_amount == null) return false;
  return due > 0 && Math.round(tab.payment_received_amount * 100) === Math.round(due * 100) && !tab.payment_received_notes?.trim();
}

/**
 * Sanduba (28/12, pedido do dono): o garçom recebeu no celular e a operadora só confere e encerra.
 * `openFull` abre o fechamento completo quando um toque não basta.
 */
export function useConfirmReceived() {
  const confirm = useConfirm();
  const { notify } = useFeedback();
  return async (table: RestaurantTable, tab: Tab, names: Record<string, string>, openFull?: () => void) => {
    const due = tabBalance(tab, useTableStore.getState().payments).due;
    const method = tab.payment_received_method;
    if (!canConfirmReceived(tab, due) || !method) { openFull?.(); return; }
    const waiter = staffNameOf(tab.payment_received_by, names) ?? 'O garçom';
    const at = tab.payment_received_at ? ` às ${new Date(tab.payment_received_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : '';
    const label = METHOD_LABELS[method] ?? method;
    const ok = await confirm({
      title: `${tableLabel(table)}: entrou ${formatBRL(due)} em ${label}?`,
      message: `${waiter} recebeu do cliente${at}. Confira o pagamento antes de encerrar a mesa.`,
      confirmText: 'Sim, encerrar mesa',
      cancelText: 'Ainda não',
    });
    if (!ok) return;
    const shift = useShiftStore.getState().currentShift;
    if (!shift) { notify('Nenhum turno aberto.', 'error'); return; }
    // A conta pode ter mudado enquanto a pergunta estava na tela
    const state = useTableStore.getState();
    const current = state.tabs.find((t) => t.id === tab.id);
    if (!current || !canConfirmReceived(current, tabBalance(current, state.payments).due) || tabBalance(current, state.payments).due !== due) {
      notify('A conta desta mesa mudou. Confira de novo antes de encerrar.', 'error');
      return;
    }
    try {
      state.quickCloseTabAtomic(shift.id, tab.id, due, method, useAuthStore.getState().currentProfile.id, `Recebido pelo garçom ${waiter}`);
      notify(`${tableLabel(table)} encerrada.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Não foi possível encerrar a mesa.', 'error');
    }
  };
}
