import { LayoutGrid, MessageCircle } from 'lucide-react';
import { PanelLogo } from './BrandMark';
import { BRAND } from '../../lib/brand';

interface TopTabsProps {
  showingWhatsApp?: boolean;
  onSystem?: () => void;
  onWhatsApp?: () => void;
}

/** Faixa do topo: exibe a marca e, no programa do PC, as abas Sistema / WhatsApp Web. */
export function TopTabs({ showingWhatsApp = false, onSystem, onWhatsApp }: TopTabsProps) {
  const isSanduba = BRAND.id === 'pontox';
  const hasDesktop = typeof window !== 'undefined' && Boolean(window.pontoDesktop);

  return (
    <nav aria-label="Áreas do sistema" className="app-topbar justify-between">
      {isSanduba ? (
        <div className="flex items-center gap-3 px-4">
          <div className="shrink-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)]">
            <PanelLogo size={38} />
          </div>
          <img
            src="/brand/wordmark-sanduba-do-del.webp"
            alt={BRAND.shortName}
            width={615}
            height={120}
            className="h-[30px] w-auto shrink-0 select-none object-contain drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)]"
          />
        </div>
      ) : (
        <div className="flex items-center gap-3 px-4">
          <img src={BRAND.logo} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-full object-cover" />
          <span className="truncate text-lg font-bold sm:text-xl tracking-tight text-white">{BRAND.name}</span>
        </div>
      )}

      {hasDesktop && (
        <div className="flex items-center gap-1.5 pr-3">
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
            onClick={() => {
              window.pontoDesktop?.showWhatsApp(true);
              onWhatsApp?.();
            }}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition-colors ${
              showingWhatsApp
                ? 'bg-emerald-500 text-white'
                : 'text-white/80 hover:bg-white/10 hover:text-white'
            }`}
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            WhatsApp Web
          </button>
        </div>
      )}
    </nav>
  );
}
