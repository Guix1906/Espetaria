import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { formatBRL } from '../../lib/formatters';
import type { JuiceLine } from '../../lib/juiceGroup';
import type { Product } from '../../types/domain';
import { AddFlavor, FLAVOR_GRID, FlavorBox, productsNow, useSaveFlavors } from './FlavorPicker';
import { addFlavor, allFlavors, isFlavorOn, stillSelling, toggleFlavor } from './flavorStock';

interface JuiceBlockProps {
  line: JuiceLine;
  members: Product[];
  /** Produto pausado: tocar no sabor dele traz o produto de volta ao cardápio. */
  onActivate: (product: Product) => void;
  /** As linhas de cada produto, para alterar preço e foto. */
  children: ReactNode;
}

/** Sabores de todos os sucos da linha juntos, como o cliente vê no cardápio (Sanduba, 01/01). Cada sabor mexe só no produto dele. */
export function JuiceBlock({ line, members, onActivate, children }: JuiceBlockProps) {
  const save = useSaveFlavors();
  const { notify } = useFeedback();
  const boxes = members.flatMap((product) => allFlavors(product).map((flavor) => ({ flavor, product, on: product.active && isFlavorOn(product, flavor) })))
    .sort((a, b) => a.flavor.localeCompare(b.flavor, 'pt-BR'));
  const missing = boxes.filter((b) => !b.on).length;
  const base = members.find((p) => p.name.trim().toLowerCase() === line.toLowerCase());
  const prices = [...new Set(members.map((p) => p.price))].sort((a, b) => a - b);
  const toggle = ({ flavor, product, on }: (typeof boxes)[number]) => {
    if (!product.active) { onActivate(product); if (isFlavorOn(product, flavor)) return; }
    save(toggleFlavor(productsNow(), product.id, flavor, !on));
    const others = on ? stillSelling(productsNow(), product.id, flavor) : [];
    if (others.length) notify(`${flavor} em falta em ${line}. Continua à venda em: ${others.join(', ')}.`, 'info');
  };
  return (
    <li className="min-w-0 rounded-lg border border-line bg-surface xl:col-span-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 pt-2.5">
        <h3 className="text-[15px] font-semibold text-ink">{line}</h3>
        <p className={`text-[13px] ${missing ? 'font-semibold text-amber-800' : 'text-ink-muted'}`}>{missing ? `${missing} de ${boxes.length} em falta` : `Tem os ${boxes.length} sabores`}</p>
      </div>
      <div role="group" aria-label={`Sabores de ${line}`} className={`${FLAVOR_GRID} p-2`}>
        {boxes.map((b) => <FlavorBox key={`${b.product.id}:${b.flavor}`} label={b.flavor} detail={prices.length > 1 ? formatBRL(b.product.price) : undefined} on={b.on} onToggle={() => toggle(b)} />)}
        {base && <AddFlavor product={base} onAdd={(f) => save(addFlavor(productsNow(), base.id, f))} />}
      </div>
      <details className="group border-t border-line">
        <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 px-3 text-sm font-semibold text-ink-secondary hover:text-ink">
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />Alterar preço, foto ou pausar
        </summary>
        <ul className="grid items-start gap-1.5 p-2 pt-0 xl:grid-cols-2">{children}</ul>
      </details>
    </li>
  );
}
