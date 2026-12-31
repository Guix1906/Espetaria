import { useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { todayISO } from '../../lib/financeData';

export interface Period { from: string; to: string; preset: string }

function monthBounds(offset: number) {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { from: first.toLocaleDateString('sv-SE'), to: last.toLocaleDateString('sv-SE') };
}

export const PERIOD_PRESETS: { id: string; label: string; make: () => { from: string; to: string } }[] = [
  { id: 'today', label: 'Hoje', make: () => ({ from: todayISO(), to: todayISO() }) },
  { id: '7d', label: 'Últimos 7 dias', make: () => ({ from: todayISO(-6), to: todayISO() }) },
  { id: '30d', label: 'Últimos 30 dias', make: () => ({ from: todayISO(-29), to: todayISO() }) },
  { id: 'month', label: 'Este mês', make: () => monthBounds(0) },
  { id: 'last', label: 'Mês passado', make: () => monthBounds(-1) },
  { id: '12m', label: 'Últimos 12 meses', make: () => { const d = new Date(); return { from: new Date(d.getFullYear(), d.getMonth() - 11, 1).toLocaleDateString('sv-SE'), to: monthBounds(0).to }; } },
  { id: 'year', label: 'Este ano', make: () => { const y = new Date().getFullYear(); return { from: `${y}-01-01`, to: `${y}-12-31` }; } },
  { id: 'next', label: 'Próximos 30 dias', make: () => ({ from: todayISO(), to: todayISO(29) }) },
];

export function defaultPeriod(id = 'month'): Period {
  const preset = PERIOD_PRESETS.find((p) => p.id === id) ?? PERIOD_PRESETS[3]!;
  return { ...preset.make(), preset: preset.id };
}

const dateInput = '!border-0 !shadow-none !ring-0 h-11 min-w-0 flex-1 bg-transparent px-2 font-mono text-[13px] tabular-nums outline-none focus-visible:bg-surface-muted sm:w-[8.5rem] sm:flex-none';

/** Data inteira e de um ano possível: enquanto o ano está sendo digitado o navegador entrega "0002-12-27". */
export const isUsableDate = (date: string) => /^20[2-9]\d-\d{2}-\d{2}$/.test(date);

function DateField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (date: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <><label className="sr-only" htmlFor={id}>{label}</label><input id={id} type="date" className={dateInput} value={draft} onChange={(e) => { setDraft(e.target.value); if (isUsableDate(e.target.value)) onChange(e.target.value); }} onBlur={() => { if (!isUsableDate(draft)) setDraft(value); }} /></>;
}

/** Período em uma barra só: lista de atalhos + intervalo de datas. */
export function PeriodPicker({ value, onChange, presets, showDates = false }: { value: Period; onChange: (p: Period) => void; presets?: string[]; showDates?: boolean }) {
  const list = PERIOD_PRESETS.filter((p) => !presets || presets.includes(p.id));
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center" aria-label="Período">
      <div className="flex h-11 items-center rounded-md border border-line-strong bg-surface pl-2.5">
        <CalendarDays className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
        <label className="sr-only" htmlFor="period-preset">Período</label>
        <select
          id="period-preset"
          className="!min-h-0 !border-0 !bg-transparent !shadow-none !ring-0 h-full min-w-0 flex-1 cursor-pointer pl-2 pr-3 text-sm font-medium outline-none sm:flex-none"
          value={value.preset}
          onChange={(e) => { const p = list.find((x) => x.id === e.target.value); if (p) onChange({ ...p.make(), preset: p.id }); else onChange({ ...value, preset: 'custom' }); }}
        >
          {list.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          <option value="custom">Escolher datas</option>
        </select>
      </div>
      {/* Nos relatórios as datas só aparecem quando pedidas; no Financeiro ficam sempre à vista (pedido do dono, 27/12) */}
      {(showDates || value.preset === 'custom') && <div className="flex items-center rounded-md border border-line-strong bg-surface text-sm">
        <span className="pl-2.5 text-ink-muted" aria-hidden="true">De</span>
        <DateField id="period-from" label="Data inicial" value={value.from} onChange={(from) => onChange({ from, to: from > value.to ? from : value.to, preset: 'custom' })} />
        <span className="text-ink-muted" aria-hidden="true">até</span>
        <DateField id="period-to" label="Data final" value={value.to} onChange={(to) => onChange({ from: to < value.from ? to : value.from, to, preset: 'custom' })} />
      </div>}
    </div>
  );
}

/** Abas de seção: o componente fica em SectionTabs.tsx (reexportado aqui para quem já importa daqui). */
export { SectionTabs } from './SectionTabs';
