import { Bell, BellOff, LogOut, MoreHorizontal, Settings, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useBellSwitch } from '../../lib/deskBell';
import { formatRole } from '../../lib/formatters';
import { isDeliveryManuallyClosed } from '../../lib/storeHours';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { ConnectionAlertPill, useConnectionProblem } from './ConnectionBanner';
import { PrinterAlertPill, usePrinterAlert } from './PrinterStatusWidget';
import type { ActiveTab } from './navigation';

const ITEM = 'flex min-h-[44px] w-full items-center gap-3 rounded-md px-3 text-left text-[15px] font-semibold text-ink hover:bg-surface-muted';

/**
 * Visão geral do Sanduba no computador (02/01, prévia aprovada pelo dono): tudo cabe na barra preta, para as colunas ocuparem
 * a tela. Os avisos entram aqui dentro e não empurram as colunas. "Fechar turno" e "Pausar delivery" ficam nos três pontinhos,
 * longe do "Novo pedido". A busca vem do OrdersBoard e as ações do MasterDashboardView (portais pelos ids).
 */
export function OverviewBar({ allowedTabs, onNavigate }: { allowedTabs: ActiveTab[]; onNavigate: (tab: ActiveTab) => void }) {
  const { currentProfile, availableProfiles, switchProfile, canSwitchProfile, signOut } = useAuthStore();
  const shift = useShiftStore((s) => s.currentShift);
  const settings = useSettingsStore((s) => s.settings);
  const bell = useBellSwitch();
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  // Um por linha: com "||" entre os dois, o segundo hook deixava de rodar quando havia aviso e a tela quebrava
  const printerAlert = usePrinterAlert();
  const { problem } = useConnectionProblem();
  const hasAlert = Boolean(printerAlert || problem);

  // A pausa do delivery vence com a hora: confere a cada 30 s
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Qualquer toque fecha o menu, inclusive nas ações que entram nele por portal
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => { if (!moreRef.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); moreRef.current?.focus(); } };
    document.addEventListener('click', click);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('click', click); document.removeEventListener('keydown', key); };
  }, [open]);

  const isOpen = shift?.status === 'ABERTO';
  const paused = isOpen && isDeliveryManuallyClosed(new Date(Math.max(now, Date.now())), settings.delivery_cutoff_time, settings.updated_at);
  const status = paused ? 'Delivery pausado' : isOpen ? `Aberto desde ${new Date(shift.opened_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'Turno fechado';

  return (
    <div className="hidden min-w-0 flex-1 items-center gap-2.5 lg:flex">
      <div id="overview-header-search" className="min-w-[7rem] max-w-[22rem] flex-1" />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ConnectionAlertPill />
        <PrinterAlertPill />
        {(!hasAlert || paused) && (
          <p className={`flex items-center gap-2 whitespace-nowrap text-sm font-semibold ${paused ? 'rounded-md bg-amber-300 px-2 py-1 text-[#111111]' : 'text-white/85'}`}>
            <span className={`h-2 w-2 rounded-full ${paused ? 'bg-amber-800' : isOpen ? 'bg-emerald-400' : 'bg-white/40'}`} aria-hidden="true" />{status}
          </p>
        )}
      </div>
      <div id="overview-header-actions" className="flex shrink-0 items-center" />
      <div className="relative shrink-0">
        <button ref={moreRef} type="button" aria-label="Mais opções" title="Mais opções" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-white/85 hover:bg-white/10 hover:text-white">
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </button>
        {/* Sempre montado: as ações do turno entram em #overview-more-actions */}
        <div hidden={!open} className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-5rem)] w-64 overflow-y-auto rounded-xl border border-line bg-surface p-2 text-ink shadow-floating">
          <div id="overview-more-actions" className="empty:hidden" />
          <button type="button" aria-pressed={bell.on} onClick={bell.toggle} className={ITEM}>{bell.on ? <Bell className="h-[18px] w-[18px]" aria-hidden="true" /> : <BellOff className="h-[18px] w-[18px]" aria-hidden="true" />}{bell.on ? 'Som de pedido ligado' : 'Som de pedido desligado'}</button>
          {allowedTabs.includes('settings') && <button type="button" onClick={() => onNavigate('settings')} className={ITEM}><Settings className="h-[18px] w-[18px]" aria-hidden="true" />Configurações</button>}
          {(currentProfile.role === 'MASTER' || currentProfile.role === 'GERENTE') && <a href="#/garcom" className={ITEM}><Smartphone className="h-[18px] w-[18px]" aria-hidden="true" />Área do garçom</a>}
          <div className="mt-1 border-t border-line pt-1">
            <p className="px-3 py-1.5 text-[13px] text-ink-muted">{currentProfile.name} · {formatRole(currentProfile.role)}</p>
            {!canSwitchProfile && <button type="button" onClick={() => void signOut()} className={ITEM}><LogOut className="h-[18px] w-[18px]" aria-hidden="true" />Sair</button>}
            {canSwitchProfile && availableProfiles.filter((p) => p.id !== currentProfile.id).map((p) => <button key={p.id} type="button" onClick={() => switchProfile(p.role)} className={ITEM}>{p.name}</button>)}
          </div>
        </div>
      </div>
    </div>
  );
}
