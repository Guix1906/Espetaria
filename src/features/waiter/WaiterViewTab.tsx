import { tableLabel } from '../../lib/localTables';
import { BRAND } from '../../lib/brand';
import {
  CheckCircle2,
  Printer,
  Receipt,
  Users,
  CreditCard,
  X,
  ArrowLeftRight,
  Pencil,
  Plus,
} from 'lucide-react';
import React from 'react';
import { Dialog } from '../../components/ui/Dialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { usePrintStore } from '../../stores/usePrintStore';
import { formatBRL } from '../../lib/formatters';
import { isFreshReady } from '../../lib/productionStatus';
import { canCloseTabs } from '../../lib/tabPermissions';
import { paymentConfirmed, useTableStore } from '../../stores/useTableStore';
import { METHOD_LABELS } from '../../lib/financeData';
import { perPersonShare, useTabBalance } from '../../lib/tabBalance';
import { usePendingOrders } from '../../lib/orderOutbox';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCartStore } from '../../stores/useCartStore';
import { TabItemsPanel } from './TabItemsPanel';
import { TableBill } from './TableBill';
import { CancelOrdersButton } from '../tables/CancelOrdersButton';
import { WaiterReceivePaymentSheet } from './WaiterReceivePaymentSheet';
import { firstName, isTabInClosing, receiptSummary, staffNameOf, useStaffNameMap } from '../../lib/staffNames';
import { RestaurantTable, OrderItem } from '../../types/domain';
import type { PaymentMethod } from '../../types/enums';

interface WaiterViewTabProps {
  table: RestaurantTable;
  isOpen: boolean;
  onClose: () => void;
  onRequestBill: () => void;
  onSettleTab?: () => void;
  onTransferTable?: () => void;
  /** Celular do garçom no Sanduba: sem alterar o que já foi lançado. */
  locked?: boolean;
  /** Sanduba: a conta abriu direto ao tocar na mesa; "Adicionar itens" vai para o cardápio e o X volta às mesas. */
  onAddItems?: () => void;
  /** Sanduba no computador: "Adicionar itens" abre a mesma tela do Lançar pedido, somando nesta conta (29/12). */
  onLaunchItems?: () => void;
  /** Sanduba: o garçom recebeu tudo e a mesa foi liberada: volta para a lista de mesas. */
  onFinished?: () => void;
}

/** Onde sai a conta da mesa: o Sanduba só tem a impressora da cozinha. */
const billPrinter = BRAND.id === 'pontox' ? 'da cozinha' : 'da churrasqueira';

