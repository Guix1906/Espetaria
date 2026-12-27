import { Ban, Clock, Flame, RotateCcw, SlidersHorizontal } from 'lucide-react';
import React, { useState } from 'react';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { FilterChip } from '../../components/ui/FilterChip';
import { PageHeader } from '../../components/ui/PageHeader';
import { SearchField } from '../../components/ui/SearchField';
import { StatusTag } from '../../components/ui/StatusTag';
import { isComboProduct } from '../../lib/comboStock';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { generateId } from '../../lib/utils';
import { useAuthStore } from '../../stores/useAuthStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useStockStore } from '../../stores/useStockStore';
import { BRAND } from '../../lib/brand';
import { DailyPrepStock, Product } from '../../types/domain';
import { StockSnapshot } from '../admin/StockSnapshot';
import { DailyFlavorsManager } from './DailyFlavorsManager';

interface DailyStockViewProps {
  onOpenShiftClick: () => void;
}

const DEFAULT_LOW_STOCK = 3;
/** Limite de estoque baixo do produto (cadastro) ou o padrão de 5. */
export const lowStockLimit = (product?: Pick<Product, 'low_stock_threshold'> | null) => product?.low_stock_threshold ?? DEFAULT_LOW_STOCK;
const SECTOR_LABEL: Record<string, string> = BRAND.id === 'pontox' ? { GRILL: 'Chapa / Forno', KITCHEN: 'Cozinha / Porções', BAR: 'Bar' } : { GRILL: 'Churrasqueira', KITCHEN: 'Cozinha', BAR: 'Bar' };
const COMBO_SUFFIX = /\s+com acompanhamento\s*$/i;
const norm = (name: string) => name.trim().toLocaleLowerCase('pt-BR');

