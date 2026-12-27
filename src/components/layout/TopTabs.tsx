import { PanelLogo } from './BrandMark';
import { BRAND } from '../../lib/brand';

interface TopTabsProps {
  onSystem?: () => void;
}

/** Faixa do topo: exibe a marca do sistema. */
export function TopTabs(_props: TopTabsProps) {
  const isSanduba = BRAND.id === 'pontox';
  return (
    <nav aria-label="Áreas do sistema" className="app-topbar">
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
    </nav>
  );
}
