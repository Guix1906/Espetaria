import { Check, Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { EmptyState } from '../../components/ui/EmptyState';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { productFlavors } from '../../lib/productAvailability';
import { callRpc } from '../../lib/remote';
import { useStockStore } from '../../stores/useStockStore';
import type { Product } from '../../types/domain';
import { addFlavor, allFlavors, flavorGroups, flavorProblem, isFlavorOn, isJuiceOn, removeFlavor, toggleFlavor, toggleJuice, toggleProduct, type FlavorChange } from './flavorStock';

// Um de cada vez, na ordem dos toques: marcar e desmarcar rápido não pode chegar trocado ao banco
let saving: Promise<unknown> = Promise.resolve();

/** Caixinha grande: marcada = tem; desmarcada = em falta. */
function Box({ label, on, onToggle, onRemove }: { label: string; on: boolean; onToggle: () => void; onRemove?: () => void }) {
  return (
    <span className={`inline-flex items-stretch overflow-hidden rounded-md border ${on ? 'border-emerald-700 bg-emerald-50' : 'border-line-strong bg-surface'}`}>
      <button type="button" role="checkbox" aria-checked={on} aria-label={`${label}: ${on ? 'tem' : 'em falta'}`} onClick={onToggle} className="flex min-h-[44px] items-center gap-2.5 px-3 text-left text-[15px]">
        <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 ${on ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-400 bg-white'}`}>{on && <Check className="h-4 w-4" strokeWidth={3} />}</span>
        <span className={on ? 'font-semibold text-ink' : 'text-ink-muted line-through'}>{label}</span>
      </button>
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Tirar ${label} da lista`} title="Tirar da lista" className="!min-w-[36px] border-l border-line px-2 text-ink-muted hover:text-rose-700"><X className="mx-auto h-4 w-4" aria-hidden="true" /></button>}
    </span>
  );
}

function AddFlavor({ product, onAdd }: { product: Product; onAdd: (flavor: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-dashed border-line-strong px-3 text-sm font-semibold text-ink-secondary hover:text-ink"><Plus className="h-4 w-4" aria-hidden="true" />Novo sabor</button>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = flavorProblem(product, text);
    setError(problem);
    if (problem) return;
    onAdd(text); setText(''); setOpen(false);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <input autoFocus value={text} onChange={(e) => { setText(e.target.value); setError(null); }} aria-label={`Novo sabor de ${product.name}`} placeholder="Ex.: Fanta Uva" maxLength={40} className="h-11 w-44 rounded-md border border-line-strong bg-surface px-3" />
      <button type="submit" className="btn-primary min-h-[44px]">Incluir</button>
      <button type="button" onClick={() => { setOpen(false); setText(''); setError(null); }} className="btn-ghost min-h-[44px] px-3">Cancelar</button>
      {error && <p role="alert" className="w-full text-sm text-rose-700">{error}</p>}
    </form>
  );
}

/** Produtos → Sabores (Sanduba, 01/01, pedido do dono): o que tem e o que está em falta, salvo na hora do toque. */
export function FlavorStockPanel({ search }: { search: string }) {
  const { products, categories, applyFlavors } = useStockStore();
  const { notify } = useFeedback();
  const confirm = useConfirm();
  const drinkIds = new Set(categories.filter((c) => /bebida/i.test(c.name)).map((c) => c.id));
  const query = search.trim().toLowerCase();
  const groups = flavorGroups(products, (p) => drinkIds.has((p as Product).category_id));
  const find = (...texts: string[]) => !query || texts.join(' ').toLowerCase().includes(query);

  const save = ({ updates, stuck }: FlavorChange) => {
    if (!updates.length) return;
    applyFlavors(updates);
    saving = saving.then(() => callRpc('save_flavors', { p_items: updates }, 'FlavorStock'));
    if (stuck.length) notify(`${stuck.join(', ')}: ficou sem nenhuma bebida para escolher. Pause o combo em Produtos ou marque uma bebida.`, 'error');
  };
  const now = () => useStockStore.getState().products;

  const juices = groups.juices.filter((f) => find(f, 'suco'));
  const flavored = (groups.flavored as Product[]).filter((p) => find(p.name, ...allFlavors(p)))
    .sort((a, b) => Number(drinkIds.has(b.category_id)) - Number(drinkIds.has(a.category_id)) || a.display_order - b.display_order);
  const plain = (groups.plain as Product[]).filter((p) => find(p.name));
  if (!juices.length && !flavored.length && !plain.length) return <EmptyState title="Nenhum sabor encontrado" description="Nada corresponde à busca." />;

  const card = 'surface-card space-y-3 p-4';
  const count = (on: number, all: number) => <span className={`text-sm font-medium ${on === all ? 'text-ink-muted' : 'text-amber-800'}`}>{on === all ? 'Tem todos' : on === 0 ? 'Tudo em falta' : `${all - on} em falta`}</span>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-secondary">Marcado = tem. Desmarcado = em falta: some do cardápio, do garçom e do robô do WhatsApp na hora. Salva sozinho.</p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {juices.length > 0 && (
          <section className={card} aria-label="Sucos">
            <header className="flex items-baseline justify-between gap-3"><h2 className="text-base font-semibold text-ink">Sucos</h2>{count(groups.juices.filter((f) => isJuiceOn(products, f)).length, groups.juices.length)}</header>
            <p className="text-sm text-ink-muted">Vale para o copo, a jarra e os combos de uma vez.</p>
            <div className="flex flex-wrap gap-2">{juices.map((f) => { const on = isJuiceOn(products, f); return <Box key={f} label={f} on={on} onToggle={() => save(toggleJuice(now(), f, !on))} />; })}</div>
          </section>
        )}
        {plain.length > 0 && (
          <section className={card} aria-label="Outras bebidas">
            <header className="flex items-baseline justify-between gap-3"><h2 className="text-base font-semibold text-ink">Outras bebidas</h2>{count(groups.plain.filter((p) => p.available).length, groups.plain.length)}</header>
            <div className="flex flex-wrap gap-2">{plain.map((p) => <Box key={p.id} label={p.name} on={p.available} onToggle={() => save(toggleProduct(now(), p.id, !p.available))} />)}</div>
          </section>
        )}
        {flavored.map((p) => {
          const list = allFlavors(p);
          const written = productFlavors(p.description);
          return (
            <section key={p.id} className={card} aria-label={p.name}>
              <header className="flex items-baseline justify-between gap-3"><h2 className="text-base font-semibold text-ink">{p.name}</h2>{count(list.filter((f) => isFlavorOn(p, f)).length, list.length)}</header>
              <div className="flex flex-wrap gap-2">
                {list.map((f) => {
                  const on = isFlavorOn(p, f);
                  return <Box key={f} label={f} on={on} onToggle={() => save(toggleFlavor(now(), p.id, f, !on))}
                    onRemove={!on && !written.includes(f) ? () => void confirm({ title: 'Tirar da lista', message: `Tirar "${f}" de ${p.name}? Use só se não vai mais vender. Para hoje, basta deixar desmarcado.`, confirmText: 'Tirar' }).then((ok) => { if (ok) save(removeFlavor(now(), p.id, f)); }) : undefined} />;
                })}
                <AddFlavor product={p} onAdd={(f) => save(addFlavor(now(), p.id, f))} />
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
