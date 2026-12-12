import { Banknote, CreditCard, QrCode } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { formatBRL } from '../../lib/formatters';
import { tableShortLabel } from '../../lib/localTables';
import type { RestaurantTable, Tab } from '../../types/domain';
import type { PaymentMethod } from '../../types/enums';
import { WaiterSheet } from './WaiterSheet';

const METHODS: { id: PaymentMethod; label: string; icon: typeof QrCode }[] = [
  { id: 'PIX', label: 'PIX', icon: QrCode },
  { id: 'DINHEIRO', label: 'Dinheiro', icon: Banknote },
  { id: 'DEBITO', label: 'Débito', icon: CreditCard },
  { id: 'CREDITO', label: 'Crédito', icon: CreditCard },
];

/** Texto digitado ("120,50") em número; vazio ou inválido vira null. */
export function parseMoneyInput(text: string): number | null {
  const clean = text.trim().replace(/\s|R\$/g, '');
  if (!clean) return null;
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

interface Props {
  table: RestaurantTable;
  tab: Tab;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (data: { method: PaymentMethod; amount: number; notes: string }) => void;
}

/**
 * "Recebi o pagamento" (garçom no celular): forma de pagamento, valor e observação.
 * A mesa NÃO é encerrada; fica "Em fechamento" com o nome do garçom até o caixa encerrar.
 */
export function WaiterReceivePaymentSheet({ table, tab, busy = false, error, onClose, onSubmit }: Props) {
  const [method, setMethod] = useState<PaymentMethod | null>(tab.payment_received_method ?? null);
  const [whole, setWhole] = useState(tab.payment_received_amount == null || Math.abs(Number(tab.payment_received_amount) - tab.total) < 0.01);
  const [amountText, setAmountText] = useState(tab.payment_received_amount != null && !whole ? String(tab.payment_received_amount).replace('.', ',') : '');
  const [notes, setNotes] = useState(tab.payment_received_notes ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const amount = whole ? tab.total : parseMoneyInput(amountText);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!method) { setLocalError('Escolha como o cliente pagou.'); return; }
    if (!amount) { setLocalError('Informe quanto você recebeu.'); return; }
    setLocalError(null);
    onSubmit({ method, amount, notes });
  };
  const shownError = localError ?? error;

  return (
    <WaiterSheet label={`Recebi o pagamento — ${tableShortLabel(table, tab.customer_name)}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5 overflow-y-auto px-4 pb-4 pt-1" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
        <div>
          <p className="text-base text-ink-muted">Recebi o pagamento</p>
          <h2 className="text-[26px] font-bold leading-tight text-ink">{tableShortLabel(table, tab.customer_name)}</h2>
          <p className="mt-1 text-base text-ink-secondary">Total da conta <strong className="font-mono tabular-nums text-ink">{formatBRL(tab.total)}</strong></p>
        </div>

        {shownError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2.5 text-base text-rose-800">{shownError}</p>}

        <fieldset>
          <legend className="mb-2 text-base font-semibold text-ink">Como o cliente pagou?</legend>
          <div className="grid grid-cols-2 gap-2">
            {METHODS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={method === id} onClick={() => { setMethod(id); setLocalError(null); }}
                className={`flex h-[52px] items-center justify-center gap-2 rounded-[10px] border text-base font-semibold ${method === id ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600' : 'border-line-strong bg-white text-ink'}`}>
                <Icon className="h-4 w-4" aria-hidden="true" />{label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2 text-base font-semibold text-ink">Quanto você recebeu?</legend>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-pressed={whole} onClick={() => setWhole(true)}
              className={`flex min-h-[52px] flex-col items-center justify-center rounded-[10px] border px-2 text-base font-semibold ${whole ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600' : 'border-line-strong bg-white text-ink'}`}>
              Conta inteira<span className="font-mono text-sm font-medium tabular-nums">{formatBRL(tab.total)}</span>
            </button>
            <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}
              className={`min-h-[52px] rounded-[10px] border px-2 text-base font-semibold ${!whole ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600' : 'border-line-strong bg-white text-ink'}`}>
              Outro valor
            </button>
          </div>
          {!whole && (
            <div className="relative mt-2">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-ink-muted">R$</span>
              <input type="text" inputMode="decimal" autoFocus aria-label="Valor recebido" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="0,00"
                className="h-[52px] w-full rounded-lg border border-line-strong bg-white pl-11 pr-3 font-mono text-xl font-bold tabular-nums placeholder:text-ink-muted" />
            </div>
          )}
        </fieldset>

        <div>
          <label htmlFor="receive-notes" className="mb-1.5 block text-base font-semibold text-ink">Observação (opcional)</label>
          <input id="receive-notes" type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: metade no PIX, metade no cartão"
            className="h-[50px] w-full rounded-lg border border-line-strong bg-white px-3.5 text-base placeholder:text-ink-muted" />
        </div>

        <p className="text-sm text-ink-muted">A mesa não é encerrada: ela fica "Em fechamento" com o seu nome e o caixa encerra.</p>

        <Button type="submit" size="lg" block className="font-semibold" disabled={busy}>
          {busy ? 'Enviando...' : `Recebi ${amount ? formatBRL(amount) : ''}`.trim()}
        </Button>
        <button type="button" onClick={onClose} className="h-11 w-full text-base font-medium text-ink-secondary">Cancelar</button>
      </form>
    </WaiterSheet>
  );
}