export const DailyStockView: React.FC<DailyStockViewProps> = ({ onOpenShiftClick }) => {
  const { requestText, notify } = useFeedback();
  const { dailyPrepStock: rawStock, products, toggleExhaustProduct, adjustStockPhysicalCount, applyRemoteStockChange } = useStockStore();
  // As linhas vindas do banco não trazem o produto junto: sem isto a lista fica vazia
  const dailyPrepStock = rawStock.map((stock) => (stock.product ? stock : { ...stock, product: products.find((p) => p.id === stock.product_id) }));
  const [launchQty, setLaunchQty] = useState<Record<string, string>>({});
  const { currentShift } = useShiftStore();
  const { currentProfile } = useAuthStore();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSector, setSelectedSector] = useState<'ALL' | 'GRILL' | 'KITCHEN' | 'BAR'>('ALL');
  const [adjustModalItem, setAdjustModalItem] = useState<DailyPrepStock | null>(null);
  const [newCount, setNewCount] = useState<number>(0);

  if (!currentShift || currentShift.status !== 'ABERTO') {
    return <div className="page-layout"><PageHeader eyebrow="Controle de produção" title="Estoque diário" description="Acompanhe a disponibilidade dos produtos e a preparação do turno." icon={Flame} /><EmptyState title="Turno fechado" description={BRAND.id === 'pontox' ? 'Abra o turno e informe as quantidades disponíveis para acompanhar o estoque.' : 'Informe os espetos, as bebidas e as cubas preparados para começar a acompanhar o estoque.'} icon={Clock} action={<button type="button" onClick={onOpenShiftClick} className="btn-primary">Abrir turno</button>} /></div>;
  }

  const hasBalance = (product?: Product) => rawStock.some((s) => s.product_id === product?.id && !s.is_exhausted && s.current_quantity > 0);

  /** Reativar item zerado não libera nada: falta a quantidade. No combo, quem precisa dela é o espeto (ou o arroz). */
  const missingQuantity = (stock: DailyPrepStock): Product | undefined => {
    if (!stock.product) return undefined;
    if (!isComboProduct(stock.product)) return stock.current_quantity <= 0 ? stock.product : undefined;
    const baseName = norm(stock.product.name.replace(COMBO_SUFFIX, ''));
    const parts = [products.find((p) => p.active && norm(p.name) === baseName), products.find((p) => p.active && /^arroz(\b|$)/i.test(p.name.trim()))];
    return parts.find((part) => part && !hasBalance(part));
  };

  const askQuantity = async (product: Product) => {
    const input = await requestText({ title: `Quantidade de ${product.name}`, label: 'Quantidade disponível agora', confirmText: 'Liberar', multiline: false, message: `${product.name} está sem quantidade neste turno. Informe quantos há para liberar a venda.` });
    if (input === null) return;
    const quantity = Math.floor(Number(input.replace(',', '.')));
    if (!quantity || quantity <= 0) { notify('Informe a quantidade em número.', 'error'); return; }
    if (rawStock.some((s) => s.product_id === product.id)) adjustStockPhysicalCount(currentShift.id, product.id, quantity, currentProfile.id, 'Quantidade informada ao reativar');
    else await launch(product, quantity);
  };

  const handleToggleExhaust = async (stock: DailyPrepStock) => {
    try {
      const isExhausting = !stock.is_exhausted && stock.current_quantity > 0;
      if (!isExhausting) {
        const missing = missingQuantity(stock);
        if (missing) { await askQuantity(missing); return; }
      }
      let reason: string | undefined;
      if (isExhausting) {
        const input = await requestText({ title: 'Esgotar produto', label: 'Motivo', confirmText: 'Esgotar produto', danger: true, required: false, message: `Esgotar "${stock.product?.name}"? Ele some na hora dos celulares dos garçons e do delivery.`, initialValue: 'Acabou a produção na grelha' });
        if (input === null) return;
        reason = input || 'Esgotado pelo operador';
      }
      toggleExhaustProduct(currentShift.id, stock.product_id, isExhausting, currentProfile.id, reason);
    } catch (error: unknown) {
      notify(error instanceof Error ? error.message : 'Não foi possível concluir a operação. Tente novamente.', 'error');
    }
  };

  const handleAdjustSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustModalItem) return;
    try {
      adjustStockPhysicalCount(currentShift.id, adjustModalItem.product_id, newCount, currentProfile.id, 'Diferença na contagem física');
      setAdjustModalItem(null);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Erro ao ajustar estoque.', 'error');
    }
  };

  // Produto com controle de estoque que não entrou na abertura do turno (combo segue o espeto e o arroz)
  const notLaunched = products.filter((p) => p.active && p.tracks_stock && !/\s+com acompanhamento\s*$/i.test(p.name) && !rawStock.some((stock) => stock.product_id === p.id));

  const stepLaunch = (id: string, delta: number) => setLaunchQty((current) => {
    const next = Math.max(0, Math.floor(Number(current[id]) || 0) + delta);
    return { ...current, [id]: next ? String(next) : '' };
  });

  const handleLaunch = async (product: Product) => {
    const quantity = Math.floor(Number(launchQty[product.id]));
    if (!quantity || quantity <= 0) { notify('Informe a quantidade.', 'error'); return; }
    await launch(product, quantity);
  };

  const launch = async (product: Product, quantity: number) => {
    try {
      if (isSupabaseConfigured) {
        const { data, error } = await supabase.from('daily_prep_stock').insert({ shift_id: currentShift.id, product_id: product.id, initial_quantity: quantity, current_quantity: quantity, is_exhausted: false, updated_by: currentProfile.id }).select().single();
        if (error) throw new Error(error.message);
        applyRemoteStockChange(data as DailyPrepStock);
        // Libera o espeto e o combo dele para os garçons
        const names = [product.name, `${product.name} com acompanhamento`.toLocaleLowerCase('pt-BR')];
        const ids = products.filter((p) => p.id === product.id || p.name.toLocaleLowerCase('pt-BR') === names[1]).map((p) => p.id);
        await supabase.from('products').update({ available: true }).in('id', ids);
        await supabase.from('stock_movements').insert({ shift_id: currentShift.id, product_id: product.id, quantity, movement_type: 'AJUSTE', previous_balance: 0, new_balance: quantity, reason: 'Lançado depois da abertura do turno', user_id: currentProfile.id });
      } else {
        applyRemoteStockChange({ id: generateId(), shift_id: currentShift.id, product_id: product.id, initial_quantity: quantity, current_quantity: quantity, consumed_quantity: 0, discarded_quantity: 0, adjusted_quantity: 0, is_exhausted: false } as DailyPrepStock);
      }
      setLaunchQty((current) => ({ ...current, [product.id]: '' }));
      notify(`${product.name}: ${quantity} lançados no turno.`, 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Não foi possível lançar a quantidade.', 'error');
    }
  };

  const isOut = (s: DailyPrepStock) => s.is_exhausted || s.current_quantity <= 0;
  const isLow = (s: DailyPrepStock) => !isOut(s) && s.current_quantity <= lowStockLimit(s.product);

  const findBaseStock = (comboStock: DailyPrepStock) => {
    if (!comboStock.product) return undefined;
    const baseName = norm(comboStock.product.name.replace(COMBO_SUFFIX, ''));
    return dailyPrepStock.find((s) => s.product && !isComboProduct(s.product) && norm(s.product.name) === baseName);
  };

  const findCompanionCombo = (baseStock: DailyPrepStock) => {
    if (!baseStock.product || isComboProduct(baseStock.product)) return undefined;
    const baseName = norm(baseStock.product.name);
    return dailyPrepStock.find((s) => s.product && isComboProduct(s.product) && norm(s.product.name.replace(COMBO_SUFFIX, '')) === baseName);
  };

  const handleComboAdjustClick = (stock: DailyPrepStock) => {
    const base = findBaseStock(stock);
    if (base) {
      notify(`O estoque do combo segue o espeto base (${base.product?.name}). Ajuste a contagem física do espeto base.`, 'info');
      setAdjustModalItem(base);
      setNewCount(base.current_quantity);
    } else {
      notify('O espeto base ainda não foi lançado no turno. Lance a quantidade do espeto simples na seção acima para liberar o combo.', 'error');
    }
  };
  const query = searchTerm.trim().toLocaleLowerCase('pt-BR');
  const filteredStock = dailyPrepStock.filter((s) => {
    const prod = s.product;
    if (!prod) return false;
    return prod.name.toLocaleLowerCase('pt-BR').includes(query) && (selectedSector === 'ALL' || prod.sector === selectedSector);
  });

  return (
    <div className="page-layout">
      <PageHeader eyebrow="Controle de produção" title="Estoque diário" description={<>Disponibilidade, reposição e contagem física dos produtos.<span className="mt-1 block font-medium text-ink-secondary">{currentShift.name}</span></>} icon={Flame} />
      {notLaunched.length > 0 && (
        <section className="surface-card border-amber-300 p-4" aria-labelledby="not-launched-title">
          <h2 id="not-launched-title" className="text-base font-semibold text-ink">Não entraram no turno de hoje ({notLaunched.length})</h2>
          <p className="mt-0.5 text-sm text-ink-muted">Os garçons não conseguem vender estes itens. Informe a quantidade para liberar.</p>
          <ul className="mt-2 divide-y divide-line">
            {notLaunched.map((product) => (
              <li key={product.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{product.name}</span>
                <button type="button" onClick={() => stepLaunch(product.id, -5)} aria-label={`Menos 5 de ${product.name}`} className="btn-secondary min-h-[44px] px-3">−5</button>
                <button type="button" onClick={() => stepLaunch(product.id, 5)} aria-label={`Mais 5 de ${product.name}`} className="btn-secondary min-h-[44px] px-3">+5</button>
                <input type="number" min="1" inputMode="numeric" placeholder="Qtd." aria-label={`Quantidade de ${product.name}`} value={launchQty[product.id] ?? ''} onChange={(e) => setLaunchQty((current) => ({ ...current, [product.id]: e.target.value }))} className="h-11 w-24 rounded-md border border-line-strong bg-surface px-3 font-mono text-base font-bold" />
                <button type="button" onClick={() => void handleLaunch(product)} className="btn-primary min-h-[44px]">Lançar</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Bloquear e liberar rápido: veio da Visão geral da Sabor da Carne (27/12) */}
      {BRAND.id !== 'pontox' && <StockSnapshot />}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="filter-bar" aria-label="Setor do estoque">{(['ALL', 'GRILL', 'KITCHEN', 'BAR'] as const).map((sector) => <FilterChip key={sector} active={selectedSector === sector} onClick={() => setSelectedSector(sector)}>{sector === 'ALL' ? 'Todos os setores' : (sector === 'KITCHEN' && BRAND.id !== 'pontox') ? 'Cozinha e cubas' : SECTOR_LABEL[sector]}</FilterChip>)}</div>
        <SearchField value={searchTerm} onChange={setSearchTerm} label="Buscar produto no estoque" placeholder={BRAND.id === 'pontox' ? 'Buscar produto por nome' : 'Buscar espeto, porção ou bebida'} className="w-full lg:w-72" />
      </div>

      {filteredStock.length === 0 ? <EmptyState title="Nenhum produto encontrado" description="Tente outro nome ou selecione todos os setores." action={<button type="button" className="btn-secondary" onClick={() => { setSearchTerm(''); setSelectedSector('ALL'); }}>Limpar filtros</button>} /> : (
        <div className="surface-card overflow-hidden">
          <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_70px_70px_70px_auto] items-center gap-4 border-b border-line bg-surface-soft px-4 py-3 text-sm font-semibold text-ink-muted lg:grid">
            <span>Produto</span><span>Restante</span><span className="text-right">Vendido</span><span className="text-right">Perda</span><span className="text-right">Ajuste</span><span className="text-right">Ações</span>
          </div>
          <ul className="divide-y divide-line">
            {filteredStock.map((stock) => {
              const prod = stock.product!;
              const isCombo = isComboProduct(prod);
              const companionCombo = !isCombo ? findCompanionCombo(stock) : null;
              const hasBaseInFiltered = isCombo && filteredStock.some((s) => s.product && !isComboProduct(s.product) && norm(s.product.name) === norm(prod.name.replace(COMBO_SUFFIX, '')));

              // Se o combo já é exibido agrupado dentro do cartão do espeto base, não duplica como cartão principal
              if (hasBaseInFiltered) return null;

              const out = isOut(stock);
              const low = isLow(stock);
              const pct = stock.initial_quantity > 0 ? Math.min(100, Math.max(0, Math.round((stock.current_quantity / stock.initial_quantity) * 100))) : 0;
              return (
                <li key={stock.id} className="p-4 space-y-3">
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_70px_70px_70px_auto] lg:items-center lg:gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-ink">{prod.name}</h3>
                        {isCombo && (
                          <span className="status-badge bg-surface-muted text-ink-secondary">
                            Combo automático
                          </span>
                        )}
                        {/* Etiqueta só quando pede atenção; "disponível" é o normal e não precisa aparecer */}
                        {out ? <StatusTag kind="alert">Esgotado</StatusTag> : low ? <StatusTag kind="preparing">Estoque baixo</StatusTag> : null}
                      </div>
                      <p className="mt-0.5 text-[13px] text-ink-muted">
                        {SECTOR_LABEL[prod.sector] ?? 'Outros'}{prod.is_cubas && ` · ${stock.cubas_count} ${stock.cubas_count === 1 ? 'cuba' : 'cubas'} (${stock.portions_per_cuba} porções cada)`}
                        {isCombo && ' · Saldo vinculado ao espeto base + arroz'}
                      </p>
                      {stock.is_exhausted && stock.exhaust_reason && <p className="mt-1 text-[13px] text-rose-800">Motivo: {stock.exhaust_reason}</p>}
                    </div>
                    <div>
                      <div className="mb-1 flex items-baseline justify-between gap-2">
                        <span className={`font-mono text-[15px] font-bold ${out ? 'text-rose-700' : low ? 'text-amber-800' : 'text-ink'}`}>{stock.current_quantity}</span>
                        <span className="font-mono text-[13px] text-ink-muted">de {stock.initial_quantity}</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-sm bg-surface-muted">
                        <div className={`h-full rounded-sm ${out ? 'bg-rose-600' : low ? 'bg-amber-500' : 'bg-emerald-600'}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-sm lg:contents">
                      <p className="rounded-md bg-surface-soft p-2 text-center lg:bg-transparent lg:p-0 lg:text-right"><span className="block text-[13px] text-ink-muted lg:hidden">Vendido</span><span className="font-mono font-semibold text-ink">{stock.consumed_quantity}</span></p>
                      <p className="rounded-md bg-surface-soft p-2 text-center lg:bg-transparent lg:p-0 lg:text-right"><span className="block text-[13px] text-ink-muted lg:hidden">Perda</span><span className={`font-mono font-semibold ${stock.discarded_quantity ? 'text-rose-700' : 'text-ink'}`}>{stock.discarded_quantity}</span></p>
                      <p className="rounded-md bg-surface-soft p-2 text-center lg:bg-transparent lg:p-0 lg:text-right"><span className="block text-[13px] text-ink-muted lg:hidden">Ajuste</span><span className="font-mono font-semibold text-ink">{stock.adjusted_quantity}</span></p>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button type="button" onClick={() => void handleToggleExhaust(stock)} className={`min-h-[44px] flex-1 lg:flex-none ${out ? 'btn-secondary' : 'btn-danger-soft'}`}>
                        {out ? <><RotateCcw className="h-4 w-4" />Reativar</> : <><Ban className="h-4 w-4" />Esgotar</>}
                      </button>
                      {isCombo ? (
                        <button type="button" onClick={() => handleComboAdjustClick(stock)} className="btn-secondary min-h-[44px] flex-1 lg:flex-none">
                          <SlidersHorizontal className="h-4 w-4" />Ajustar no espeto
                        </button>
                      ) : (
                        <button type="button" onClick={() => { setAdjustModalItem(stock); setNewCount(stock.current_quantity); }} className="btn-secondary min-h-[44px] flex-1 lg:flex-none">
                          <SlidersHorizontal className="h-4 w-4" />Contagem
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Agrupamento em cartão único: Versão com Acompanhamento */}
                  {companionCombo && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs sm:text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-ink flex items-center gap-1.5">
                            <span className="text-amber-700 font-mono">↳</span> {companionCombo.product?.name}
                          </span>
                          <span className="status-badge bg-amber-50 text-amber-900 font-semibold">
                            Combo automático
                          </span>
                          {isOut(companionCombo) ? (
                            <StatusTag kind="alert">Esgotado</StatusTag>
                          ) : (
                            <span className="text-xs text-ink-muted font-medium">
                              Disponível: <strong className="font-mono text-ink font-bold">{companionCombo.current_quantity}</strong>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-ink-muted">
                          <span>Vendido: <strong className="font-mono font-bold text-ink">{companionCombo.consumed_quantity}</strong></span>
                          <span className="hidden md:inline italic text-ink-muted">Saldo segue este espeto e o arroz</span>
                          {companionCombo.is_exhausted && (
                            <button
                              type="button"
                              onClick={() => void handleToggleExhaust(companionCombo)}
                              className="text-xs font-bold text-rose-700 underline hover:text-rose-900"
                            >
                              Reativar combo
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Sabores do dia (arroz e sucos) ficam depois da contagem, que é o que mais se usa nesta tela */}
      {BRAND.id !== 'pontox' && <DailyFlavorsManager />}

      {adjustModalItem && (
        <Dialog label="Contagem física" onClose={() => setAdjustModalItem(null)}>
          <div className="dialog-panel w-full max-w-md space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
            <h3 className="flex items-center gap-2 border-b border-line pb-3 text-base font-bold text-ink">
              <SlidersHorizontal className="h-5 w-5 text-amber-700" />
              <span>Contagem física: {adjustModalItem.product?.name}</span>
            </h3>
            <form onSubmit={handleAdjustSubmit} className="space-y-3 text-sm">
              <p className="rounded-md bg-surface-soft p-3 text-ink">No sistema: <strong className="font-mono text-ink">{adjustModalItem.current_quantity}</strong></p>
              <div>
                <label className="mb-1 block font-semibold text-ink" htmlFor="stock-new-count">Nova quantidade contada</label>
                <input id="stock-new-count" type="number" min="0" inputMode="numeric" value={newCount} onChange={(e) => setNewCount(Math.max(0, Number(e.target.value)))} className="h-12 w-full rounded-md border border-line-strong bg-surface px-3.5 font-mono text-base font-bold text-ink focus:border-brand-600 focus:outline-none" />
              </div>
              <div className="grid grid-cols-2 gap-2.5 pt-2">
                <button type="button" onClick={() => setAdjustModalItem(null)} className="btn-secondary h-12 text-[15px]">Cancelar</button>
                <button type="submit" className="btn-primary h-12 text-[15px]">Confirmar ajuste</button>
              </div>
            </form>
          </div>
        </Dialog>
      )}
    </div>
  );
};
