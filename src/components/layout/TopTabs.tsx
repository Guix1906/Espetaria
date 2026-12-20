import { PanelLogo } from './BrandMark';

interface TopTabsProps {
  onSystem?: () => void;
}

/** Faixa do topo: exibe a marca do sistema. */
export function TopTabs(_props: TopTabsProps) {
  return (
    <nav aria-label="Áreas do sistema" className="app-topbar">
      <div className="px-2 lg:pr-4 [&_*]:!text-white"><PanelLogo size={20} /></div>
    </nav>
  );
}
