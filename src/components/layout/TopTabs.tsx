import { PanelLogo } from './BrandMark';
import { BRAND } from '../../lib/brand';

interface TopTabsProps {
  onSystem?: () => void;
}

/** Faixa do topo: exibe a marca do sistema. */
export function TopTabs(_props: TopTabsProps) {
  const isPontoX = BRAND.id === 'pontox';
  return (
    <nav aria-label="Áreas do sistema" className="app-topbar">
      {isPontoX ? (
        <div className="flex items-center gap-3 px-4 lg:w-[248px]">
          <div className="shrink-0 drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)]">
            <PanelLogo size={40} />
          </div>
          <div className="min-w-0 leading-tight">
            <span className="block truncate text-[15px] font-semibold tracking-tight text-white">
              {BRAND.shortName}
            </span>
            <span className="block truncate text-[11px] font-medium text-zinc-400">
              {BRAND.tagline}
            </span>
          </div>
        </div>
      ) : (
        <div className="px-2 lg:pr-4 [&_*]:!text-white">
          <PanelLogo size={20} />
        </div>
      )}
    </nav>
  );
}
