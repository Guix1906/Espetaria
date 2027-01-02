import type { LucideIcon } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';

/** Cores dos quadros (as mesmas nas duas lojas): petróleo, roxo e grafite (vermelho fica só para atraso). */
export const BOARD_TONES = {
  production: { header: 'bg-[#0F6672]', body: 'bg-[#E3F0F1]', accent: 'border-l-[#0F6672]', button: 'bg-[#0F6672] hover:bg-[#0B4F59]', bar: '#0F6672' },
  ready: { header: 'bg-[#6A3BB5]', body: 'bg-[#EFE8F9]', accent: 'border-l-[#6A3BB5]', button: 'bg-[#6A3BB5] hover:bg-[#542C93]', bar: '#6A3BB5' },
  neutral: { header: 'bg-[#3F3F46]', body: 'bg-[#EDEDEF]', accent: 'border-l-[#3F3F46]', button: 'bg-[#3F3F46] hover:bg-[#27272A]', bar: '#3F3F46' },
} as const;
export type BoardTone = keyof typeof BOARD_TONES;

export interface BoardSide { title: string; count: number; empty: string; cards: ReactNode }

interface BoardColumnProps {
  title: string;
  icon: LucideIcon;
  tone: BoardTone;
  count: number;
  empty: string;
  action?: ReactNode;
  /** Linha de botões entre o cabeçalho e os cartões. */
  bar?: ReactNode;
  /** Altura no computador (o padrão deixa espaço para os filtros da aba Delivery). */
  height?: string;
  /** Nome curto no computador, para os botões caberem no cabeçalho. */
  shortTitle?: string;
  /** Quadro dividido em dois lados, cada um com seu título (no lugar de `children`). */
  sides?: BoardSide[];
  /** Cartões em grade (mesas em quadradinhos). */
  tiles?: boolean;
  /** Cartões mais juntos (Visão geral do Sanduba). */
  dense?: boolean;
  children?: ReactNode;
}

/** Título de um grupo dentro da lista de cartões. */
export function GroupTitle({ title, count }: { title: string; count: number }) {
  return <li className="flex items-center gap-2 pt-0.5 text-[15px] font-bold leading-tight text-ink">{title}<span className="rounded-sm bg-white px-1.5 font-mono text-sm">{count}</span></li>;
}

/** Um quadro: cabeçalho colorido com a contagem e a lista rolando dentro dele. */
export function BoardColumn({ title, icon: Icon, tone, count, empty, action, bar, height = 'lg:h-[calc(100vh-15rem)]', dense = false, shortTitle, sides, tiles = false, children }: BoardColumnProps) {
  const colors = BOARD_TONES[tone];
  return (
    <section aria-label={title} className={`board-column flex min-h-[12rem] min-w-0 flex-col overflow-hidden rounded-xl ${colors.body} ${height} lg:min-h-[26rem]`}>
      <header className={`flex shrink-0 items-center gap-2.5 text-white ${dense ? 'min-h-[42px] px-3 py-1 lg:gap-2' : 'min-h-[52px] px-4 py-2'} ${colors.header}`}>
        <Icon className={`h-5 w-5 shrink-0 ${shortTitle ? 'lg:hidden 2xl:block' : ''}`} aria-hidden="true" />
        <h3 className={`min-w-0 text-lg font-bold leading-tight text-white ${dense ? 'flex-1 lg:flex-none' : 'flex-1'}`}>{shortTitle ? <><span className="lg:hidden">{title}</span><span className="hidden lg:inline">{shortTitle}</span></> : title}</h3>
        {!dense && action}
        <span className="shrink-0 rounded-md bg-white/20 px-2.5 py-0.5 font-mono text-lg font-bold">{count}</span>
        {dense && action}
      </header>
      {bar}
      {count === 0
        ? <p className="m-auto max-w-[16rem] p-6 text-center text-sm text-ink-secondary">{empty}</p>
        : sides
          ? <div style={{ '--board-bar': colors.bar } as CSSProperties} className="flex min-h-0 flex-1 gap-2 px-2">{sides.map((side) => (
              <section key={side.title} aria-label={side.title} className="flex min-h-0 min-w-0 flex-1 flex-col">
                {/* Cada lado rola sozinho: descer no cardápio não tira as mesas da vista */}
                <h4 className="flex shrink-0 items-center gap-2 py-1.5 text-[15px] font-bold leading-tight text-ink">{side.title}<span className="rounded-sm bg-white px-1.5 font-mono text-sm">{side.count}</span></h4>
                {side.count === 0 ? <p className="px-2 py-6 text-center text-sm text-ink-secondary">{side.empty}</p> : <ul className="board-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pb-2">{side.cards}</ul>}
              </section>
            ))}</div>
          : <ul style={{ '--board-bar': colors.bar } as CSSProperties} className={`board-scroll flex-1 overflow-y-auto ${tiles ? 'grid auto-rows-max grid-cols-2 content-start gap-[7px] p-2' : dense ? 'space-y-2 p-2' : 'space-y-3 p-3'}`}>{children}</ul>}
    </section>
  );
}
