import { useEffect, useState } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { parsePrice } from './PizzaSizesCard';

const toText = (value?: number | string | null) => (Number(value) > 0 ? Number(value).toFixed(2).replace('.', ',') : '');

/** Sanduba do Del: valor mínimo dos produtos para aceitar entrega (o banco também confere). */
export function MinOrderCard() {
  const saved = toText(useSettingsStore((s) => s.settings.min_delivery_order));
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const { notify } = useFeedback();
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const save = () => {
    const value = parsePrice(text);
    if (Number.isNaN(value)) { notify('Confira o valor do pedido mínimo.', 'error'); return; }
    updateSettings({ min_delivery_order: value ?? 0 });
    notify(value ? 'Pedido mínimo salvo.' : 'Entrega sem pedido mínimo.', 'success');
  };
  return (
    <section className="surface-card flex flex-wrap items-end gap-3 p-4" aria-label="Pedido mínimo para entrega">
      <label className="block text-base font-semibold text-ink">Pedido mínimo para entrega (R$)
        <input inputMode="decimal" value={text} placeholder="sem mínimo" onChange={(e) => setText(e.target.value)} className="mt-1 block h-11 w-40 rounded-md border border-line-strong bg-surface px-3 text-base font-normal tabular-nums" />
      </label>
      <button type="button" onClick={save} disabled={text === saved} className="btn-primary min-h-[44px] px-5">Salvar</button>
      <p className="w-full text-sm text-ink-muted">Conta só os produtos, sem a taxa. Retirada e consumo no local não têm mínimo.</p>
    </section>
  );
}
