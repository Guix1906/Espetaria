import { useEffect, useState } from 'react';
import { addressLine, isFilled, searchCustomers, searchTerm, type CustomerFields, type FoundCustomer } from './customerLookup';
import { maskPhoneInput } from './staffOrder';

/** Lista de clientes guardados logo abaixo do nome e do telefone: um toque preenche tudo. */
export function CustomerSuggestions({ query, form, onPick, onDismiss }: { /** O campo que a atendente acabou de mexer; vazio = não procurar. */ query: string; form: CustomerFields; onPick: (customer: FoundCustomer) => void; onDismiss: () => void }) {
  const [found, setFound] = useState<FoundCustomer[]>([]);
  const term = searchTerm(query);
  useEffect(() => {
    if (!term) { setFound([]); return undefined; }
    let alive = true;
    const timer = window.setTimeout(() => { void searchCustomers(term).then((list) => { if (alive) setFound(list); }); }, 300);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [term]);
  const shown = term ? found.filter((c) => !isFilled(c, form)) : [];
  if (!shown.length) return null;
  return (
    <div className="overflow-hidden rounded-md border border-line-strong bg-surface lg:absolute lg:inset-x-0 lg:top-[60px] lg:z-20 lg:shadow-floating">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-muted pl-3 text-sm font-semibold text-ink-secondary">
        <p role="status">{shown.length === 1 ? 'Cliente guardado' : 'Clientes guardados'}: toque para preencher</p>
        <button type="button" onClick={onDismiss} className="min-h-[36px] shrink-0 px-3 underline underline-offset-2">{shown.length === 1 ? 'Não é este' : 'Nenhum destes'}</button>
      </div>
      <ul className="max-h-64 divide-y divide-line overflow-y-auto" aria-label="Clientes guardados">
        {shown.map((c) => (
          <li key={`${c.phone}-${c.street}-${c.number}`}>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(c)} className="block min-h-[52px] w-full px-3 py-2 text-left hover:bg-surface-soft">
              <span className="flex items-baseline justify-between gap-3"><b className="min-w-0 truncate text-[15px] font-semibold text-ink">{c.name || 'Sem nome'}</b><span className="shrink-0 font-mono text-sm text-ink-secondary">{maskPhoneInput(c.phone)}</span></span>
              <span className="block text-sm text-ink-muted">{addressLine(c) ?? 'Sem endereço guardado'}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
