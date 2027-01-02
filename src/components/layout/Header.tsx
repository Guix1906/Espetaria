import { Bell, BellOff, CalendarDays, Check, ChevronDown, Clock3, Headphones, LogOut, Menu, Settings, Smartphone, UserRound, Volume2, VolumeX } from 'lucide-react';
import { BRAND } from '../../lib/brand';
import { useEffect, useId, useRef, useState } from 'react';
import { audioService } from '../../lib/audio';
import { useBellSwitch } from '../../lib/deskBell';
import { formatRole } from '../../lib/formatters';
import { useAuthStore } from '../../stores/useAuthStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { PrinterStatusWidget, PrinterAlertBanner } from './PrinterStatusWidget';
import { ShiftAlertsButton } from '../../features/admin/ShiftAlerts';
import { ConnectionBanner } from './ConnectionBanner';
import { PAGE_TITLES, type ActiveTab } from './navigation';

interface HeaderProps {
  activeTab: ActiveTab;
  onOpenShiftClick: () => void;
  onMenuClick: () => void;
  isMenuOpen: boolean;
  /** Telas que o perfil pode abrir e como trocar (atalhos do topo no Sanduba do Del). */
  allowedTabs?: ActiveTab[];
  onNavigate?: (tab: ActiveTab) => void;
}

