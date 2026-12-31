import { Check, Minus, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { BRAND } from '../../lib/brand';
import { formatBRL } from '../../lib/formatters';
import { flavorLabel, flavorPrice, flavorsFor, pizzaProduct, pizzaSizesFor } from '../../lib/pizza';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useStockStore } from '../../stores/useStockStore';
import type { Product } from '../../types/domain';
import { SandubaPizzaView } from '../delivery/sanduba/SandubaSheets';
import { WaiterSheet } from '../waiter/WaiterSheet';

interface PizzaSheetProps {
  /** Sabor tocado no cardápio (já entra marcado) ou a pizza da sacola, ao editar. */
  product: Product;
  initial?: { quantity: number; notes: string | null };
  /** Cardápio do cliente: janela dentro da página, para manter as cores do cardápio. */
  publicMenu?: boolean;
  /** Loja fechada (cardápio do Sanduba): dá para ver tamanhos, sabores e preços, sem pôr na sacola. */
  closedText?: string | null;
  onClose: () => void;
  /** Devolve a mensagem de erro, ou null quando deu certo. */
  onAdd: (product: Product, quantity: number, notes: string) => string | null;
}

/** Montar a pizza: tamanho → sabores → observação. Usada no cardápio, no garçom e no caixa. */
export function PizzaSheet({ product, initial, publicMenu = false, closedText = null, onClose, onAdd }: PizzaSheetProps) {
  const { products, categories } = useStockStore();
  const allSizes = useSettingsStore((s) => s.settings.pizza_sizes);
  const base = products.find((p) => p.id === product.id) ?? product;
  const sizes = pizzaSizesFor(base, categories, allSizes);
  const [sizeId, setSizeId] = useState<string | null>(product.pizza?.size ?? (sizes.length === 1 ? sizes[0]!.id : null));
  const [picked, setPicked] = useState<string[]>(product.pizza?.flavors ?? [product.id]);
  const [quantity, setQuantity] = useState(initial?.quantity ?? 1);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [error, setError] = useState<string | null>(null);

  const size = sizes.find((s) => s.id === sizeId) ?? null;
  const options = useMemo(() => (size ? flavorsFor(size, products, categories) : []), [size, products, categories]);
  const flavors = picked.map((id) => options.find((p) => p.id === id)).filter((p): p is Product => !!p);
  const max = size?.max_flavors ?? 1;
  const full = flavors.length >= max;
  const pizza = size && flavors.length ? pizzaProduct(size, flavors) : null;
  const groups = [...categories].sort((a, b) => a.display_order - b.display_order)
    .map((c) => ({ name: c.name, items: options.filter((p) => p.category_id === c.id) })).filter((g) => g.items.length);
  // Só avisa do preço quando os sabores deste tamanho custam diferente
  const mixedPrices = !!size && new Set(options.map((p) => flavorPrice(size, p))).size > 1;

  useEffect(() => {
    if (!publicMenu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [publicMenu, onClose]);

  const chooseSize = (id: string) => {
    const next = sizes.find((s) => s.id === id)!;
    setSizeId(id);
    setError(null);
    // Tamanho menor: ficam os primeiros sabores escolhidos que ele aceita
    setPicked((current) => {
      const valid = current.filter((fid) => products.some((p) => p.id === fid && flavorPrice(next, p) !== null)).slice(0, next.max_flavors);
      return valid.length ? valid : [product.id];
    });
  };
  const toggle = (id: string) => {
    setError(null);
    setPicked(flavors.some((f) => f.id === id) ? flavors.filter((f) => f.id !== id).map((f) => f.id) : [...flavors.map((f) => f.id), id].slice(0, max));
  };

  const missing = !size ? 'Escolha o tamanho' : !flavors.length ? 'Escolha o sabor' : null;
  const submit = () => {
    if (!pizza) return;
    const problem = onAdd(pizza, quantity, notes.trim());
    if (problem) setError(problem); else onClose();
  };

  // Cardápio do Sanduba: a pizza aparece se formando com a foto de cada sabor
  if (publicMenu && BRAND.id === 'pontox') return (
    <SandubaPizzaView closedText={closedText} base={base} sizes={sizes} size={size} flavors={flavors} max={max} full={full} mixedPrices={mixedPrices} groups={groups} quantity={quantity} notes={notes} error={error} missing={missing}
      total={(pizza?.price ?? 0) * quantity} editing={!!initial} chooseSize={chooseSize} toggle={toggle} setQuantity={setQuantity} setNotes={setNotes} onClose={onClose} onSubmit={submit} />
  );

  const content = (
    <>
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 pb-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold leading-tight text-ink">{max > 1 ? 'Monte sua pizza' : base.name}</h2>
          <p className="mt-0.5 text-[15px] leading-snug text-ink-muted">{!size ? 'Escolha o tamanho para ver os sabores' : flavors.length ? flavors.map((f) => flavorLabel(f.name)).join(' + ') : 'Nenhum sabor escolhido'}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Fechar" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line text-ink"><X className="h-5 w-5" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <div role="radiogroup" aria-label="Tamanho da pizza">
          <p className="mb-2 text-base font-semibold text-ink">Tamanho <span className="font-normal text-ink-muted">· escolha 1</span></p>
          <div className="grid grid-cols-2 gap-2">
            {sizes.map((s) => {
              const on = s.id === sizeId;
              return (
                <button key={s.id} type="button" role="radio" aria-checked={on} onClick={() => chooseSize(s.id)}
                  className={`min-h-[64px] rounded-md border px-3 py-2 text-left ${on ? 'border-brand-500 bg-brand-500 text-white' : 'border-line-strong bg-surface text-ink'}`}>
                  <span className="flex items-baseline justify-between gap-1"><span className="text-base font-semibold leading-tight">{s.label}</span></span>
                  <span className={`block text-[14px] ${on ? 'text-white' : 'text-ink-muted'}`}>{s.max_flavors > 1 ? `até ${s.max_flavors} sabores` : '1 sabor'}</span>
                  <span className="block text-[15px] font-semibold tabular-nums">{formatBRL(flavorPrice(s, base) ?? 0)}</span>
                </button>
              );
            })}
          </div>
        </div>
        {size && max > 1 && (
          <div role="group" aria-label="Sabores">
            <p className="text-base font-semibold text-ink">Sabores <span className="font-normal text-ink-muted" aria-live="polite">· {flavors.length} de até {max}</span></p>
            <p className="mb-2 text-[14px] text-ink-muted">{full ? 'Para trocar, toque em um sabor marcado e escolha outro.' : `Pode escolher até ${max}.`}{mixedPrices && ' Vale o preço do sabor mais caro.'}</p>
            <div className="space-y-4">
              {groups.map((group) => (
                <div key={group.name}>
                  <p className="mb-1.5 text-[14px] font-semibold text-ink-secondary">{group.name}</p>
                  <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                    {group.items.map((p) => {
                      const on = flavors.some((f) => f.id === p.id);
                      return (
                        <button key={p.id} type="button" aria-pressed={on} disabled={!on && full} onClick={() => toggle(p.id)}
                          className={`flex min-h-[48px] items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[15px] font-medium leading-tight disabled:opacity-40 ${on ? 'border-brand-500 bg-brand-50 font-semibold text-ink' : 'border-line-strong bg-surface text-ink'}`}>
                          <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${on ? 'border-brand-500 bg-brand-500 text-white' : 'border-line-strong'}`}>{on && <Check className="h-3.5 w-3.5" />}</span>
                          <span className="min-w-0">{flavorLabel(p.name)}{mixedPrices && <span className="block text-[13px] font-normal text-ink-muted">{formatBRL(flavorPrice(size, p) ?? 0)}</span>}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div>
          <label htmlFor="pizza-notes" className="mb-2 block text-base font-semibold text-ink">Observação <span className="font-normal text-ink-muted">· opcional</span></label>
          <input id="pizza-notes" value={notes} maxLength={140} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: sem cebola" className="h-12 w-full rounded-md border border-line-strong bg-surface px-3 text-base text-ink placeholder:text-ink-muted" />
        </div>
      </div>
      <div className="shrink-0 border-t border-line px-4 pt-3" style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}>
        {error && <p role="alert" className="mb-2 rounded-md border border-rose-200 bg-rose-50 p-2.5 text-[14px] text-rose-700">{error}</p>}
        <div className="flex items-center gap-3">
          <div className="flex h-[52px] shrink-0 items-center rounded-md border border-line-strong">
            <button type="button" aria-label="Diminuir quantidade" disabled={quantity <= 1} onClick={() => setQuantity((q) => q - 1)} className="flex h-[52px] w-11 items-center justify-center text-ink disabled:opacity-40"><Minus className="h-5 w-5" /></button>
            <output aria-live="polite" className="w-7 text-center text-[17px] font-semibold tabular-nums text-ink">{quantity}</output>
            <button type="button" aria-label="Aumentar quantidade" disabled={quantity >= 30} onClick={() => setQuantity((q) => q + 1)} className="flex h-[52px] w-11 items-center justify-center text-ink disabled:opacity-40"><Plus className="h-5 w-5" /></button>
          </div>
          <Button size="lg" block disabled={!!missing} onClick={submit} className="min-w-0 px-2 text-[15px] font-semibold leading-tight">
            {missing ?? `${initial ? 'Salvar' : 'Adicionar'} · ${formatBRL((pizza?.price ?? 0) * quantity)}`}
          </Button>
        </div>
      </div>
    </>
  );

  if (!publicMenu) return <WaiterSheet label="Montar pizza" onClose={onClose}>{content}</WaiterSheet>;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(43,33,28,.5)] sm:items-center sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Montar pizza" onClick={(e) => e.stopPropagation()}
        className="pm-sheet flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[12px] bg-surface pt-4 sm:rounded-2xl">{content}</div>
    </div>
  );
}
