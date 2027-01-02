import { LayoutGrid, Menu, MessageCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { PanelLogo } from './BrandMark';
import { BRAND } from '../../lib/brand';

interface TopTabsProps {
  showingWhatsApp?: boolean;
  onSystem?: () => void;
  onWhatsApp?: () => void;
  /** Visão geral do Sanduba no computador: o menu fica escondido atrás deste botão. */
  onMenu?: () => void;
  /** O que mais cabe na barra (busca, avisos e ações da Visão geral). */
  children?: ReactNode;
}

/** Faixa do topo: exibe a marca e as abas Sistema / WhatsApp Web no lado esquerdo. */
export function TopTabs({ showingWhatsApp = false, onSystem, onWhatsApp, onMenu, children }: TopTabsProps) {
  const isSanduba = BRAND.id === 'pontox';
  const hasDesktop = typeof window !== 'undefined' && Boolean(window.pontoDesktop);
  const showTabs = hasDesktop || isSanduba;

  return (
    <nav aria-label="Áreas do sistema" className={`app-topbar gap-4 ${onMenu ? 'lg:gap-2.5' : ''}`}>
      {onMenu && (
        <button type="button" onClick={onMenu} aria-label="Abrir menu" title="Menu" className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white/85 hover:bg-white/10 hover:text-white lg:inline-flex"><Menu className="h-5 w-5" aria-hidden="true" /></button>
      )}
      {isSanduba ? (
        <div className={`flex shrink-0 items-center gap-3 px-4 ${onMenu ? 'lg:gap-2 lg:px-0' : ''}`}>
          <div className="shrink-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)]">
            <PanelLogo size={onMenu ? 32 : 38} />
          </div>
          <img
            src="/brand/wordmark-sanduba-do-del.webp"
            alt={BRAND.shortName}
            width={615}
            height={120}
            className={`hidden w-auto shrink-0 select-none object-contain sm:block drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)] ${onMenu ? 'h-[30px] lg:hidden lg:h-6 xl:block' : 'h-[30px]'}`}
          />
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-3 px-4">
          <img src={BRAND.logo} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-full object-cover" />
          <span className="truncate text-lg font-bold sm:text-xl tracking-tight text-white">{BRAND.name}</span>
        </div>
      )}

      {showTabs && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={!showingWhatsApp}
            onClick={() => {
              window.pontoDesktop?.showWhatsApp(false);
              onSystem?.();
            }}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition-colors ${
              !showingWhatsApp
                ? 'bg-white text-[#111111]'
                : 'text-white/80 hover:bg-white/10 hover:text-white'
            }`}
          >
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            Sistema
          </button>
          <button
            type="button"
            aria-pressed={showingWhatsApp}
            title={hasDesktop ? 'Abrir WhatsApp Web aqui dentro' : 'Abrir conversas do WhatsApp aqui dentro'}
            onClick={() => {
              if (window.pontoDesktop) {
                window.pontoDesktop.showWhatsApp(true);
              }
              onWhatsApp?.();
            }}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition-colors ${
              showingWhatsApp
                ? 'bg-emerald-500 text-white'
                : 'text-white/80 hover:bg-white/10 hover:text-white'
            }`}
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            WhatsApp
          </button>
        </div>
      )}
      {children}
    </nav>
  );
}