export const WaiterViewTab: React.FC<WaiterViewTabProps> = ({
  table,
  isOpen,
  onClose,
  onRequestBill,
  onSettleTab,
  onTransferTable,
  locked = false,
  onAddItems,
  onLaunchItems,
  onFinished,
}) => {
  const { tabs, getTabOrderItems } = useTableStore();
  const { notify } = useFeedback();
  const { currentProfile } = useAuthStore();
  const canSettle = canCloseTabs(currentProfile.role);
  const [printing, setPrinting] = React.useState(false);
  const [reprintingProduction, setReprintingProduction] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [receiving, setReceiving] = React.useState(false);
  const [receiveBusy, setReceiveBusy] = React.useState(false);
  const [receiveError, setReceiveError] = React.useState<string | null>(null);
  const openTab = tabs.find((t) => t.table_id === table.id && t.status === 'OPEN');
  const tabPayments = useTableStore((s) => s.payments).filter((p) => p.tab_id === openTab?.id && p.status === 'PAID');
  const { paid, due } = useTabBalance(openTab);
  const { names, me } = useStaffNameMap([openTab?.payment_received_by, ...tabPayments.map((p) => p.received_by)]);

  /** Parte da conta (Sanduba): entra como pagamento na hora, com o nome de quem recebeu. */
  const confirmPartial = async (data: { method: PaymentMethod; amount: number; notes: string }) => {
    if (!openTab || receiveBusy) return;
    setReceiveBusy(true);
    setReceiveError(null);
    try {
      const notes = [data.notes.trim(), `Parte recebida por ${currentProfile.name}`].filter(Boolean).join(' • ');
      useTableStore.getState().addPaymentAtomic(openTab.shift_id, openTab.id, data.amount, data.method, currentProfile.id, notes);
      if (await paymentConfirmed(openTab.id)) {
        setReceiving(false);
        notify(`Parte de ${formatBRL(data.amount)} recebida. Falta ${formatBRL(due - data.amount)}.`, 'success');
      } else {
        setReceiveError('O pagamento NÃO foi gravado. Confira a internet e tente de novo.');
      }
    } catch (err) {
      setReceiveError(err instanceof Error ? err.message : 'Não foi possível gravar o pagamento.');
    } finally {
      setReceiveBusy(false);
    }
  };

  const confirmReceived = async (data: { method: PaymentMethod; amount: number; notes: string }) => {
    if (!openTab || receiveBusy) return;
    // Sanduba (28/12, pedido do dono): recebeu tudo, a conta encerra e a mesa fica livre sem o caixa
    if (BRAND.id === 'pontox') {
      if (useCartStore.getState().getCart(table.id).length || usePendingOrders.getState().pending.some((o) => o.tableId === table.id)) {
        setReceiveError('Há itens desta mesa que ainda não foram enviados. Envie ou apague o pedido antes de receber.');
        return;
      }
      setReceiveBusy(true);
      setReceiveError(null);
      try {
        const result = await useTableStore.getState().receiveAndCloseTab(openTab.id, data.method, data.amount, currentProfile.id, data.notes);
        if (!result) { setReceiveError('O pagamento NÃO foi gravado. Confira a internet e tente de novo.'); return; }
        setReceiving(false);
        if (result === 'closed') {
          notify(`${tableLabel(table)} paga e liberada: ${formatBRL(data.amount)} em ${METHOD_LABELS[data.method] ?? data.method}.`, 'success');
          (onFinished ?? onClose)();
        } else {
          notify('A conta mudou enquanto você recebia. A mesa continua aberta: confira com o caixa.', 'error');
        }
      } catch (err) {
        setReceiveError(err instanceof Error ? err.message : 'Não foi possível gravar o pagamento.');
      } finally {
        setReceiveBusy(false);
      }
      return;
    }
    setReceiveBusy(true);
    setReceiveError(null);
    try {
      const ok = await useTableStore.getState().markTabPaymentReceived(openTab.id, data.method, data.amount, currentProfile.id, data.notes);
      if (ok) {
        setReceiving(false);
        notify(`Recebimento anotado. A mesa ficou "Em fechamento" com o seu nome; o caixa encerra.`, 'success');
      } else {
        setReceiveError('Não foi possível gravar agora. Confira a internet e tente de novo.');
      }
    } catch (err) {
      setReceiveError(err instanceof Error ? err.message : 'Não foi possível gravar o recebimento.');
    } finally {
      setReceiveBusy(false);
    }
  };

  const undoReceived = async () => {
    if (!openTab) return;
    try {
      const ok = await useTableStore.getState().undoTabPaymentReceived(openTab.id, currentProfile.id);
      notify(ok ? 'Recebimento desfeito.' : 'Não foi possível desfazer agora.', ok ? 'success' : 'error');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Não foi possível desfazer.', 'error');
    }
  };

  const reprintProduction = async () => {
    setReprintingProduction(true);
    const ok = await usePrintStore.getState().reprintTableProduction(table.id);
    setReprintingProduction(false);
    notify(
      ok ? (BRAND.id === 'pontox' ? 'Pedido da mesa enviado para a impressora da cozinha (2ª via).' : 'Pedidos da mesa reenviados para a Churrasqueira e Cozinha (2ª Via).') : 'Não foi possível reenviar os pedidos.',
      ok ? 'success' : 'error'
    );
  };

  const reprintBill = async () => {
    setPrinting(true);
    const ok = await usePrintStore.getState().printBill(table.id);
    setPrinting(false);
    notify(ok ? `Conta enviada para a impressora ${billPrinter}.` : 'Não foi possível imprimir a conta.', ok ? 'success' : 'error');
  };

  if (!isOpen) return null;

  const currentTab = tabs.find((t) => t.table_id === table.id && t.status === 'OPEN');
  const items = currentTab ? getTabOrderItems(currentTab.id) : [];

  const readyToDeliverCount = items.filter((i) => isFreshReady(i)).length;

  // A mesa acabou de ser liberada: não pisca a tela antiga antes de voltar para as mesas
  if (BRAND.id === 'pontox' && !currentTab) return null;
  if (BRAND.id === 'pontox' && currentTab) {
    const closingNow = isTabInClosing(currentTab);
    const settle = canSettle && onSettleTab;
    const small = 'btn-secondary min-h-[48px] px-2 text-base';
    return (
      <TableBill
        table={table}
        tab={currentTab}
        items={items}
        paid={paid}
        due={due}
        payments={tabPayments.map((p) => ({ id: p.id, label: METHOD_LABELS[p.method] ?? p.method, amount: p.amount }))}
        closeLabel={onAddItems ? 'Voltar às mesas' : 'Fechar a conta'}
        onClose={onClose}
        notice={closingNow && (
          <div role="status" className="rounded-md bg-brand-50 px-3 py-2.5 text-brand-900">
            <p className="text-base font-semibold">Em fechamento</p>
            <p className="text-base">{receiptSummary(currentTab, names, me)}</p>
            {currentTab.payment_received_notes && <p className="text-sm text-brand-800">Obs.: {currentTab.payment_received_notes}</p>}
            {(currentTab.payment_received_by === currentProfile.id || canSettle) && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { setReceiveError(null); setReceiving(true); }} className="btn-secondary min-h-[44px] text-base">Corrigir</button>
                <button type="button" onClick={() => void undoReceived()} className="btn-danger-soft min-h-[44px] text-base">Desfazer</button>
              </div>
            )}
          </div>
        )}
        actions={<>
          {settle ? (
            <button type="button" onClick={() => { (onAddItems ?? onClose)(); onSettleTab(); }} className="btn-success min-h-[52px] w-full text-lg font-bold">
              <CreditCard className="h-5 w-5" aria-hidden="true" />Receber e encerrar conta
            </button>
          ) : !closingNow && due > 0 && (
            <button type="button" onClick={() => { setReceiveError(null); setReceiving(true); }} className="btn-success min-h-[52px] w-full text-lg font-bold">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />Receber pagamento
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={onLaunchItems ?? onAddItems ?? onClose} className={small}><Plus className="h-5 w-5 shrink-0" aria-hidden="true" />Adicionar itens</button>
            {table.status === 'AGUARDANDO_CONTA'
              ? <button type="button" disabled={printing} onClick={() => void reprintBill()} className={small}><Printer className="h-5 w-5 shrink-0" aria-hidden="true" />{printing ? 'Enviando...' : 'Imprimir de novo'}</button>
              : <button type="button" onClick={onRequestBill} title="A conta sai na impressora da cozinha" className={small}><Printer className="h-5 w-5 shrink-0" aria-hidden="true" />Pedir a conta</button>}
          </div>
          {/* Só no computador: mudar o que já foi lançado e a 2ª via da cozinha (29/12, pedido do dono) */}
          {!locked && items.some((i) => i.status !== 'CANCELLED') && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setEditing(true)} className={small}><Pencil className="h-5 w-5 shrink-0" aria-hidden="true" />Editar pedido</button>
              <button type="button" disabled={reprintingProduction} onClick={() => void reprintProduction()} className={small}><Printer className="h-5 w-5 shrink-0" aria-hidden="true" />{reprintingProduction ? 'Enviando...' : 'Reimprimir pedido'}</button>
            </div>
          )}
          {onTransferTable && (
            <button type="button" onClick={() => { (onAddItems ?? onClose)(); onTransferTable(); }} className="btn-ghost min-h-[44px] w-full text-base">
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />Trocar de mesa
            </button>
          )}
          {!locked && <CancelOrdersButton table={table} tab={currentTab} onDone={(freed) => (freed ? onFinished ?? onClose : onLaunchItems ?? onAddItems ?? onClose)()} />}
        </>}
      >
        {editing && (
          <Dialog label={`Editar pedido — ${tableLabel(table)}`} onClose={() => setEditing(false)} placement="sheet">
            <div className="dialog-panel flex max-h-[92dvh] w-full max-w-3xl flex-col bg-surface">
              <header className="flex items-start justify-between gap-3 border-b border-line px-4 pb-3 pt-4 sm:px-6">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-ink">Editar pedido — {tableLabel(table)}</h2>
                  <p className="text-base text-ink-secondary">Troque, tire ou peça mais um. A cozinha recebe o papel da mudança.</p>
                </div>
                <button type="button" onClick={() => setEditing(false)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-line-strong text-ink active:bg-surface-muted" aria-label="Fechar"><X className="h-6 w-6" aria-hidden="true" /></button>
              </header>
              <div className="flex-1 overflow-y-auto p-4 sm:px-6"><TabItemsPanel table={table} compact /></div>
              <footer className="grid grid-cols-2 gap-2 border-t border-line p-4 sm:px-6">
                <button type="button" onClick={() => { setEditing(false); (onLaunchItems ?? onAddItems ?? onClose)(); }} className={small}><Plus className="h-5 w-5 shrink-0" aria-hidden="true" />Adicionar itens</button>
                <button type="button" onClick={() => setEditing(false)} className="btn-primary min-h-[48px] text-base">Pronto</button>
              </footer>
            </div>
          </Dialog>
        )}
        {receiving && (
          <WaiterReceivePaymentSheet
            table={table}
            tab={currentTab}
            due={due}
            onSubmitPartial={locked ? (data) => void confirmPartial(data) : undefined}
            busy={receiveBusy}
            error={receiveError}
            onClose={() => setReceiving(false)}
            onSubmit={(data) => void confirmReceived(data)}
          />
        )}
      </TableBill>
    );
  }

  return (
    <Dialog label="Consumo da mesa" onClose={onClose} placement="sheet">
      <div className="dialog-panel bg-surface-muted border-t sm:border border-line rounded-t-md sm:rounded-2xl w-full max-w-lg md:max-w-5xl p-5 sm:p-6 shadow-card space-y-4 max-h-[92dvh] flex flex-col overflow-y-auto md:overflow-hidden fade-in zoom-in-95">

        {/* Topo do Extrato */}
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <div className="bg-brand-700 w-11 h-11 rounded-2xl text-white flex items-center justify-center shadow-card">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-ink text-xl leading-tight font-sans">
                Consumo — {tableLabel(table)}
              </h3>
              <p className="text-base text-ink-muted mt-0.5 flex items-center gap-2">
                <span className="font-bold text-ink">{currentTab?.customer_name || 'Comanda aberta'}</span>
                <span>•</span>
                <span className="flex items-center gap-1 font-medium">
                  <Users className="w-3.5 h-3.5 text-ink-muted" />
                  {currentTab?.people_count} pessoas
                </span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-ink-muted hover:text-ink hover:bg-surface-muted transition"
            type="button" aria-label="Fechar janela">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Alerta de Itens Prontos para Entrega */}
        {readyToDeliverCount > 0 && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-base flex items-center justify-between gap-2 shadow-sm">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="font-bold">
                {readyToDeliverCount} {readyToDeliverCount === 1 ? 'item pronto' : 'itens prontos'} para levar à mesa
              </span>
            </div>
          </div>
        )}

        {/* Computador: pedidos à esquerda ocupando a altura toda, conta e botões à direita. Celular: tudo em uma rolagem só. */}
        <div className="space-y-4 md:grid md:min-h-0 md:flex-1 md:grid-cols-[minmax(0,1fr)_340px] md:gap-5 md:space-y-0">
        <div className="md:min-h-0 md:overflow-y-auto md:pr-1">
          <TabItemsPanel table={table} compact locked={locked} />
        </div>

        {/* Resumo Financeiro da Mesa */}
        {currentTab && (
          <div className="border-t border-line pt-4 space-y-2.5 text-base md:min-h-0 md:overflow-y-auto md:border-l md:border-t-0 md:pl-5 md:pt-0">
            <div className="flex justify-between text-ink-muted">
              <span>Subtotal</span>
              <span className="tabular-nums font-bold text-ink">
                {formatBRL(currentTab.subtotal)}
              </span>
            </div>
            {currentTab.service_fee > 0 && (
              <div className="flex justify-between text-ink-muted">
                <span>Taxa de serviço</span>
                <span className="tabular-nums text-ink">
                  {formatBRL(currentTab.service_fee)}
                </span>
              </div>
            )}
            <div className="flex justify-between items-center text-base font-bold text-ink pt-2 border-t border-line">
              <span className="text-ink">Total</span>
              <span className="text-2xl font-bold text-brand-700 tabular-nums">
                {formatBRL(currentTab.total)}
              </span>
            </div>

            {/* Pagamento parcial: o que já entrou e o que falta */}
            {paid > 0 && (
              <div className="space-y-1.5 rounded-md bg-emerald-50 px-3 py-2.5 text-emerald-900">
                <ul className="space-y-1">
                  {tabPayments.map((p) => (
                    <li key={p.id} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0">{METHOD_LABELS[p.method] ?? p.method}{staffNameOf(p.received_by, names, me) ? ` · ${firstName(staffNameOf(p.received_by, names, me))}` : ''}</span>
                      <span className="shrink-0 tabular-nums">{formatBRL(p.amount)}</span>
                    </li>
                  ))}
                </ul>
                <p className="flex items-baseline justify-between gap-2 border-t border-emerald-200 pt-1.5 text-lg font-bold">
                  <span>{due > 0 ? 'Falta pagar' : 'Conta toda paga'}</span><span className="tabular-nums">{formatBRL(due)}</span>
                </p>
              </div>
            )}

            {/* Divisão por Pessoa */}
            <div className="flex items-center justify-between gap-2 rounded-md bg-surface-muted px-3 py-2.5 text-base text-ink">
              <span className="whitespace-nowrap">Por pessoa ({currentTab.people_count})</span>
              <strong className="whitespace-nowrap text-base font-semibold text-brand-700 tabular-nums">{formatBRL(perPersonShare(currentTab.total, currentTab.people_count, currentTab.total))}</strong>
            </div>

            {/* Botão de Trocar Mesa */}
            {onTransferTable && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTransferTable();
                }}
                className="w-full py-3 rounded-xl border border-line bg-surface hover:bg-surface-soft active:scale-[0.98] font-semibold text-ink flex items-center justify-center gap-2 transition text-base shadow-sm"
              >
                <ArrowLeftRight className="w-4 h-4 text-brand-700" />
                <span>Trocar comanda de mesa</span>
              </button>
            )}

            {/* Botão de Reenviar Pedidos à Produção */}
            {!locked && items.some((i: OrderItem) => i.status !== 'CANCELLED' && (i.sector === 'GRILL' || i.sector === 'KITCHEN')) && (
              <button
                type="button"
                disabled={reprintingProduction}
                onClick={() => void reprintProduction()}
                className="w-full py-2.5 rounded-xl border border-brand-200 bg-brand-50 hover:bg-brand-100 active:scale-[0.98] font-bold text-brand-800 flex items-center justify-center gap-2 transition text-base shadow-sm disabled:opacity-60"
              >
                <Printer className="w-4 h-4 text-brand-700" />
                <span>{reprintingProduction ? 'Enviando...' : 'Reenviar pedidos à produção (2ª Via)'}</span>
              </button>
            )}

            {/* Botão de Solicitar Fechamento (já imprime a conta na churrasqueira) */}
            {canSettle && onSettleTab && (
              <button
                onClick={() => {
                  onClose();
                  onSettleTab();
                }}
                className="w-full py-3.5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.98] text-white font-bold transition flex items-center justify-center gap-2 shadow-sm text-base"
                type="button">
                <CreditCard className="w-5 h-5" />
                <span>Receber e encerrar conta</span>
              </button>
            )}

            <div className="pt-2 space-y-2">
              {/* Em fechamento: o garçom já recebeu do cliente; o caixa encerra */}
              {isTabInClosing(currentTab) && (
                <div role="status" className="rounded-md bg-brand-50 px-3 py-2.5 text-brand-900">
                  <p className="text-base font-semibold">Em fechamento</p>
                  <p className="text-base">{receiptSummary(currentTab, names, me)}</p>
                  {currentTab.payment_received_notes && <p className="text-sm text-brand-800">Obs.: {currentTab.payment_received_notes}</p>}
                  <p className="mt-1 text-sm text-brand-800">Leve o pagamento ao caixa para encerrar a mesa.</p>
                  {(currentTab.payment_received_by === currentProfile.id || canSettle) && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => { setReceiveError(null); setReceiving(true); }} className="btn-secondary min-h-[44px] text-base">Corrigir</button>
                      <button type="button" onClick={() => void undoReceived()} className="btn-danger-soft min-h-[44px] text-base">Desfazer</button>
                    </div>
                  )}
                </div>
              )}
              {!(canSettle && onSettleTab) && !isTabInClosing(currentTab) && due > 0 && (
                <button
                  type="button"
                  onClick={() => { setReceiveError(null); setReceiving(true); }}
                  className="btn-success w-full min-h-[52px] text-base font-bold"
                >
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  <span>{locked ? 'Receber pagamento' : 'Recebi o pagamento'}</span>
                </button>
              )}
              {table.status === 'AGUARDANDO_CONTA' && (
                <button
                  onClick={() => void reprintBill()}
                  disabled={printing}
                  className="w-full py-3.5 rounded-2xl bg-brand-700 text-white font-bold transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
                  type="button">
                  <Printer className="w-4 h-4" />
                  <span>{printing ? 'Enviando...' : 'Imprimir conta de novo'}</span>
                </button>
              )}
              {table.status !== 'AGUARDANDO_CONTA' && (
                <button
                  onClick={onRequestBill}
                  className="w-full py-3.5 rounded-md bg-surface border border-line-strong text-ink font-bold transition flex flex-col items-center justify-center gap-0.5 shadow-sm"
                  type="button">
                  <span className="flex items-center gap-2"><Receipt className="w-4 h-4 text-brand-700" />Pedir a conta</span>
                  <span className="text-base font-medium text-ink-muted">A conta sai na impressora {billPrinter}</span>
                </button>
              )}
              {!(canSettle && onSettleTab) && !isTabInClosing(currentTab) && (
                <p className="text-center text-sm text-ink-muted">{due <= 0 ? 'Conta paga. Avise o caixa para encerrar a mesa.' : locked ? 'Pode receber tudo ou só uma parte. Quem encerra a mesa é o caixa.' : 'Recebeu do cliente? Toque em "Recebi o pagamento". Quem encerra a mesa é o caixa.'}</p>
              )}
            </div>
          </div>
        )}
        </div>
        {receiving && currentTab && (
          <WaiterReceivePaymentSheet
            table={table}
            tab={currentTab}
            due={due}
            onSubmitPartial={locked ? (data) => void confirmPartial(data) : undefined}
            busy={receiveBusy}
            error={receiveError}
            onClose={() => setReceiving(false)}
            onSubmit={(data) => void confirmReceived(data)}
          />
        )}

      </div>
    </Dialog>
  );
};
