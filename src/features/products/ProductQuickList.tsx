import { ImageOff, PackagePlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { EmptyState } from '../../components/ui/EmptyState';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { SearchField } from '../../components/ui/SearchField';
import { formatBRL } from '../../lib/formatters';
import type { Category, Product } from '../../types/domain';
import { matchesSearch, searchWords } from '../delivery/sanduba/search';
import { juiceLine, type JuiceLine } from '../../lib/juiceGroup';
import { FlavorPicker } from './FlavorPicker';
import { JuiceBlock } from './JuiceBlock';
import { allFlavors, isComboDrink, isFlavorOn } from './flavorStock';

/** Categoria guardada enquanto a aba do navegador estiver aberta: editou um produto ou trocou de tela, volta onde estava. */
const LAST = 'ponto_produtos_categoria';
export const ALL = 'ALL';
export const PAUSED = 'PAUSED';
const NO_CATEGORY = 'SEM';

type Group = { id: string; name: string; items: Product[] };
const byOrder = (a: Product, b: Product) => a.display_order - b.display_order || a.name.localeCompare(b.name, 'pt-BR');

/** Todos os produtos, por categoria, na ordem do cardápio. Produto de categoria apagada ou desligada não some: vai para o fim. */
export function productGroups(products: Product[], categories: Category[]): Group[] {
  const shown = categories.filter((c) => c.active !== false).sort((a, b) => a.display_order - b.display_order);
  const known = new Set(shown.map((c) => c.id));
  return [
    ...shown.map((c) => ({ id: c.id, name: c.name, items: products.filter((p) => p.category_id === c.id).sort(byOrder) })),
    { id: NO_CATEGORY, name: 'Sem categoria', items: products.filter((p) => !known.has(p.category_id)).sort(byOrder) },
  ].filter((g) => g.items.length > 0);
}

/** Produto com caixinhas de sabor na lista. Combo fica de fora: a bebida dele acompanha sozinha. */
export const hasFlavorBoxes = (p: Product) => !p.tracks_stock && !isComboDrink(p) && allFlavors(p).length > 0;
/** Sabor em falta sai da descrição, mas a busca ainda precisa achar. */
const searchText = (p: Product) => [p.description, ...(p.flavor_list ?? [])].filter(Boolean).join(' ');
function flavorSummary(p: Product): { text: string; short: boolean } {
  const all = allFlavors(p);
  const on = all.filter((f) => isFlavorOn(p, f)).length;
  return on === all.length ? { text: all.length === 1 ? 'Tem o sabor' : `Tem os ${all.length} sabores`, short: false } : { text: on === 0 ? 'Tudo em falta' : `${all.length - on} de ${all.length} em falta`, short: true };
}

/** O que aparece: a busca vale para o cardápio inteiro; sem busca, vale a categoria escolhida. */
export function visibleGroups(groups: Group[], chosen: string, query: string): Group[] {
  const words = searchWords(query);
  if (words.length) return groups.map((g) => ({ ...g, items: g.items.filter((p) => matchesSearch({ name: p.name, description: searchText(p), category: g.name }, words)) })).filter((g) => g.items.length > 0);
  if (chosen === PAUSED) return groups.map((g) => ({ ...g, items: g.items.filter((p) => !p.active) })).filter((g) => g.items.length > 0);
  return chosen === ALL ? groups : groups.filter((g) => g.id === chosen);
}

/** Sucos do copo e da jarra: um bloco por linha, na posição do primeiro. Linha com um produto só fica como está. */
export function withJuiceBlocks(items: Product[]): (Product | { line: JuiceLine; members: Product[] })[] {
  const members = (line: JuiceLine) => items.filter((p) => !p.tracks_stock && juiceLine(p.name) === line);
  return items.flatMap<Product | { line: JuiceLine; members: Product[] }>((p) => {
    const line = p.tracks_stock ? null : juiceLine(p.name);
    const list = line ? members(line) : [];
    if (!line || list.length < 2) return [p];
    return list[0]!.id === p.id ? [{ line, members: list }] : [];
  });
}

interface Props {
  products: Product[];
  categories: Category[];
  onEdit: (product: Product) => void;
  onToggle: (id: string) => void;
  onCreate: () => void;
  /** Menu "mais" (excluir fica longe dos botões do dia a dia). */
  menu: (product: Product, onFlavors?: () => void) => ReactNode;
}

/** Produtos do Sanduba (01/01, pedido do dono): categorias à vista e linhas baixas, para conferir e alterar sem ficar rolando. */
export function ProductQuickList({ products, categories, onEdit, onToggle, onCreate, menu }: Props) {
  const { notify } = useFeedback();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string>(() => { try { return sessionStorage.getItem(LAST) || ALL; } catch { return ALL; } });
  /** Produto sem sabor nenhum em que pediram para incluir o primeiro. */
  const [adding, setAdding] = useState<string | null>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => productGroups(products, categories), [products, categories]);
  const paused = products.filter((p) => !p.active).length;
  const valid = chosen === ALL || (chosen === PAUSED && paused > 0) || groups.some((g) => g.id === chosen) ? chosen : ALL;
  const searching = searchWords(query).length > 0;
  const shown = visibleGroups(groups, valid, query);
  const found = shown.flatMap((g) => g.items);
  /** Enter abre o único achado, ou o que tem exatamente o nome digitado ("lampiao" também acha a esfirra). */
  const same = found.filter((p) => searchWords(p.name).join(' ') === searchWords(query).join(' '));
  const target = !searching ? undefined : found.length === 1 ? found[0] : same.length === 1 ? same[0] : undefined;

  // No computador a tela já abre pronta para digitar; no celular o teclado taparia a lista
  useEffect(() => { if (window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches) searchRef.current?.querySelector('input')?.focus({ preventScroll: true }); }, []);

  const choose = (id: string) => {
    setChosen(id); setQuery('');
    try { sessionStorage.setItem(LAST, id); } catch { /* só não lembra */ }
    searchRef.current?.scrollIntoView({ block: 'nearest' });
    window.scrollTo({ top: 0 });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && target) { e.preventDefault(); onEdit(target); }
    if (e.key === 'Escape') setQuery('');
  };
  const toggle = (p: Product) => { onToggle(p.id); notify(p.active ? `${p.name} saiu do cardápio.` : `${p.name} voltou ao cardápio.`, 'success'); };

  const options = [{ id: ALL, name: 'Todos', count: products.length }, ...groups.map((g) => ({ id: g.id, name: g.name, count: g.items.length })), ...(paused ? [{ id: PAUSED, name: 'Pausados', count: paused }] : [])];

  const row = (p: Product, flavors = true) => {
    const boxes = hasFlavorBoxes(p);
    const sum = boxes ? flavorSummary(p) : null;
    return (
      <li key={p.id} className={`min-w-0 rounded-lg border bg-surface ${p.active ? 'border-line' : 'border-dashed border-line-strong bg-surface-soft'}`}>
        <div className="flex min-w-0 items-center gap-1 pr-1.5">
          <button type="button" onClick={() => onEdit(p)} aria-label={`Alterar ${p.name}, ${formatBRL(p.price)}`} className="flex min-h-[52px] min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 pl-1.5 pr-1 text-left hover:bg-surface-muted">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-muted text-ink-muted">
              {p.image_url ? <img src={p.image_url} alt="" loading="lazy" className={`h-full w-full object-cover ${p.active ? '' : 'opacity-50 grayscale'}`} onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }} /> : <ImageOff className="h-4 w-4" aria-hidden="true" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`line-clamp-2 text-[15px] font-semibold leading-tight sm:line-clamp-1 ${p.active ? 'text-ink' : 'text-ink-muted'}`}>{p.name}</span>
              {sum ? <span className={`block text-[13px] leading-tight ${sum.short ? 'font-semibold text-amber-800' : 'text-ink-muted'}`}>{sum.text}</span>
                : <span className="hidden truncate text-[13px] leading-tight text-ink-muted sm:block">{p.description || 'Sem descrição'}</span>}
            </span>
            {p.active && !p.available && !boxes && <span className="shrink-0 rounded-sm bg-amber-100 px-1.5 text-xs font-bold text-amber-900">Em falta</span>}
            <span className="shrink-0 font-mono text-[15px] font-semibold tabular-nums text-ink">{formatBRL(p.price)}</span>
          </button>
          <button type="button" role="switch" aria-checked={p.active} aria-label={`${p.name} no cardápio`} title={p.active ? 'No cardápio. Toque para pausar.' : 'Pausado. Toque para voltar ao cardápio.'} onClick={() => toggle(p)} className="flex !min-w-[44px] items-center justify-center">
            <span aria-hidden="true" className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${p.active ? 'justify-end bg-emerald-700' : 'justify-start bg-stone-400'}`}><span className="h-4 w-4 rounded-full bg-white" /></span>
          </button>
          {menu(p, boxes || p.tracks_stock || isComboDrink(p) ? undefined : () => setAdding(p.id))}
        </div>
        {flavors && (boxes || adding === p.id) && <div className="border-t border-line p-2"><FlavorPicker product={p} adding={!boxes} onAdded={() => setAdding(null)} /></div>}
      </li>
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[232px_minmax(0,1fr)]">
      <nav aria-label="Categorias" className="hidden self-start lg:sticky lg:top-[calc(var(--app-header-height)+12px)] lg:block">
        <ul className="surface-card max-h-[calc(100vh-var(--app-header-height)-24px)] overflow-y-auto p-1">
          {options.map((o) => {
            const on = !searching && valid === o.id;
            return (
              <li key={o.id}>
                <button type="button" aria-pressed={on} onClick={() => choose(o.id)} className={`flex !min-h-[27px] w-full items-center justify-between gap-2 rounded-md px-2.5 py-0.5 text-left text-sm leading-tight ${on ? 'bg-stone-900 font-semibold text-white' : 'text-ink-secondary hover:bg-surface-muted hover:text-ink'}`}>
                  <span>{o.name}</span><span className={`font-mono text-xs ${on ? 'text-white' : 'text-ink-muted'}`}>{o.count}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="min-w-0 space-y-3">
        <div ref={searchRef} onKeyDown={onKey} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchField value={query} onChange={setQuery} label="Buscar produto" placeholder="Buscar em todos os produtos" className="w-full sm:max-w-md sm:flex-1" />
          <select aria-label="Categoria" value={valid} onChange={(e) => choose(e.target.value)} className="h-11 rounded-xl border border-line-strong bg-surface px-3.5 text-sm font-medium lg:hidden">
            {options.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.count})</option>)}
          </select>
          <p className={`text-sm text-ink-muted ${searching ? '' : 'hidden sm:block'}`} role="status">{searching ? `${found.length} ${found.length === 1 ? 'encontrado' : 'encontrados'}${target ? `. Enter abre ${target.name}.` : ''}` : 'Toque no produto para alterar.'}</p>
        </div>

        {shown.length === 0 && <EmptyState title="Nenhum produto encontrado" description="Nada corresponde à busca." icon={PackagePlus} action={<button type="button" onClick={onCreate} className="btn-primary"><PackagePlus className="h-4 w-4" />Cadastrar produto</button>} />}

        {shown.map((g) => (
          <section key={g.id} aria-label={g.name}>
            <h2 className="mb-1.5 flex items-baseline gap-2 text-base font-semibold text-ink">{g.name}<span className="font-mono text-sm font-medium text-ink-muted">{g.items.length}</span></h2>
            <ul className="grid items-start gap-1.5 xl:grid-cols-2">
              {/* Pausados: cada produto na sua linha, para religar sem confundir */}
              {(valid === PAUSED && !searching ? g.items : withJuiceBlocks(g.items)).map((item) => ('line' in item
                ? <JuiceBlock key={item.line} line={item.line} members={item.members} onActivate={toggle}>{item.members.map((p) => row(p, false))}</JuiceBlock>
                : row(item)))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
