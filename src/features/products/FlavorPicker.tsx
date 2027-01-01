import { Check, Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { productFlavors } from '../../lib/productAvailability';
import { callRpc } from '../../lib/remote';
import { useStockStore } from '../../stores/useStockStore';
import type { Product } from '../../types/domain';
import { addFlavor, allFlavors, flavorProblem, isFlavorOn, removeFlavor, stillSelling, toggleFlavor, type FlavorChange } from './flavorStock';

// Um de cada vez, na ordem dos toques: marcar e desmarcar rápido não pode chegar trocado ao banco
let saving: Promise<unknown> = Promise.resolve();
export const productsNow = () => useStockStore.getState().products;

/** Grava no toque, pela mesma fila, venha da lista de Produtos ou da aba Sabores em falta. */
export function useSaveFlavors() {
  const { notify } = useFeedback();
  return ({ updates, stuck }: FlavorChange) => {
    if (!updates.length) return;
    useStockStore.getState().applyFlavors(updates);
    saving = saving.then(() => callRpc('save_flavors', { p_items: updates }, 'FlavorStock'));
    if (stuck.length) notify(`${stuck.join(', ')}: ficou sem nenhuma bebida para escolher. Pause o combo em Produtos ou marque uma bebida.`, 'error');
  };
}

/** Caixinha grande: marcada = tem; desmarcada = em falta. */
export function FlavorBox({ label, detail, on, onToggle, onRemove }: { label: string; /** Preço, quando muda de um sabor para o outro. */ detail?: string; on: boolean; onToggle: () => void; onRemove?: () => void }) {
  return (
    <span className={`flex min-w-0 items-stretch overflow-hidden rounded-md border ${on ? 'border-emerald-700 bg-emerald-50' : 'border-line-strong bg-surface'}`}>
      <button type="button" role="checkbox" aria-checked={on} aria-label={`${label}: ${on ? 'tem' : 'em falta'}`} onClick={onToggle} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 px-2.5 py-1 text-left text-[15px] leading-tight">
        <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 ${on ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400 bg-white'}`}>{on && <Check className="h-4 w-4" strokeWidth={3} />}</span>
        {/* No celular o preço fica embaixo do nome, senão "Abacaxi" quebra no meio */}
        <span className="flex min-w-0 flex-col sm:flex-row sm:items-center sm:gap-2">
          <span className={`min-w-0 break-words ${on ? 'font-semibold text-ink' : 'text-ink-muted line-through'}`}>{label}</span>
          {detail && <span className="shrink-0 font-mono text-[13px] tabular-nums text-ink-muted">{detail}</span>}
        </span>
      </button>
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Tirar ${label} da lista`} title="Tirar da lista" className="!min-w-[36px] shrink-0 border-l border-line px-2 text-ink-muted hover:text-rose-700"><X className="mx-auto h-4 w-4" aria-hidden="true" /></button>}
    </span>
  );
}

/** No celular as caixinhas ficam em duas colunas certinhas, boas para o dedo; no computador, lado a lado. */
export const FLAVOR_GRID = 'grid grid-cols-2 gap-2 sm:flex sm:flex-wrap';

export function AddFlavor({ product, onAdd, startOpen = false, onClose }: { product: Product; onAdd: (flavor: string) => void; startOpen?: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-dashed border-line-strong px-2.5 text-sm font-semibold text-ink-secondary hover:text-ink"><Plus className="h-4 w-4" aria-hidden="true" />Novo sabor</button>;
  const close = () => { setOpen(false); setText(''); setError(null); onClose?.(); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = flavorProblem(product, text);
    setError(problem);
    if (problem) return;
    onAdd(text); close();
  };
  return (
    <form onSubmit={submit} className="col-span-2 flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <input autoFocus value={text} onChange={(e) => { setText(e.target.value); setError(null); }} aria-label={`Novo sabor de ${product.name}`} placeholder="Ex.: Fanta Uva" maxLength={40} className="h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base sm:w-44" />
      <button type="submit" className="btn-primary min-h-[44px]">Incluir</button>
      <button type="button" onClick={close} className="btn-ghost min-h-[44px] px-3">Cancelar</button>
      {error && <p role="alert" className="w-full text-sm text-rose-700">{error}</p>}
    </form>
  );
}

/** Os sabores de um produto: uma caixinha para cada um. `adding` abre direto o campo (produto que ainda não tem sabor nenhum). */
export function FlavorPicker({ product, adding, onAdded }: { product: Product; adding?: boolean; onAdded?: () => void }) {
  const save = useSaveFlavors();
  const { notify } = useFeedback();
  const confirm = useConfirm();
  const written = productFlavors(product.description);
  const toggle = (flavor: string, on: boolean) => {
    save(toggleFlavor(productsNow(), product.id, flavor, !on));
    // Goiaba faltou no copo, mas a jarra continua vendendo: a pessoa precisa saber
    const others = on ? stillSelling(productsNow(), product.id, flavor) : [];
    if (others.length) notify(`${flavor} em falta em ${product.name}. Continua à venda em: ${others.join(', ')}.`, 'info');
  };
  const remove = (flavor: string) => void confirm({ title: 'Tirar da lista', message: `Tirar "${flavor}" de ${product.name}? Use só se não vai mais vender. Para hoje, basta deixar desmarcado.`, confirmText: 'Tirar' })
    .then((ok) => { if (ok) save(removeFlavor(productsNow(), product.id, flavor)); });
  return (
    <div role="group" aria-label={`Sabores de ${product.name}`} className={FLAVOR_GRID}>
      {allFlavors(product).map((f) => {
        const on = isFlavorOn(product, f);
        return <FlavorBox key={f} label={f} on={on} onToggle={() => toggle(f, on)} onRemove={!on && !written.includes(f) ? () => remove(f) : undefined} />;
      })}
      <AddFlavor product={product} startOpen={adding} onClose={onAdded} onAdd={(f) => save(addFlavor(productsNow(), product.id, f))} />
    </div>
  );
}
