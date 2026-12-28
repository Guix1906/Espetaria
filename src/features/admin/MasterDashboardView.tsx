import { AlertTriangle, ArrowRight, Flame, Lock, PauseCircle, PlayCircle, Plus } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ActiveTab } from '../../components/layout/navigation';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { BRAND } from '../../lib/brand';
import { isDeliveryManuallyClosed } from '../../lib/storeHours';
import { useNavFocusStore } from '../../stores/useNavFocusStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { DeliveryOrder } from '../../types/domain';
import { OrdersBoard } from '../orders/OrdersBoard';
import { openAlert } from './ShiftAlerts';
import { ShiftCloseModal } from './ShiftCloseModal';
import { LossesPanel, TopProductsPanel } from './ShiftPanels';
import { StockSnapshot } from './StockSnapshot';
import { useDashboard } from './useDashboard';

interface MasterDashboardViewProps {
  onNavigateTab?: (tab: ActiveTab) => void;
  onOpenShiftClick?: () => void;
}

/**
 * Sabor da Carne: só o quadro (pedido do dono, 27/12). Avisos ficam no topo (ShiftAlerts), números e mais pedidos em
 * Relatórios → Turno agora, bloquear/liberar em Estoque. Sanduba: avisos em cima e estoque/mais pedidos embaixo do quadro.
 */
const boardOnly = BRAND.id !== 'pontox';