export function Header({ activeTab, onOpenShiftClick, onMenuClick, isMenuOpen, allowedTabs = [], onNavigate }: HeaderProps) {
  const { currentProfile, availableProfiles, switchProfile, canSwitchProfile, signOut } = useAuthStore();
  const { currentShift } = useShiftStore();
  const [roleDropdownOpen, setRoleDropdownOpen] = useState(false);
  const [isBeepEnabled, setIsBeepEnabled] = useState(() => audioService.getAudioEnabled());
  const bell = useBellSwitch();
  const headerRef = useRef<HTMLElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const profileId = useId();
  const isManager = currentProfile.role === 'MASTER' || currentProfile.role === 'GERENTE';
  // Sanduba (30/12): para quem atende, o botão de som é o do sininho de pedido novo. Os bipes da cozinha têm botão próprio na Produção
  const hasBell = BRAND.id === 'pontox' && ['MASTER', 'GERENTE', 'CAIXA'].includes(currentProfile.role);
  const isAudioEnabled = hasBell ? bell.on : isBeepEnabled;
  const toggleAudio = () => { if (hasBell) { bell.toggle(); return; } const next = !isBeepEnabled; audioService.setAudioEnabled(next); setIsBeepEnabled(next); if (next) audioService.playNewOrderSound(); };

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => document.documentElement.style.setProperty('--app-header-height', `${header.getBoundingClientRect().height + (document.querySelector<HTMLElement>('.app-topbar')?.offsetHeight ?? 0)}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!roleDropdownOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !profileRef.current?.contains(event.target)) setRoleDropdownOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setRoleDropdownOpen(false); profileButtonRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [roleDropdownOpen]);

  // Visão geral (layout "Cabeçalho da Visão Geral v3", 20/11): uma barra só com a data, o turno,
  // as ações da tela (Fechar turno · Pausar delivery · Novo pedido, colocadas pelo MasterDashboardView) e o avatar.
  const overview = activeTab === 'master';
  // No Sanduba, no computador, tudo isto fica na barra preta (OverviewBar)
  const inTopbar = overview && BRAND.id === 'pontox';
  const today = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const todayLabel = today.replace(/-feira/, '').replace(/^./, (c) => c.toUpperCase());
  const openedAt = currentShift?.status === 'ABERTO' && currentShift.opened_at
    ? new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(currentShift.opened_at))
    : null;

  return (
    <header ref={headerRef} className={`app-header ${inTopbar ? 'lg:hidden' : ''}`}>
      <div className={`mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-3 px-4 sm:h-auto sm:flex-wrap sm:py-3 sm:px-6 xl:px-8 ${overview ? 'lg:flex-nowrap lg:gap-2.5 lg:py-1.5 xl:px-6' : ''} ${overview ? 'lg:!max-w-none lg:!px-3 lg:!py-1.5' : ''}`}>
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" aria-label="Abrir menu de navegação" aria-expanded={isMenuOpen} onClick={onMenuClick} className="icon-button lg:hidden"><Menu className="h-5 w-5" /></button>
          <p className="truncate text-sm font-semibold text-ink lg:hidden">{PAGE_TITLES[activeTab]}</p>
          {overview && (
            <div className="hidden min-w-[165px] shrink-0 flex-col lg:flex">
              <p className={`whitespace-nowrap font-semibold leading-tight tracking-[-0.3px] text-ink ${BRAND.id === 'pontox' ? 'text-[17px]' : 'text-base xl:text-[17px]'}`}>{todayLabel}</p>
              {openedAt
                ? <p className="flex items-center gap-1.5 text-xs font-medium leading-tight text-emerald-800"><span className="h-[6px] w-[6px] rounded-full bg-emerald-600" aria-hidden="true" />Aberto desde {openedAt}</p>
                : <p className="flex items-center gap-1.5 text-xs font-medium leading-tight text-ink-muted"><span className="h-[6px] w-[6px] rounded-full bg-line-strong" aria-hidden="true" />Turno fechado</p>}
            </div>
          )}
          <div className={overview ? 'hidden' : 'hidden lg:block'}>
            <div className="flex items-center gap-2 text-sm"><span className="text-ink-muted">{BRAND.id === 'pontox' ? BRAND.shortName : 'Espetaria'}</span><span className="text-ink-muted" aria-hidden="true">/</span><span className="font-semibold text-ink">{PAGE_TITLES[activeTab]}</span></div>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />{new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</div>
          </div>
        </div>

        {/* A busca do quadro fica no vão do topo em tela larga (portal do OrdersBoard) */}
        {overview && !inTopbar && <div id="overview-header-search" className="hidden min-w-0 max-w-md flex-1 2xl:block" />}
        {/* Ações da Visão geral entram aqui (portal do MasterDashboardView) */}
        {overview && !inTopbar && <div id="overview-header-actions" className="ml-auto hidden items-center gap-2 lg:flex lg:flex-nowrap" />}
        <div className={`hidden flex-wrap items-center gap-2 sm:flex ${overview ? 'lg:hidden' : ''} ${BRAND.id === 'pontox' ? '' : 'ml-auto'}`}>
          <PrinterStatusWidget />
          {currentShift?.status === 'ABERTO' ? (
            <div className="status-badge max-w-full bg-emerald-50 py-2 text-emerald-800" title={currentShift.name}>
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-600" aria-hidden="true" />
              <span className="max-w-[170px] truncate">Turno aberto</span>
            </div>
          ) : null}
          {/* "Área do garçom" saiu do topo (pedido do dono, 20/11): fica no menu do perfil e na tela Salão */}
          {/* Abrir turno fica só no aviso da Visão geral (pedido do dono, 09/11) */}
          {currentShift?.status !== 'ABERTO' && !isManager && (
            <span className="status-badge bg-amber-50 py-2 text-amber-800">Turno fechado</span>
          )}
          <button
            type="button"
            aria-label={isAudioEnabled ? 'Desativar alertas sonoros' : 'Ativar alertas sonoros'}
            aria-pressed={isAudioEnabled}
            title={isAudioEnabled ? 'Alertas sonoros ativados' : 'Alertas sonoros desativados'}
            onClick={toggleAudio}
            className={`icon-button h-11 w-11 ${isAudioEnabled ? 'bg-brand-50 text-brand-700' : ''}`}
          >
            {isAudioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
        <div className="flex items-center gap-2 sm:hidden">
          <PrinterStatusWidget />
        </div>
        {/* Sabor da Carne: os avisos saíram da Visão geral e ficam aqui, em todas as telas (27/12) */}
        {BRAND.id !== 'pontox' && allowedTabs.includes('master') && onNavigate && <ShiftAlertsButton onNavigate={onNavigate} />}
        <div ref={profileRef} className={`relative shrink-0 ${overview ? 'lg:flex lg:items-center lg:gap-2.5' : ''}`}>
          {/* Atalhos no topo da Visão geral (Sanduba, 13/12; Sabor da Carne, 27/12, só em tela larga por causa dos Avisos) */}
          {overview && (
            <div className={`hidden items-center gap-1 ${BRAND.id === 'pontox' ? 'lg:flex' : 'xl:flex'}`}>
              {allowedTabs.includes('settings') && onNavigate && (
                <button type="button" onClick={() => onNavigate('settings')} aria-label="Configurações" title="Configurações" className="icon-button h-9 w-9"><Settings className="h-[17px] w-[17px]" /></button>
              )}
              <button type="button" onClick={toggleAudio} aria-pressed={isAudioEnabled} aria-label={isAudioEnabled ? 'Desligar som dos alertas' : 'Ligar som dos alertas'} title={isAudioEnabled ? 'Som dos alertas ligado' : 'Som dos alertas desligado'} className="icon-button h-9 w-9">
                {isAudioEnabled ? <Bell className="h-[17px] w-[17px]" /> : <BellOff className="h-[17px] w-[17px]" />}
              </button>
              {allowedTabs.includes('whatsapp') && onNavigate && (
                <button type="button" onClick={() => onNavigate('whatsapp')} aria-label="Atendimento (WhatsApp)" title="Atendimento (WhatsApp)" className="icon-button h-9 w-9"><Headphones className="h-[17px] w-[17px]" /></button>
              )}
            </div>
          )}          {overview && <span className="hidden h-6 w-px bg-line lg:block" aria-hidden="true" />}
          {overview ? (
            <button ref={profileButtonRef} type="button" aria-label={`Perfil: ${currentProfile.name}. Abrir menu da conta`} aria-expanded={roleDropdownOpen} aria-controls={profileId} onClick={() => setRoleDropdownOpen(!roleDropdownOpen)} title={`${currentProfile.name} · ${formatRole(currentProfile.role)}`}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-ink hover:bg-brand-100">
              {currentProfile.name.trim().charAt(0).toUpperCase() || <UserRound className="h-4 w-4" aria-hidden="true" />}
            </button>
          ) : (
          <button ref={profileButtonRef} type="button" aria-label={`Perfil: ${currentProfile.name}. Trocar perfil operacional`} aria-expanded={roleDropdownOpen} aria-controls={profileId} onClick={() => setRoleDropdownOpen(!roleDropdownOpen)} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface p-1.5 pr-2.5 text-left hover:bg-surface-soft">
            <span className="flex h-9 w-9 items-center justify-center rounded-sm bg-brand-50 text-brand-800"><UserRound className="h-4 w-4" aria-hidden="true" /></span>
            <span className="hidden xl:block"><span className="block text-sm font-semibold text-ink">{currentProfile.name.split(' ')[0]}</span><span className="block text-xs text-ink-muted">{formatRole(currentProfile.role)}</span></span>
            <ChevronDown className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          </button>
          )}
          {roleDropdownOpen && (
            <div id={profileId} className="absolute right-0 top-full z-50 mt-3 w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-surface p-2 shadow-floating">
              <div className="space-y-1 border-b border-line p-2 sm:hidden">
                <p className="px-1 py-1 text-[13px] text-ink-muted">{currentShift?.status === 'ABERTO' ? `Turno aberto · ${currentShift.name}` : 'Turno fechado'}</p>
                {currentShift?.status !== 'ABERTO' && isManager && <button type="button" onClick={() => { setRoleDropdownOpen(false); onOpenShiftClick(); }} className="btn-primary min-h-[44px] w-full"><Clock3 className="h-4 w-4" aria-hidden="true" />Abrir turno</button>}
                <button type="button" aria-pressed={isAudioEnabled} onClick={toggleAudio} className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-ink hover:bg-surface-muted">{isAudioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}{isAudioEnabled ? 'Som ligado' : 'Som desligado'}</button>
              </div>
              {/* Na Visão geral o botão de som saiu do topo: fica aqui no menu */}
              {overview && (
                <div className="hidden border-b border-line p-2 sm:block">
                  <button type="button" aria-pressed={isAudioEnabled} onClick={toggleAudio} className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-ink hover:bg-surface-muted">{isAudioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}{isAudioEnabled ? 'Som dos alertas ligado' : 'Som dos alertas desligado'}</button>
                </div>
              )}
              {isManager && (
                <div className="border-b border-line p-2">
                  <a href="#/garcom" className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-2 text-sm font-medium text-ink hover:bg-surface-muted" title="Ver e usar a tela do garçom com o seu login"><Smartphone className="h-4 w-4" aria-hidden="true" />Área do garçom</a>
                </div>
              )}
              <p className="border-b border-line px-3 py-3 text-[13px] font-semibold text-ink-muted">{canSwitchProfile ? 'Perfil operacional (demonstração)' : 'Sessão'}</p>
              {!canSwitchProfile && (
                <div className="space-y-2 p-3">
                  <p className="text-sm font-semibold">{currentProfile.name}</p>
                  <p className="text-xs text-ink-muted">{currentProfile.email} · {formatRole(currentProfile.role)}</p>
                  <button type="button" className="btn-secondary w-full" onClick={() => { setRoleDropdownOpen(false); void signOut(); }}><LogOut className="h-4 w-4" aria-hidden="true" />Sair</button>
                </div>
              )}
              <div className="max-h-[60dvh] space-y-1 overflow-y-auto pt-2">
                {canSwitchProfile && availableProfiles.map((profile) => (
                  <button key={profile.id} type="button" aria-pressed={profile.id === currentProfile.id} onClick={() => { switchProfile(profile.role); setRoleDropdownOpen(false); }} className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left ${profile.id === currentProfile.id ? 'bg-brand-50 text-brand-800' : 'text-ink-secondary hover:bg-surface-muted'}`}>
                    <span><span className="block text-sm font-semibold">{profile.name}</span><span className="block text-xs text-ink-muted">{formatRole(profile.role)}</span></span>
                    {profile.id === currentProfile.id && <Check className="h-4 w-4" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Faixa "Impressora sem sinal" só na Visão geral (pedido do dono, 22/11) */}
      {overview && <PrinterAlertBanner />}
      {/* Sem internet ou servidor sem responder (PC da loja, 11/12): avisa em vez de mostrar a tela vazia */}
      <ConnectionBanner />
    </header>
  );
}
