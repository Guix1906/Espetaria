import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { cleanExtraName } from '../../lib/extras';
import { isPizzaCategory } from '../../lib/pizza';
import { generateId } from '../../lib/utils';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useStockStore } from '../../stores/useStockStore';
import type { MenuExtras } from '../../types/domain';
import { parsePrice } from './PizzaSizesCard';

const INPUT = 'h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base disabled:opacity-60';
const EMPTY: MenuExtras = { products: [], items: [] };
interface Draft { products: string[]; items: { id: string; name: string; price: string; active: boolean }[] }
const toDraft = (extras: MenuExtras): Draft => ({ products: extras.products, items: extras.items.map((e) => ({ ...e, price: e.price.toFixed(2).replace('.', ',') })) });

/** Sanduba do Del: adicionais pagos (nome, preço, ligado) e os itens do cardápio que aceitam. */
export function ExtrasCard() {
  const { settings, updateSettings } = useSettingsStore();
  const categories = useStockStore((s) => s.categories).filter((c) => c.active && !isPizzaCategory(c.name));
  const products = useStockStore((s) => s.products).filter((p) => p.active);
  const canEdit = useAuthStore((s) => s.currentProfile.role) === 'MASTER';
  const { notify } = useFeedback();
  const saved = JSON.stringify(settings.menu_extras ?? EMPTY);
  const [draft, setDraft] = useState<Draft>(() => toDraft(settings.menu_extras ?? EMPTY));
  useEffect(() => { setDraft(toDraft(JSON.parse(saved) as MenuExtras)); }, [saved]);

  const patch = (id: string, change: Partial<Draft['items'][number]>) => setDraft((d) => ({ ...d, items: d.items.map((e) => (e.id === id ? { ...e, ...change } : e)) }));
  const setProducts = (ids: string[], on: boolean) => setDraft((d) => ({ ...d, products: on ? [...new Set([...d.products, ...ids])] : d.products.filter((id) => !ids.includes(id)) }));

  const save = () => {
    const items = draft.items.map((e) => ({ id: e.id, name: cleanExtraName(e.name), price: parsePrice(e.price) ?? NaN, active: e.active }));
    if (items.some((e) => !e.name)) { notify('Tem um adicional sem nome. Preencha ou apague a linha.', 'error'); return; }
    const wrong = items.find((e) => Number.isNaN(e.price));
    if (wrong) { notify(`Confira o preço de ${wrong.name}.`, 'error'); return; }
    const names = items.map((e) => e.name.toLocaleLowerCase('pt-BR'));
    const repeated = items.find((_, i) => names.indexOf(names[i]!) !== i);
    if (repeated) { notify(`${repeated.name} está repetido na lista.`, 'error'); return; }
    updateSettings({ menu_extras: { products: draft.products, items } });
    notify('Adicionais salvos. O cardápio e o garçom já usam estes preços.', 'success');
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="icon-tile"><Plus className="h-5 w-5" aria-hidden="true" /></span>
        <div>
          <h3 className="text-base font-bold text-ink">Adicionais pagos</h3>
          <p className="text-sm text-ink-muted">O cliente e o garçom escolhem ao pedir, e o preço soma no item. Acabou hoje? É só desmarcar. Pizza não usa adicional.</p>
        </div>
      </div>
      {!canEdit && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">Só o proprietário (Master) pode alterar os adicionais.</p>}
      <section aria-label="Lista de adicionais" className="surface-card divide-y divide-line px-4">
        {draft.items.length === 0 && <p className="py-4 text-sm text-ink-muted">Nenhum adicional cadastrado.</p>}
        {draft.items.map((e) => (
          <div key={e.id} className="flex items-center gap-2 py-2.5">
            <input type="checkbox" aria-label={`${e.name || 'Adicional novo'} à venda`} disabled={!canEdit} checked={e.active} onChange={(ev) => patch(e.id, { active: ev.target.checked })} className="h-5 w-5 shrink-0 accent-brand-500" />
            <input aria-label="Nome do adicional" disabled={!canEdit} value={e.name} maxLength={40} placeholder="Ex.: Bacon" onChange={(ev) => patch(e.id, { name: ev.target.value })} className={`${INPUT} min-w-0 flex-1 ${e.active ? '' : 'text-ink-muted'}`} />
            <span className="relative w-[112px] shrink-0"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-ink-muted">R$</span>
              <input aria-label={`Preço de ${e.name || 'adicional novo'}`} inputMode="decimal" disabled={!canEdit} value={e.price} onChange={(ev) => patch(e.id, { price: ev.target.value })} className={`${INPUT} pl-10 tabular-nums`} /></span>
            <button type="button" disabled={!canEdit} aria-label={`Apagar ${e.name || 'adicional novo'}`} onClick={() => setDraft((d) => ({ ...d, items: d.items.filter((x) => x.id !== e.id) }))} className="flex h-11 w-11 shrink-0 items-center justify-center text-ink-muted disabled:opacity-40"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
          </div>
        ))}
      </section>
        <button type="button" className="btn-secondary min-h-[44px] px-4" disabled={!canEdit} onClick={() => setDraft((d) => ({ ...d, items: [...d.items, { id: generateId(), name: '', price: '', active: true }] }))}>Incluir adicional</button>
      <h3 className="pt-2 text-base font-bold text-ink">Itens que aceitam adicionais</h3>
      <section aria-label="Itens que aceitam adicionais" className="surface-card divide-y divide-line px-4">
        {categories.map((c) => {
          const items = products.filter((p) => p.category_id === c.id);
          const on = items.filter((p) => draft.products.includes(p.id)).length;
          if (!items.length) return null;
          return (
            <details key={c.id}>
              <summary className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 text-base font-medium text-ink">{c.name}<span className="text-sm font-normal text-ink-muted">{on ? `${on} de ${items.length}` : 'nenhum'}</span></summary>
              <div className="grid gap-x-4 pb-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="flex min-h-[44px] items-center gap-2.5 text-base font-semibold text-ink sm:col-span-2 lg:col-span-3">
                  <input type="checkbox" disabled={!canEdit} checked={on === items.length} onChange={(e) => setProducts(items.map((p) => p.id), e.target.checked)} className="h-5 w-5 accent-brand-500" />Todos
                </label>
                {items.map((p) => (
                  <label key={p.id} className="flex min-h-[44px] items-center gap-2.5 text-base text-ink">
                    <input type="checkbox" disabled={!canEdit} checked={draft.products.includes(p.id)} onChange={(e) => setProducts([p.id], e.target.checked)} className="h-5 w-5 accent-brand-500" />{p.name}
                  </label>
                ))}
              </div>
            </details>
          );
        })}
      </section>
      <button type="button" className="btn-primary min-h-[44px] px-5" disabled={!canEdit} onClick={save}>Salvar adicionais</button>
    </div>
  );
}
