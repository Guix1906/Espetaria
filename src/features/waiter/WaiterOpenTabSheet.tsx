import { Button } from '../../components/ui/Button';
import { ArrowRight } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { RestaurantTable } from '../../types/domain';
import { WaiterSheet } from './WaiterSheet';

interface Props {
  table: RestaurantTable;
  error: string | null;
  onClose: () => void;
  onSubmit: (data: { people: number; name: string; notes: string }) => void;
}

/** Abrir comanda: pessoas (1–99), nome e observação. Nada vem marcado (pedido do dono, 27/12); sem escolher, a mesa abre com 1 pessoa. */
export function WaiterOpenTabSheet({ table, error, onClose, onSubmit }: Props) {
  const [people, setPeople] = useState(0);
  const [customPeople, setCustomPeople] = useState(false);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const submit = (event: FormEvent) => { event.preventDefault(); onSubmit({ people: Math.max(1, people), name, notes }); };
  return (
    <WaiterSheet label={`Abrir comanda da mesa ${table.number}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5 overflow-y-auto px-4 pb-4 pt-1" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
        <div>
          <p className="text-base text-ink-muted">Nova comanda</p>
          <h2 className="font-mono text-[30px] font-bold leading-tight text-ink">Mesa {String(table.number).padStart(2, '0')}</h2>
        </div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2.5 text-base text-rose-800">{error}</p>}
        <fieldset>
          <legend className="mb-2 text-base font-semibold text-ink">Quantas pessoas?</legend>
          <div className="grid grid-cols-4 gap-2">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <button key={n} type="button" aria-pressed={!customPeople && people === n} onClick={() => { setCustomPeople(false); setPeople(n); }}
                className={`h-[52px] rounded-[10px] border font-mono text-lg font-bold ${!customPeople && people === n ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600' : 'border-line-strong bg-white text-ink'}`}>{n}</button>
            ))}
            <button type="button" aria-pressed={customPeople || people >= 8} onClick={() => { setCustomPeople(true); if (people < 8) setPeople(8); }}
              className={`h-[52px] rounded-[10px] border font-mono text-lg font-bold ${customPeople || people >= 8 ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600' : 'border-line-strong bg-white text-ink'}`}>
              {people >= 8 ? people : '8+'}
            </button>
          </div>
          {(customPeople || people >= 8) && (
            <div className="mt-2.5 flex items-center gap-2">
              <label htmlFor="open-tab-people-custom" className="text-sm font-medium text-ink-secondary">Grupo grande:</label>
              <input id="open-tab-people-custom" type="number" min={1} max={99} value={people} onChange={(e) => setPeople(Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)))}
                className="h-11 w-24 rounded-lg border border-line-strong bg-white px-3 text-center font-mono text-lg font-bold" />
              <span className="text-sm text-ink-muted">pessoas</span>
            </div>
          )}
        </fieldset>
        <div>
          <label htmlFor="open-tab-name" className="mb-1.5 block text-base font-semibold text-ink">Nome (opcional)</label>
          <input id="open-tab-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Família Silva"
            className="h-[50px] w-full rounded-lg border border-line-strong bg-white px-3.5 text-base placeholder:text-ink-muted" />
        </div>
        {showNotes ? (
          <div>
            <label htmlFor="open-tab-notes" className="mb-1.5 block text-base font-semibold text-ink">Observação</label>
            <input id="open-tab-notes" type="text" autoFocus value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: Comemorando aniversário"
              className="h-[50px] w-full rounded-lg border border-line-strong bg-white px-3.5 text-base placeholder:text-ink-muted" />
          </div>
        ) : (
          <button type="button" onClick={() => setShowNotes(true)} className="min-h-[44px] text-base font-semibold text-brand-500">+ Adicionar observação</button>
        )}
        <Button type="submit" size="lg" block className="font-semibold">
          Abrir e lançar itens <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </Button>
        <button type="button" onClick={onClose} className="h-11 w-full text-base font-medium text-ink-secondary">Cancelar</button>
      </form>
    </WaiterSheet>
  );
}