/** Funcionamento da loja agora. Valores em dinheiro ficam em Financeiro e Relatórios. */
export const MasterDashboardView: React.FC<MasterDashboardViewProps> = ({ onNavigateTab, onOpenShiftClick }) => {
  const { d, now, currentShift } = useDashboard({ withBot: !boardOnly });
  const { notify } = useFeedback();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  // Lugar das ações na barra do topo (criado pelo Header só na Visão geral)
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setHeaderSlot(document.getElementById('overview-header-actions')); }, []);

  const isDeliveryClosed = isDeliveryManuallyClosed(new Date(now), settings.delivery_cutoff_time, settings.updated_at);

  const handleToggleDelivery = () => {
    if (isDeliveryClosed) {
      updateSettings({ delivery_cutoff_time: null });
      notify('Delivery reaberto com sucesso. Novos pedidos liberados no cardápio.', 'success');
    } else {
      updateSettings({ delivery_cutoff_time: '00:00:00' });
      notify('Delivery encerrado para novos pedidos. O salão continua aberto normalmente.', 'success');
    }
  };

  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);

  const go = (tab: ActiveTab) => onNavigateTab?.(tab);
  const goTable = (tableId: string, tab: ActiveTab) => { useNavFocusStore.getState().focusTable(tableId); go(tab); };
  const activeDeliveries = (Object.values(d.stages).flat() as DeliveryOrder[]).sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Ações do topo: Fechar turno (discreto) · Pausar delivery · Novo pedido
  const headerActions = currentShift?.status === 'ABERTO' ? (
    <>
      <button type="button" onClick={() => setIsCloseModalOpen(true)} className="btn-ghost h-[46px] gap-2.5 px-4 text-base font-medium text-ink-secondary hover:text-rose-700">
        <Lock className="h-[18px] w-[18px]" aria-hidden="true" />
        Fechar turno
      </button>
      <span className="hidden h-[30px] w-px bg-line sm:block" aria-hidden="true" />
      <button
        type="button"
        onClick={handleToggleDelivery}
        className={`btn-secondary h-[46px] px-[18px] text-base font-medium ${isDeliveryClosed ? 'border-amber-400 bg-amber-50 text-amber-900' : 'text-ink'}`}
        title={!isDeliveryClosed ? 'Pausa o delivery para novos pedidos sem fechar o salão' : 'Volta a aceitar pedidos de delivery'}
      >
        {isDeliveryClosed ? <PlayCircle className="h-4 w-4" aria-hidden="true" /> : <PauseCircle className="h-4 w-4" aria-hidden="true" />}
        {isDeliveryClosed ? 'Retomar delivery' : 'Pausar delivery'}
      </button>
      {onNavigateTab && (
        <button type="button" onClick={() => go('waiter')} className="btn-primary order-first col-span-2 h-[46px] px-[22px] text-base font-semibold sm:order-none sm:col-span-1">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Novo pedido
        </button>
      )}
    </>
  ) : null;

  return (
    <div className="page-layout !max-w-none !space-y-2 !p-2.5 !pt-2">
      {/* Cabeçalho (layout "Visão Geral Header v3"): no computador as ações sobem para a barra do topo;
          em tela menor ficam aqui, quebrando linha quando faltar espaço */}
      <h1 className="sr-only">Visão geral</h1>
      {headerActions && headerSlot && createPortal(headerActions, headerSlot)}
      {headerActions && (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end sm:gap-2.5 lg:hidden">{headerActions}</div>
      )}

      {/* CARD DE RECEPÇÃO / INÍCIO DE TURNO */}
      {!currentShift && (
        <div className="!mt-0 rounded-md border border-line bg-surface px-3 py-2" role="status">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold leading-tight text-ink">Turno fechado{BRAND.id === 'pontox' && <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-700">fechado</span>}</h2>
              <p className="text-xs leading-snug text-ink-secondary">Abra o turno para lançar pedidos no salão e no delivery.</p>
            </div>
            {onOpenShiftClick && (
              <button type="button" onClick={onOpenShiftClick} className="btn-primary min-h-[34px] px-4 py-1 text-sm shrink-0 self-start sm:self-auto">
                Abrir turno
              </button>
            )}
          </div>
        </div>
      )}

      {/* FAIXA COMPACTA DE ALERTAS INTELIGENTES */}
      {!boardOnly && d.alerts.length > 0 && (
        <section aria-label="Precisa de você agora" className="flex flex-wrap items-center gap-2 rounded-md bg-rose-50 px-3 py-2.5">
          <span className="flex items-center gap-1.5 pr-1 text-sm font-semibold text-rose-900">
            <AlertTriangle className="h-4 w-4 text-rose-600" aria-hidden="true" />
            Precisa de você agora
          </span>
          {d.alerts.map((alert) => (
            <button
              key={alert.id}
              type="button"
              onClick={() => openAlert(alert.target, go)}
              className={`flex min-h-[36px] max-w-full items-center gap-1.5 rounded-sm bg-surface px-3 text-left text-[13px] font-medium hover:bg-surface-muted ${alert.tone === 'danger' ? 'text-rose-800' : 'text-ink'}`}
            >
              <span className="truncate">{alert.text}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
            </button>
          ))}
        </section>
      )}

      <OrdersBoard
        now={now}
        openTabs={d.salon.openTabs}
        tabInfo={d.tabInfo}
        activeDeliveries={activeDeliveries}
        go={onNavigateTab ? go : undefined}
        goTable={onNavigateTab ? goTable : undefined}
      />

      {!boardOnly && (
        <div className="!mt-4 grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {/* ESTOQUE DO TURNO / MISE EN PLACE */}
          {currentShift ? (
            <StockSnapshot onOpenStock={onNavigateTab ? () => onNavigateTab('stock') : undefined} />
          ) : (
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
              <div className="flex items-center justify-between border-b border-line pb-2.5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Flame className="h-4 w-4 text-brand-600" />
                  Mise en place do dia
                </h2>
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold text-ink-muted">Pré-turno</span>
              </div>
              <div className="pt-3 pb-1 text-center">
                <p className="text-xs text-ink-muted leading-relaxed">
                  Ao abrir o turno, o estoque diário de produtos e bebidas é sincronizado aqui para acompanhamento contínuo.
                </p>
                {onOpenShiftClick && (
                  <button
                    type="button"
                    onClick={onOpenShiftClick}
                    className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-bold text-brand-700 hover:text-brand-900 underline underline-offset-2"
                  >
                    Iniciar contagem do turno
                  </button>
                )}
              </div>
            </div>
          )}

          <TopProductsPanel products={d.topProducts} />
          <LossesPanel losses={d.losses} />
        </div>
      )}

      {!boardOnly && onNavigateTab && (
        <p className="text-xs text-ink-muted">
          Faturamento, formas de pagamento e resumo do turno ficam em{' '}
          <button type="button" className="font-semibold text-brand-700 underline underline-offset-2" onClick={() => go('finance')}>
            Financeiro
          </button>
          . Turnos anteriores ficam em{' '}
          <button type="button" className="font-semibold text-brand-700 underline underline-offset-2" onClick={() => go('reports')}>
            Relatórios → Turnos
          </button>
          .
        </p>
      )}

      <ShiftCloseModal isOpen={isCloseModalOpen} onClose={() => setIsCloseModalOpen(false)} />
    </div>
  );
};
