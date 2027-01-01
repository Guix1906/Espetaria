import { EmptyState } from '../../components/ui/EmptyState';
import { useStockStore } from '../../stores/useStockStore';
import type { Product } from '../../types/domain';
import { FLAVOR_GRID, FlavorBox as Box, FlavorPicker, productsNow as now, useSaveFlavors } from './FlavorPicker';
import { allFlavors, flavorGroups, isFlavorOn, isJuiceOn, toggleJuice, toggleProduct } from './flavorStock';

/** Produtos → Sabores (Sanduba, 01/01, pedido do dono): o que tem e o que está em falta, salvo na hora do toque. */
export function FlavorStockPanel({ search }: { search: string }) {
  const { products, categories } = useStockStore();
  const save = useSaveFlavors();
  const drinkIds = new Set(categories.filter((c) => /bebida/i.test(c.name)).map((c) => c.id));
  const query = search.trim().toLowerCase();
  const groups = flavorGroups(products, (p) => drinkIds.has((p as Product).category_id));
  const find = (...texts: string[]) => !query || texts.join(' ').toLowerCase().includes(query);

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
            <div className={FLAVOR_GRID}>{juices.map((f) => { const on = isJuiceOn(products, f); return <Box key={f} label={f} on={on} onToggle={() => save(toggleJuice(now(), f, !on))} />; })}</div>
          </section>
        )}
        {plain.length > 0 && (
          <section className={card} aria-label="Outras bebidas">
            <header className="flex items-baseline justify-between gap-3"><h2 className="text-base font-semibold text-ink">Outras bebidas</h2>{count(groups.plain.filter((p) => p.available).length, groups.plain.length)}</header>
            <div className={FLAVOR_GRID}>{plain.map((p) => <Box key={p.id} label={p.name} on={p.available} onToggle={() => save(toggleProduct(now(), p.id, !p.available))} />)}</div>
          </section>
        )}
        {flavored.map((p) => {
          const list = allFlavors(p);
          return (
            <section key={p.id} className={card} aria-label={p.name}>
              <header className="flex items-baseline justify-between gap-3"><h2 className="text-base font-semibold text-ink">{p.name}</h2>{count(list.filter((f) => isFlavorOn(p, f)).length, list.length)}</header>
              <FlavorPicker product={p} />
            </section>
          );
        })}
      </div>
    </div>
  );
}
