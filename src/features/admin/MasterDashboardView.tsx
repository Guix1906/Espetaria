import { Flame, Lock, PauseCircle, PlayCircle, Plus } from 'lucide-react';
import React, { Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ActiveTab } from '../../components/layout/navigation';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { BRAND } from '../../lib/brand';
import { lazyNamed } from '../../lib/lazyWithReload';
import { isDeliveryManuallyClosed } from '../../lib/storeHours';
import { useNavFocusStore } from '../../stores/useNavFocusStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { DeliveryOrder } from '../../types/domain';
import { OrdersBoard } from '../orders/OrdersBoard';
import { ShiftCloseModal } from './ShiftCloseModal';
import { LossesPanel } from './ShiftPanels';
import { StockSnapshot } from './StockSnapshot';
import { useDashboard } from './useDashboard';

const StaffOrderDialog = lazyNamed(() => import('../orders/StaffOrderDialog'), 'StaffOrderDialog');

interface MasterDashboardViewProps {
  onNavigateTab?: (tab: ActiveTab) => void;
  onOpenShiftClick?: () => void;
}

/**
 * Sabor da Carne: só o quadro (pedido do dono, 27/12). Avisos ficam no topo (ShiftAlerts), números e mais pedidos em
 * Relatórios → Turno agora, bloquear/liberar em Estoque. Sanduba: o quadro vai até o fim da tela; estoque e perdas só aparecem embaixo quando existem. "Precisa de você agora" e "Mais pedidos no turno" saíram a pedido do dono (29/12).
 */
const boardOnly = BRAND.id !== 'pontox';

/** Funcionamento da loja agora. Valores em dinheiro ficam em Financeiro e Relatórios. */
export const MasterDashboardView: React.FC<MasterDashboardViewProps> = ({ onNavigateTab, onOpenShiftClick }) => {
  const { d, now, currentShift } = useDashboard();
  const { notify } = useFeedback();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  // Lugar das ações na barra do topo (criado pelo Header só na Visão geral)
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const [moreSlot, setMoreSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setHeaderSlot(document.getElementById('overview-header-actions')); setMoreSlot(document.getElementById('overview-more-actions')); }, []);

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
  // Sanduba (30/12, pedido do dono): "Novo pedido" abre direto o cardápio do Lançar pedido, sem passar pelo Salão
  const [isOrdering, setIsOrdering] = useState(false);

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
        <button type="button" onClick={() => (BRAND.id === 'pontox' ? setIsOrdering(true) : go('waiter'))} className="btn-primary order-first col-span-2 h-[46px] px-[22px] text-base font-semibold sm:order-none sm:col-span-1">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Novo pedido
        </button>
      )}
    </>
  ) : null;

  // Sanduba no computador (02/01): na barra preta fica só o "Novo pedido"; fechar e pausar vão para os três pontinhos
  const moreItem = 'flex min-h-[44px] w-full items-center gap-3 rounded-md px-3 text-left text-[15px] font-semibold text-ink hover:bg-surface-muted';
  const isShiftOpen = currentShift?.status === 'ABERTO';
  const newOrder = isShiftOpen && onNavigateTab ? (
    <button type="button" onClick={() => setIsOrdering(true)} className="inline-flex h-[42px] items-center gap-2 whitespace-nowrap rounded-lg bg-white px-5 text-[17px] font-bold text-[#111111] hover:bg-[#E4E4E7]"><Plus className="h-[18px] w-[18px]" aria-hidden="true" />Novo pedido</button>
  ) : null;
  const moreActions = isShiftOpen ? (
    <>
      <button type="button" onClick={handleToggleDelivery} className={moreItem}>{isDeliveryClosed ? <PlayCircle className="h-[18px] w-[18px]" aria-hidden="true" /> : <PauseCircle className="h-[18px] w-[18px]" aria-hidden="true" />}{isDeliveryClosed ? 'Retomar delivery' : 'Pausar delivery'}</button>
      <button type="button" onClick={() => setIsCloseModalOpen(true)} className={moreItem}><Lock className="h-[18px] w-[18px]" aria-hidden="true" />Fechar turno</button>
    </>
  ) : null;

  return (
    <div className={`page-layout !max-w-none !space-y-2 !p-2.5 !pt-2 ${boardOnly ? '' : 'lg:!pt-0 lg:-mb-8'}`}>
      {/* Cabeçalho (layout "Visão Geral Header v3"): no computador as ações sobem para a barra do topo;
          em tela menor ficam aqui, quebrando linha quando faltar espaço */}
      <h1 className="sr-only">Visão geral</h1>
      {headerSlot && createPortal(moreSlot ? newOrder : headerActions, headerSlot)}
      {moreSlot && createPortal(moreActions, moreSlot)}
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

      <OrdersBoard
        now={now}
        openTabs={d.salon.openTabs}
        tabInfo={d.tabInfo}
        activeDeliveries={activeDeliveries}
        go={onNavigateTab ? go : undefined}
        goTable={onNavigateTab ? goTable : undefined}
      />

      {!boardOnly && (
        <div className="!mt-4 grid items-start gap-4 empty:hidden md:grid-cols-2 xl:grid-cols-3">
          {/* ESTOQUE DO TURNO / MISE EN PLACE */}
          {currentShift ? (
            <StockSnapshot onOpenStock={onNavigateTab ? () => onNavigateTab('stock') : undefined} />
          ) : BRAND.id === 'pontox' ? null : (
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

          <LossesPanel losses={d.losses} />
        </div>
      )}

      {isOrdering && <Suspense fallback={null}><StaffOrderDialog onClose={() => setIsOrdering(false)} /></Suspense>}
      <ShiftCloseModal isOpen={isCloseModalOpen} onClose={() => setIsCloseModalOpen(false)} />
    </div>
  );
};
