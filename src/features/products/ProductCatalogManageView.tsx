import { isSupabaseConfigured } from '../../lib/supabase';
import React, { useEffect, useRef, useState } from 'react';
import { Beer, ChefHat, Flame, MoreHorizontal, PackagePlus, RotateCcw, Trash2, UtensilsCrossed } from 'lucide-react';
import { useStockStore } from '../../stores/useStockStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { formatBRL } from '../../lib/formatters';
import { Product } from '../../types/domain';
import { ProductionSector } from '../../types/enums';
import { ProductFormModal } from './ProductFormModal';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { PageHeader } from '../../components/ui/PageHeader';
import { FilterChip } from '../../components/ui/FilterChip';
import { SearchField } from '../../components/ui/SearchField';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusTag } from '../../components/ui/StatusTag';
import { SectionTabs } from '../../components/ui/SectionTabs';
import { BRAND } from '../../lib/brand';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { EXTRAS_FILTER, MenuPricesPanel } from './MenuPricesPanel';
import { productsNow, useSaveFlavors } from './FlavorPicker';
import { isComboDrink, syncCombos } from './flavorStock';
import { FlavorStockPanel } from './FlavorStockPanel';
import { ProductQuickList } from './ProductQuickList';

const SECTOR_LABEL: Record<ProductionSector, string> = { GRILL: 'Churrasqueira', KITCHEN: 'Cozinha', BAR: 'Bar' } as Record<ProductionSector, string>;
const SECTOR_ICON = { GRILL: Flame, KITCHEN: UtensilsCrossed, BAR: Beer } as Record<string, typeof Flame>;

/** Menu "mais" da linha: guarda a ação de excluir longe dos botões do dia a dia. */
function MoreMenu({ product, onDelete, onEdit, onToggle, onFlavors }: { product: Product; onDelete: () => void; onEdit: () => void; onToggle: () => void; onFlavors?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label={`Mais ações para ${product.name}`} className="btn-secondary h-11 w-11 px-0">
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-12 z-20 w-40 rounded-2xl border border-line bg-surface p-1 shadow-floating">
          {/* No celular, Editar e Pausar ficam aqui para a linha não dobrar de altura */}
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onEdit(); }} className="flex h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-semibold text-ink hover:bg-surface-muted md:hidden">Editar</button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onToggle(); }} className="flex h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-semibold text-ink hover:bg-surface-muted md:hidden">{product.active ? 'Pausar' : 'Reativar'}</button>
          {onFlavors && <button type="button" role="menuitem" onClick={() => { setOpen(false); onFlavors(); }} className="flex h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-semibold text-ink hover:bg-surface-muted">Pôr sabores</button>}
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onDelete(); }} className="flex h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-semibold text-rose-700 hover:bg-rose-50">
            <Trash2 className="h-4 w-4" />Excluir
          </button>
        </div>
      )}
    </div>
  );
}

