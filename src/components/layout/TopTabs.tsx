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
      <div className={isPontoX ? 'flex items-center gap-3 px-3 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)] [&_*]:!text-white' : 'px-2 lg:pr-4 [&_*]:!text-white'}>
        <PanelLogo size={isPontoX ? 40 : 20} />
      </div>
    </nav>
  );
}
