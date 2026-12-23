import { Gift, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FilterChip } from '../../components/ui/FilterChip';
import { StatusTag } from '../../components/ui/StatusTag';
import type { LoyaltyCard, LoyaltyConfig } from './loyalty';

const PAGE = 50;
type Show = 'PROGRESS' | 'CLOSE' | 'PRIZE';
/** Falta pouco: últimos 5 pedidos antes de completar o cartão. */
const CLOSE = 5;

/** Desempenho da fidelidade: telefone, pedidos feitos e a barra até completar o cartão. */
export function LoyaltyPerformance({ cards, cfg, maskPhone, onOpen }: { cards: LoyaltyCard[]; cfg: LoyaltyConfig; maskPhone: (phone: string) => string; onOpen: (card: LoyaltyCard) => void }) {
  const [show, setShow] = useState<Show>('PROGRESS');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const lists = useMemo(() => {
    const sorted = [...cards].sort((a, b) => b.inCycle - a.inCycle || b.available.length - a.available.length || a.phone.localeCompare(b.phone));
    return {
      PROGRESS: sorted.filter((c) => c.inCycle > 0),
      CLOSE: sorted.filter((c) => c.inCycle >= cfg.cycle - CLOSE),
      PRIZE: sorted.filter((c) => c.available.length > 0).sort((a, b) => b.available.length - a.available.length || b.inCycle - a.inCycle),
    };
  }, [cards, cfg.cycle]);
  const shown = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('pt-BR');
    const digits = q.replace(/\D/g, '');
    return q ? lists[show].filter((c) => c.name.toLocaleLowerCase('pt-BR').includes(q) || (digits.length > 2 && c.phone.includes(digits))) : lists[show];
  }, [lists, show, search]);
  const pick = (next: Show) => { setShow(next); setLimit(PAGE); };
  const n = (v: number) => v.toLocaleString('pt-BR');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FilterChip active={show === 'PROGRESS'} count={lists.PROGRESS.length} onClick={() => pick('PROGRESS')}>Com progresso</FilterChip>
        <FilterChip active={show === 'CLOSE'} count={lists.CLOSE.length} onClick={() => pick('CLOSE')}>Faltam {CLOSE} ou menos</FilterChip>
        <FilterChip active={show === 'PRIZE'} count={lists.PRIZE.length} onClick={() => pick('PRIZE')}>Com prêmio para usar</FilterChip>
        <label className="relative ml-auto w-full sm:w-72">
          <span className="sr-only">Buscar por telefone ou nome</span>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input className="h-11 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-base text-ink sm:text-sm" placeholder="Telefone ou nome" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
        </label>
      </div>

      {shown.length === 0 ? <EmptyState icon={Gift} title="Nenhum cliente nesta lista" description="Troque o filtro ou a busca." /> : (
        <>
          <p className="text-sm text-ink-muted" role="status">{n(shown.length)} {shown.length === 1 ? 'cliente' : 'clientes'}</p>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {shown.slice(0, limit).map((c) => (
              <li key={c.phone}>
                <button type="button" onClick={() => onOpen(c)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 p-3 text-left hover:bg-surface-muted md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_130px]"
                  aria-label={`${c.name || 'Sem nome'}, ${maskPhone(c.phone)}: ${c.inCycle} de ${cfg.cycle} pedidos`}>
                  <span className="min-w-0"><span className="block whitespace-nowrap font-mono text-base font-semibold text-ink">{maskPhone(c.phone)}</span><span className="block truncate text-sm text-ink-muted">{c.name || 'Sem nome'}</span></span>
                  <span className="order-last col-span-2 flex items-center gap-3 md:order-none md:col-span-1">
                    <span className="w-7 shrink-0 text-right font-mono text-base font-bold text-ink">{c.inCycle}</span>
                    <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded bg-surface-muted"><span className="block h-full rounded bg-brand-600" style={{ width: `${(c.inCycle / cfg.cycle) * 100}%` }} /></span>
                    <span className="w-7 shrink-0 font-mono text-base text-ink-muted">{cfg.cycle}</span>
                  </span>
                  <span className="text-right text-sm">{c.available.length > 0
                    ? <StatusTag kind="ready">{c.available.length} {c.available.length === 1 ? 'prêmio' : 'prêmios'}</StatusTag>
                    : <span className="text-ink-muted">{cfg.cycle - c.inCycle === 1 ? 'falta 1' : `faltam ${cfg.cycle - c.inCycle}`}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
          {shown.length > limit && <div className="flex justify-center"><Button variant="secondary" onClick={() => setLimit((v) => v + PAGE)}>Mostrar mais {Math.min(PAGE, shown.length - limit)}</Button></div>}
        </>
      )}
    </div>
  );
}