export const ProductCatalogManageView: React.FC = () => {
  const { products, categories, dailyPrepStock, toggleProductActive, deleteProduct, resetProductsToDefault } = useStockStore();
  const { currentShift } = useShiftStore();
  const isShiftOpen = currentShift?.status === 'ABERTO';
  const confirm = useConfirm();
  const saveFlavors = useSaveFlavors();
  /** Sanduba: o combo só oferece a bebida que está ativa em Produtos (suco pausado saía da lista, mas ficava no combo). */
  const followDrinks = () => { if (BRAND.id === 'pontox') saveFlavors(syncCombos(productsNow())); };
  const toggleActive = (id: string) => { toggleProductActive(id); followDrinks(); };

  const [searchTerm, setSearchTerm] = useState('');
  const [visible, setVisible] = useState(30);
  const [selectedSector, setSelectedSector] = useState<'ALL' | ProductionSector | 'PAUSED'>('ALL');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  /** Só no Sanduba: a aba Preços edita todos os valores do cardápio de uma vez. */
  const [section, setSection] = useState<'products' | 'prices' | 'flavors'>('products');
  const showFlavors = BRAND.id === 'pontox' && section === 'flavors';
  const showPrices = BRAND.id === 'pontox' && section === 'prices';
  /** Sanduba (01/01): categorias ao lado e linhas baixas; a busca é a da própria lista. */
  const showQuick = BRAND.id === 'pontox' && section === 'products';
  const extrasCount = useSettingsStore((s) => s.settings.menu_extras?.items.length ?? 0);
  const changeSection = (next: typeof section) => { setSection(next); if (selectedCategoryId === EXTRAS_FILTER) setSelectedCategoryId('ALL'); };

  const activeCategories = categories
    .filter((c) => c.active !== false && products.some((p) => p.category_id === c.id))
    .sort((a, b) => a.display_order - b.display_order);

  const counts = {
    ALL: products.length,
    GRILL: products.filter((p) => p.sector === 'GRILL').length,
    KITCHEN: products.filter((p) => p.sector === 'KITCHEN').length,
    BAR: products.filter((p) => p.sector === 'BAR').length,
    PAUSED: products.filter((p) => !p.active).length,
  };

  const handleEdit = (product: Product) => { setProductToEdit(product); setIsModalOpen(true); };
  const handleCreateNew = () => { setProductToEdit(null); setIsModalOpen(true); };

  const handleDelete = async (product: Product) => {
    const confirmed = await confirm({ title: 'Excluir produto', message: `Excluir "${product.name}" do cardápio? Para tirar só por hoje, use "Pausar".`, confirmText: 'Excluir', variant: 'danger' });
    if (confirmed) { deleteProduct(product.id); followDrinks(); }
  };

  const handleReset = async () => {
    const confirmed = await confirm({ title: 'Restaurar catálogo', message: 'Restaurar os produtos padrão da demonstração? Itens criados à mão serão redefinidos.', confirmText: 'Restaurar', variant: 'warning' });
    if (confirmed) resetProductsToDefault();
  };

  const query = searchTerm.trim().toLocaleLowerCase('pt-BR');
  const filteredProducts = products.filter((p) => {
    const matchesSearch = p.name.toLocaleLowerCase('pt-BR').includes(query) || (p.description?.toLocaleLowerCase('pt-BR').includes(query) ?? false);
    const matchesCategory = selectedCategoryId === 'ALL' || p.category_id === selectedCategoryId;
    if (!matchesSearch || !matchesCategory) return false;
    if (selectedSector === 'ALL') return true;
    if (selectedSector === 'PAUSED') return !p.active;
    return p.sector === selectedSector;
  });

  const filters: { id: typeof selectedSector; label: string }[] = [
    { id: 'ALL', label: 'Todos' }, { id: 'GRILL', label: 'Churrasqueira' }, { id: 'KITCHEN', label: 'Cozinha' }, { id: 'BAR', label: 'Bar' }, { id: 'PAUSED', label: 'Pausados' },
  ];

  const actions = (
    <>
      {!isSupabaseConfigured && <button type="button" onClick={handleReset} className="btn-secondary min-h-[44px]" title="Restaura os produtos padrão de demonstração"><RotateCcw className="h-4 w-4" />Restaurar padrões</button>}
      <button type="button" onClick={handleCreateNew} className="btn-primary min-h-[44px]"><PackagePlus className="h-4 w-4" />Novo produto</button>
    </>
  );

  return (
    <div className={`page-layout ${BRAND.id === 'pontox' ? '!space-y-3 lg:!pt-3' : ''}`}>
      {/* Sanduba: abas e "Novo produto" na mesma linha, sem título grande (o topo já diz Produtos), para caber mais produto */}
      {BRAND.id !== 'pontox' ? (
        <PageHeader
          eyebrow="Cardápio"
          title="Cadastro de produtos"
          description="O que é cadastrado aqui aparece na hora no cardápio do garçom e no delivery."
          icon={ChefHat}
          actions={actions}
        />
      ) : <h1 className="sr-only">Produtos</h1>}

      {BRAND.id === 'pontox' && <div className="flex flex-wrap-reverse items-end justify-between gap-2"><div className="w-full min-w-0 sm:w-auto sm:flex-1"><SectionTabs label="Seções de produtos" items={[{ id: 'products', label: 'Produtos' }, { id: 'prices', label: 'Preços' }, { id: 'flavors', label: 'Sabores em falta' }]} value={section} onChange={changeSection} /></div><div className="flex flex-wrap items-center gap-2">{actions}</div></div>}

      {activeCategories.length > 1 && BRAND.id !== 'pontox' && (
        <div className="filter-bar" aria-label="Filtrar por aba do cardápio">
          <FilterChip active={selectedCategoryId === 'ALL'} onClick={() => setSelectedCategoryId('ALL')} count={products.length}>
            Todas as abas
          </FilterChip>
          {activeCategories.map((cat) => (
            <FilterChip
              key={cat.id}
              active={selectedCategoryId === cat.id}
              onClick={() => setSelectedCategoryId(cat.id)}
              count={products.filter((p) => p.category_id === cat.id).length}
            >
              {cat.name}
            </FilterChip>
          ))}
        </div>
      )}

      {!showQuick && <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {BRAND.id !== 'pontox' ? (
          <div className="filter-bar" aria-label="Filtrar por setor">
            {filters.map((f) => <FilterChip key={f.id} active={selectedSector === f.id} onClick={() => setSelectedSector(f.id)} count={counts[f.id as keyof typeof counts]}>{f.label}</FilterChip>)}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {!showFlavors && <select
              aria-label="Filtrar por categoria do cardápio"
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="h-11 min-w-[220px] rounded-xl border border-line-strong bg-surface px-3.5 text-sm font-medium text-ink focus:border-ink focus:outline-none"
            >
              <option value="ALL">Todas as categorias ({products.length})</option>
              {activeCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name} ({products.filter((p) => p.category_id === cat.id).length})
                </option>
              ))}
              {showPrices && extrasCount > 0 && <option value={EXTRAS_FILTER}>Adicionais ({extrasCount})</option>}
            </select>}
            <SearchField value={searchTerm} onChange={setSearchTerm} label="Buscar produto" placeholder={showFlavors ? 'Buscar bebida ou sabor' : 'Buscar por nome ou ingrediente'} className="w-full sm:w-80" />
          </div>
        )}
        {BRAND.id !== 'pontox' && <SearchField value={searchTerm} onChange={setSearchTerm} label="Buscar produto" placeholder="Buscar por nome ou ingrediente" className="w-full lg:w-72" />}
      </div>}

      {showQuick ? (
        <ProductQuickList products={products} categories={categories} onEdit={handleEdit} onToggle={toggleActive} onCreate={handleCreateNew}
          menu={(product, onFlavors) => <MoreMenu product={product} onFlavors={onFlavors} onEdit={() => handleEdit(product)} onToggle={() => toggleActive(product.id)} onDelete={() => void handleDelete(product)} />} />
      ) : showFlavors ? (
        <FlavorStockPanel search={searchTerm} />
      ) : showPrices ? (
        <MenuPricesPanel search={searchTerm} categoryId={selectedCategoryId} categories={activeCategories} />
      ) : filteredProducts.length === 0 ? (
        <EmptyState title="Nenhum produto encontrado" description="Nada corresponde à busca ou ao filtro." icon={PackagePlus} action={<button type="button" onClick={handleCreateNew} className="btn-primary"><PackagePlus className="h-4 w-4" />Cadastrar produto</button>} />
      ) : (
        <div className="surface-card">
          <div className={`hidden items-center gap-4 border-b border-line bg-surface-soft px-4 py-3 text-sm font-semibold text-ink-muted md:grid ${BRAND.id === 'pontox' ? 'grid-cols-[56px_minmax(0,1fr)_110px_90px_auto]' : 'grid-cols-[56px_minmax(0,1fr)_130px_110px_90px_auto]'}`}>
            <span aria-hidden="true" /><span>Produto</span>{BRAND.id !== 'pontox' && <span>Setor</span>}<span className="text-right">Preço</span><span>Status</span><span className="text-right">Ações</span>
          </div>
          <ul className="divide-y divide-line">
            {filteredProducts.slice(0, visible).map((product) => {
              const Icon = SECTOR_ICON[product.sector] ?? Flame;
              const shiftStock = isShiftOpen && product.tracks_stock
                ? dailyPrepStock.find((s) => s.shift_id === currentShift.id && s.product_id === product.id)
                : undefined;
              const stockLabel = !product.tracks_stock
                ? 'Sem controle de qtd.'
                : !isShiftOpen
                ? 'Controla estoque'
                : shiftStock
                ? shiftStock.is_exhausted || shiftStock.current_quantity <= 0
                  ? 'Esgotado (0 un.)'
                  : `Qtd. no turno: ${shiftStock.current_quantity} un.`
                : 'Qtd. não lançada no turno';
              return (
                <li key={product.id} className={`grid grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-x-3 p-3 md:gap-x-4 md:p-4 ${BRAND.id === 'pontox' ? 'md:grid-cols-[56px_minmax(0,1fr)_110px_90px_auto]' : 'md:grid-cols-[56px_minmax(0,1fr)_130px_110px_90px_auto]'}`}>
                  <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-md border border-line bg-surface-muted text-ink-muted">
                    {product.image_url
                      ? <img src={product.image_url} alt="" className="h-full w-full object-cover" onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }} />
                      : <Icon className="h-6 w-6" aria-hidden="true" />}
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-[15px] font-semibold text-ink">{product.name}</h3>
                    {product.description && <p className="truncate text-sm text-ink-muted">{product.description}</p>}
                    <p className="mt-0.5 text-[13px] text-ink-secondary tabular-nums">
                      {[product.allows_doneness && 'Ponto da carne', product.is_cubas && `Cubas (${product.portions_per_cuba} por cuba)`, stockLabel].filter(Boolean).join(' · ')}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-sm md:hidden">
                      <span className="text-ink-secondary">{SECTOR_LABEL[product.sector] ?? product.sector}</span>
                      <span className="font-mono font-semibold text-ink">{formatBRL(product.price)}</span>
                      {!product.active && <StatusTag kind="reserved">Pausado</StatusTag>}
                    </p>
                  </div>
                  {BRAND.id !== 'pontox' && <span className="hidden text-sm text-ink-secondary md:block">{SECTOR_LABEL[product.sector] ?? product.sector}</span>}
                  <span className="hidden text-right font-mono text-[15px] font-semibold text-ink md:block">{formatBRL(product.price)}</span>
                  {/* Só marca o que foge do normal (pausado); "Ativo" em toda linha era ruído */}
                  <span className="hidden md:block">
                    {!product.active ? (
                      <StatusTag kind="reserved">Pausado</StatusTag>
                    ) : BRAND.id === 'pontox' ? (
                      <StatusTag kind="ready">Ativo</StatusTag>
                    ) : null}
                  </span>
                  <div className="flex items-center justify-end gap-1">
                    {/* Editar à vista; pausar, reativar e excluir ficam no menu "..." */}
                    <button type="button" onClick={() => handleEdit(product)} className="btn-secondary hidden min-h-[40px] md:inline-flex">Editar</button>
                    <MoreMenu product={product} onEdit={() => handleEdit(product)} onToggle={() => toggleActive(product.id)} onDelete={() => void handleDelete(product)} />
                  </div>
                </li>
              );
            })}
          </ul>
          {filteredProducts.length > visible && <button type="button" className="btn-secondary m-3 min-h-[44px]" onClick={() => setVisible((n) => n + 30)}>Ver mais ({filteredProducts.length - visible} restantes)</button>}
        </div>
      )}

      <ProductFormModal isOpen={isModalOpen} onClose={() => { setIsModalOpen(false); if (!productToEdit || !isComboDrink(productToEdit)) followDrinks(); }} productToEdit={productToEdit} />
    </div>
  );
};
