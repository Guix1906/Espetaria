import { useEffect, useState } from 'react';
import { Pizza } from 'lucide-react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { flavorLabel, isPizzaCategory } from '../../lib/pizza';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useStockStore } from '../../stores/useStockStore';
import type { PizzaSize } from '../../types/domain';

const INPUT = 'h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base tabular-nums disabled:opacity-60';
/** 0 = sabor que não é vendido naquele tamanho (posto em Produtos → Preços); em branco usa o preço do grupo. */
const toText = (value?: number | null) => (value ? value.toFixed(2).replace('.', ',') : value === 0 ? '0' : '');
/** "55", "55,00" ou "1.055,00" → número; vazio → null; texto inválido → NaN. */
export function parsePrice(text: string): number | null {
  const clean = text.replace(/R\$|\s/g, '');
  if (!clean) return null;
  const value = Number(clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : NaN;
}

type Draft = Omit<PizzaSize, 'prices'> & { prices: Record<string, string> | null };
const toDraft = (sizes: PizzaSize[]): Draft[] => sizes.map((s) => ({ ...s, prices: s.prices ? Object.fromEntries(Object.entries(s.prices).map(([k, v]) => [k, toText(v)])) : null }));

/** Sanduba do Del: tamanhos da pizza, quantos sabores cada um aceita e o preço por grupo. */
export function PizzaSizesCard() {
  const { settings, updateSettings } = useSettingsStore();
  const categories = useStockStore((s) => s.categories).filter((c) => c.active && isPizzaCategory(c.name));
  const products = useStockStore((s) => s.products).filter((p) => p.active);
  const canEdit = useAuthStore((s) => s.currentProfile.role) === 'MASTER';
  const { notify } = useFeedback();
  const saved = JSON.stringify(settings.pizza_sizes ?? []);
  const [draft, setDraft] = useState<Draft[]>(() => toDraft(settings.pizza_sizes ?? []));
  useEffect(() => { setDraft(toDraft(JSON.parse(saved) as PizzaSize[])); }, [saved]);

  const patch = (id: string, change: Partial<Draft>) => setDraft((list) => list.map((s) => (s.id === id ? { ...s, ...change } : s)));

  const save = () => {
    const next: PizzaSize[] = draft.map((s) => ({ ...s, prices: s.prices ? Object.fromEntries(Object.entries(s.prices).map(([k, v]) => [k, v.trim() === '0' ? 0 : parsePrice(v)])) : null }));
    const wrong = next.find((s) => s.prices && Object.values(s.prices).some((v) => Number.isNaN(v)));
    if (wrong) { notify(`Confira os preços do tamanho ${wrong.label}.`, 'error'); return; }
    const empty = next.find((s) => s.active && s.prices && !Object.values(s.prices).some(Boolean));
    if (empty) { notify(`Preencha o preço do tamanho ${empty.label} ou deixe ele desligado.`, 'error'); return; }
    updateSettings({ pizza_sizes: next });
    notify('Tamanhos de pizza salvos. O cardápio e o garçom já usam estes preços.', 'success');
  };

  if (!draft.length) return <p className="surface-card p-5 text-sm text-ink-muted">Os tamanhos de pizza ainda não foram carregados. Confira a internet e abra esta tela de novo.</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="icon-tile"><Pizza className="h-5 w-5" aria-hidden="true" /></span>
        <div>
          <h3 className="text-base font-bold text-ink">Tamanhos e preços das pizzas</h3>
          <p className="text-sm text-ink-muted">O preço do grupo vale para todos os sabores dele; sabor com preço próprio usa o dele. Tudo em branco, ou 0 no sabor: não é vendido naquele tamanho. Para mudar vários preços de uma vez, use Produtos → Preços. Com sabores de preços diferentes, vale o mais caro.</p>
        </div>
      </div>
      {!canEdit && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">Só o proprietário (Master) pode alterar os preços.</p>}
      {draft.map((s) => (
        <section key={s.id} aria-label={s.label} className="surface-card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex min-h-[44px] items-center gap-2.5 text-base font-semibold text-ink">
              <input type="checkbox" disabled={!canEdit} checked={s.active} onChange={(e) => patch(s.id, { active: e.target.checked })} className="h-5 w-5 accent-brand-500" />
              {s.label}<span className="text-sm font-normal text-ink-muted">{s.active ? 'à venda' : 'desligado'}</span>
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-secondary">Máximo de sabores
              <select disabled={!canEdit} value={s.max_flavors} onChange={(e) => patch(s.id, { max_flavors: Number(e.target.value) })} className={`${INPUT} w-20`}>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          {s.prices ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {categories.map((c) => (
                <label key={c.id} className="block text-sm font-semibold text-ink-secondary">{c.name}
                  <span className="relative mt-1 block"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base font-normal text-ink-muted">R$</span>
                    <input inputMode="decimal" disabled={!canEdit} value={s.prices?.[c.id] ?? ''} placeholder="não vende" onChange={(e) => patch(s.id, { prices: { ...s.prices, [c.id]: e.target.value } })} className={`${INPUT} pl-10 font-normal`} /></span>
                </label>
              ))}
            </div>
          ) : <p className="text-sm text-ink-muted">Usa o preço de cada sabor cadastrado em Produtos.</p>}
        </section>
      ))}
      <h3 className="pt-2 text-base font-bold text-ink">Preço próprio por sabor</h3>
      {categories.map((c) => (
        <section key={c.id} aria-label={c.name} className="surface-card divide-y divide-line px-4">
          <h4 className="py-3 text-sm font-semibold text-ink-secondary">{c.name}</h4>
          {products.filter((p) => p.category_id === c.id).map((p) => {
            const own = draft.filter((s) => s.prices?.[p.id]).length;
            return (
              <details key={p.id}>
                <summary className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 text-base font-medium text-ink">{flavorLabel(p.name)}<span className="text-sm font-normal text-ink-muted">{own ? 'preço próprio' : 'preço do grupo'}</span></summary>
                <div className="grid grid-cols-2 gap-3 pb-4 sm:grid-cols-5">
                  {draft.filter((s) => s.prices).map((s) => (
                    <label key={s.id} className="block text-sm text-ink-secondary">{s.label}
                      <input inputMode="decimal" disabled={!canEdit} value={s.prices?.[p.id] ?? ''} placeholder={s.prices?.[c.id] || 'não vende'} onChange={(e) => patch(s.id, { prices: { ...s.prices, [p.id]: e.target.value } })} className={`${INPUT} mt-1`} />
                    </label>
                  ))}
                </div>
              </details>
            );
          })}
        </section>
      ))}
      <button type="button" className="btn-primary min-h-[44px] px-5" disabled={!canEdit} onClick={save}>Salvar preços</button>
    </div>
  );
}
