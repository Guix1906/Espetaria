import { BRAND } from '../../lib/brand';
import { StatusTag } from '../../components/ui/StatusTag';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { ArrowLeft, ArrowRight, Beer, CheckCircle2, Flame, Minus, Plus, Search, Star, UtensilsCrossed, X, ArrowLeftRight } from 'lucide-react';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazyNamed } from '../../lib/lazyWithReload';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatBRL, formatDoneness } from '../../lib/formatters';
import { getProductAvailability, getStockLevel, productFlavors, type StockLevel } from '../../lib/productAvailability';
import { pairCombos, remainingFor } from '../../lib/comboStock';
import { useAuthStore } from '../../stores/useAuthStore';
import { usePaymentLinks } from '../orders/paymentLinks';
import { useCartStore } from '../../stores/useCartStore';
import { useStockStore } from '../../stores/useStockStore';
import { useTableStore } from '../../stores/useTableStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { triggerHaptic } from '../../lib/haptics';
import type { Product, RestaurantTable } from '../../types/domain';
import type { MeatDoneness } from '../../types/enums';
import { ProductFormModal } from '../products/ProductFormModal';
import { WaiterCartDrawer } from './WaiterCartDrawer';
import { WaiterFooter } from './WaiterFooter';
import { CategoryRail, sectionDomId } from './CategoryRail';
import { WaiterDonenessModal } from './WaiterDonenessModal';
import { WaiterViewTab } from './WaiterViewTab';
import { TableSettlementModal } from '../cashier/TableSettlementModal';
import { TableTransferModal } from './TableTransferModal';
import { TabItemsPanel } from './TabItemsPanel';
import { PizzaSheet } from '../pizza/PizzaSheet';
import { extrasFor } from '../../lib/extras';
import { flavorPrice, pizzaSizesFor } from '../../lib/pizza';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { ProductThumb } from './ProductThumb';
import { orderConfirmed } from './orderConfirmed';
import { syncService } from '../../lib/syncService';
import { usePendingOrders } from '../../lib/orderOutbox';
import { isLocalTable, localTabPhone, tabCustomerName } from '../../lib/localTables';
import { canCloseTabs } from '../../lib/tabPermissions';
import { billRequestSummary, isTabInClosing, receiptSummary, useStaffNameMap } from '../../lib/staffNames';

const StaffOrderDialog = lazyNamed(() => import('../orders/StaffOrderDialog'), 'StaffOrderDialog');

const TOP = 'TOP';
/** Aba Espetos: só os de carne. Assados da categoria Entradas (queijo, pão de alho, cebola) ficam em Porções, como no cardápio digital. */
export function isEspetoProduct(p: Pick<Product, 'type'>, categoryName?: string) {
  return p.type === 'ESPETO' && !/^entradas?$/i.test(categoryName?.trim() ?? '');
}
function isBebidaProduct(p: Product) {
  return p.sector === 'BAR' || p.type === 'BEBIDA' || /bebida|cerveja|suco|refresco|jarra|refrigerante|água|drink|gin|dose|whisky|original|heineken|skol|long neck|red bull/i.test(p.name);
}
export function isPorcaoProduct(p: Product, categoryName?: string) {
  return !isEspetoProduct(p, categoryName) && !isBebidaProduct(p);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Nomes curtos para os chips de categoria (cabem sem rolagem lateral). */
export function shortCategoryName(name: string) {
  const n = name.trim();
  if (/^espetos?\s+com\s+acompanhamento/i.test(n)) return 'Espetos + acomp.';
  if (/^espetos?\s+sem\s+acompanhamento/i.test(n)) return 'Espetos';
  if (/^acompanhamentos?/i.test(n)) return 'Acompanh.';
  if (/^aperitivos?\s+e\s+tira[- ]gosto/i.test(n)) return 'Aperitivos';
  if (/^carta\s+de\s+vinhos/i.test(n)) return 'Vinhos';
  if (/^coquet[eé]is\s+com\s+[aá]lcool/i.test(n)) return 'Coquetéis';
  return n.length > 22 ? `${n.slice(0, 21).trimEnd()}.` : n;
}

type BeverageSubFilter = 'ALL' | 'BEER' | 'SOFT' | 'DRINKS';
function matchesBeverageSubFilter(product: Product, sub: BeverageSubFilter): boolean {
  if (sub === 'ALL') return true;
  const text = `${product.name} ${product.description ?? ''}`.toLocaleLowerCase('pt-BR');
  const isBeer = /cerveja|chopp|long neck|heineken|corona|stella|amstel|skol|original|estrella|praya|brahma/.test(text);
  const isDrinksOrWine = /vinho|espumante|frisante|chandon|clericot|dose|whisky|gin|gim|vodka|cacha[cç]a|licor|rum|negroni|coquetel|aperol|malbec|pinot|chardonnay/.test(text);
  if (sub === 'BEER') return isBeer;
  if (sub === 'DRINKS') return isDrinksOrWine;
  return !isBeer && !isDrinksOrWine;
}

interface WaiterOrderPadProps {
  table: RestaurantTable;
  onBackToTables: () => void;
  dedicated?: boolean;
  onTableTransferred?: (newTable: RestaurantTable) => void;
  /** Sanduba: tocou numa mesa aberta, a conta já aparece (sem pedido ou com rascunho, vai para o cardápio). */
  startOnBill?: boolean;
}

export function WaiterOrderPad({ table, onBackToTables, dedicated = false, onTableTransferred, startOnBill = false }: WaiterOrderPadProps) {
  const { currentProfile } = useAuthStore();
  const canManageProducts = !dedicated && ['MASTER', 'GERENTE'].includes(currentProfile.role);
  const canCloseTab = canCloseTabs(currentProfile.role);
  // Sanduba (23/12, pedido do dono): no celular o garçom só abre mesa, lança e pede a conta; o resto é no computador
  const locked = dedicated && BRAND.id === 'pontox';
  const { products, dailyPrepStock, categories: storeCategories } = useStockStore();
  const { addItem, updateQuantity, removeItem, getCart, getCartItemsCount, getCartTotal, clearCart } = useCartStore();
  const { tabs, orderItems, addOrderAtomic } = useTableStore();
  const { currentShift } = useShiftStore();
  const [selectedCategory, setSelectedCategory] = useState(TOP);
  const [beverageSubFilter, setBeverageSubFilter] = useState<BeverageSubFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [modalProduct, setModalProduct] = useState<Product | null>(null);
  // Pizza: tamanho e sabores numa folha própria
  const [pizzaProduct, setPizzaProduct] = useState<Product | null>(null);
  const pizzaSizes = useSettingsStore((s) => s.settings.pizza_sizes);
  const menuExtras = useSettingsStore((s) => s.settings.menu_extras);
  const sizesOf = (product: Product) => pizzaSizesFor(product, storeCategories, pizzaSizes);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [isCartDrawerOpen, setIsCartDrawerOpen] = useState(false);
  // Conta aberta direto ao tocar na mesa: o X volta às mesas e "Adicionar itens" mostra o cardápio
  const [directBill, setDirectBill] = useState(() => {
    if (!startOnBill || getCart(table.id).length) return false;
    const tab = tabs.find((t) => t.table_id === table.id && t.status === 'OPEN');
    return !!tab && useTableStore.getState().getTabOrderItems(tab.id).some((item) => item.status !== 'CANCELLED');
  });
  const [isViewTabOpen, setIsViewTabOpen] = useState(directBill);
  const showMenu = () => { setDirectBill(false); setIsViewTabOpen(false); };
  // Sanduba no computador (29/12, pedido do dono): lançar itens na mesa é a mesma tela do Lançar pedido
  const panel = !dedicated && BRAND.id === 'pontox';
  const [launching, setLaunching] = useState(panel && !directBill);
  const launchItems = () => { showMenu(); setLaunching(true); };
  /** Lançou (01/01, pedido do dono): nenhuma janela fica aberta e a tela volta para a Visão geral. */
  const launched = () => { setLaunching(false); onBackToTables(); usePaymentLinks.getState().finish(); };
  /** Desistiu: volta para a conta; mesa sem nada lançado (ou já encerrada) volta para as mesas. */
  const backToBill = () => {
    setLaunching(false);
    const { tabs: current, getTabOrderItems } = useTableStore.getState();
    const tab = current.find((t) => (t.table_id === table.id || t.table_id === `table-${table.number}`) && t.status === 'OPEN');
    if (tab && getTabOrderItems(tab.id).some((item) => item.status !== 'CANCELLED')) { setDirectBill(true); setIsViewTabOpen(true); }
    else onBackToTables();
  };
  const transferred = useRef(false);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isSettlementOpen, setIsSettlementOpen] = useState(false);
  const [orderSent, setOrderSent] = useState(false);
  // A confirmação verde só aparece depois que o banco recebeu o pedido
  const sending = usePendingOrders((s) => s.pending.find((o) => o.tableId === table.id));
  const [billRequested, setBillRequested] = useState(false);
  const [showPhotos, setShowPhotos] = useState(() => {
    try { return localStorage.getItem('ponto_waiter_show_photos') !== 'false'; } catch { return true; }
  });
  const togglePhotos = () => {
    setShowPhotos((prev) => {
      const next = !prev;
      try { localStorage.setItem('ponto_waiter_show_photos', String(next)); } catch {}
      return next;
    });
  };

  /** Sanduba no celular (30/12, pedido do dono): enviou, volta para as mesas. Nas outras telas, a faixa verde confirma aqui mesmo. */
  const afterSend = () => {
    if (!locked) { setOrderSent(true); return; }
    const label = headerTitle;
    void orderConfirmed(table.id).then((ok) => { if (ok) notify(`${label}: pedido enviado à produção.`, 'success'); });
    onBackToTables();
  };
  const [isSendingQuick, setIsSendingQuick] = useState(false);
  const handleQuickSend = async () => {
    if (isSendingQuick) return;
    if (!currentShift || currentShift.status !== 'ABERTO') {
      notify('O turno precisa estar aberto para enviar o pedido.', 'error');
      return;
    }
    const cartItems = getCart(table.id);
    if (!cartItems.length) {
      notify('Adicione pelo menos um item ao pedido.', 'error');
      return;
    }

    setIsSendingQuick(true);
    triggerHaptic(30);
    try {
      // Comanda sumiu deste celular: busca no banco ou abre outra, em vez de travar o garçom
      const tab = activeTab ?? await useTableStore.getState().ensureOpenTab(table.id, currentProfile.id, currentShift.id);
      if (!tab) throw new Error('Não foi possível abrir a comanda desta mesa. Tente de novo.');
      addOrderAtomic(
        currentShift.id,
        tab.id,
        cartItems.map((item) => ({
          productId: item.product.id,
          quantity: item.quantity,
          doneness: item.doneness,
          notes: item.notes || undefined,
          pizza: item.product.pizza,
          extras: item.product.extras,
        })),
        currentProfile.id,
        undefined,
        () => useCartStore.getState().restoreItems(table.id, cartItems)
      );
      clearCart(table.id);
      triggerHaptic(60);
      afterSend();
    } catch (err: unknown) {
      triggerHaptic(80);
      notify(err instanceof Error ? err.message : 'Não foi possível enviar o pedido.', 'error');
    } finally {
      setIsSendingQuick(false);
    }
  };

  const activeTab = tabs.find((tab) => (tab.table_id === table.id || tab.table_id === `table-${table.number}`) && tab.status === 'OPEN');
  const { names: staffNames, me } = useStaffNameMap([activeTab?.payment_received_by, activeTab?.bill_requested_by]);
  // Abriu a mesa ou o carrinho: saldo do estoque direto do banco, para o garçom nunca ver número velho
  useEffect(() => { void syncService.refreshStock(); }, [table.id, isCartDrawerOpen]);
  // Mesa aberta na lista mas sem comanda neste celular: confere no banco antes de mostrar "encerrada"
  const [checkingTab, setCheckingTab] = useState(false);
  useEffect(() => {
    if (activeTab || !currentShift) return;
    let cancelled = false;
    setCheckingTab(true);
    useTableStore.getState().ensureOpenTab(table.id, currentProfile.id, currentShift.id, false)
      .catch(() => null)
      .finally(() => { if (!cancelled) setCheckingTab(false); });
    return () => { cancelled = true; };
  }, [table.id, activeTab?.id, currentShift?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rascunho esquecido de outra comanda desta mesa não pode sair no pedido do cliente atual
  useEffect(() => {
    if (activeTab) useCartStore.getState().bindCartToTab(table.id, activeTab.id);
  }, [table.id, activeTab?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Abrir a mesa conta como "levou à mesa": o aviso de pronto some sem o botão "Servir"
  useEffect(() => {
    if (!activeTab) return;
    const { getTabOrderItems, markDelivered } = useTableStore.getState();
    getTabOrderItems(activeTab.id).filter((item) => item.status === 'READY').forEach((item) => markDelivered(item.id));
  }, [activeTab?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cart = getCart(table.id);
  const cartCount = getCartItemsCount(table.id);
  const cartTotal = getCartTotal(table.id);
  const query = searchQuery.trim().toLocaleLowerCase('pt-BR');
  const activeProducts = products.filter((product) => product.active);
  const categories = [...storeCategories].sort((a, b) => a.display_order - b.display_order).filter((category) => category.active && activeProducts.some((product) => product.category_id === category.id));
  const categoryNameOf = (p: Product) => storeCategories.find((c) => c.id === p.category_id)?.name;
  const byOrder = (a: Product, b: Product) => a.display_order - b.display_order || a.name.localeCompare(b.name, 'pt-BR');

  // "Mais pedidos": os 8 mais lançados (dados carregados do turno); sem dados, os primeiros do cardápio
  const topProducts = useMemo(() => {
    const sold = new Map<string, number>();
    for (const item of orderItems) if (item.status !== 'CANCELLED') sold.set(item.product_id, (sold.get(item.product_id) ?? 0) + item.quantity);
    const ranked = activeProducts.filter((p) => sold.has(p.id)).sort((a, b) => (sold.get(b.id) ?? 0) - (sold.get(a.id) ?? 0));
    if (ranked.length >= 4) return ranked.slice(0, 8);
    const fallback = categories.flatMap((category) => activeProducts.filter((p) => p.category_id === category.id).sort(byOrder).slice(0, 3));
    return [...ranked, ...fallback.filter((p) => !ranked.includes(p))].slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderItems, products, storeCategories]);

  // Saldo de cada produto já descontando o rascunho (combo também ocupa espeto e arroz)
  const rowFor = (product: Product) => {
    const { isAvailable } = getProductAvailability(product, dailyPrepStock.find((stock) => stock.product_id === product.id));
    const inCart = cart.filter((item) => item.product.id === product.id).reduce((sum, item) => sum + item.quantity, 0);
    const left = remainingFor(product, products, dailyPrepStock, cart);
    return { product, inCart, left, level: getStockLevel(isAvailable, left) };
  };
  // Espeto e "com acompanhamento" usam o mesmo estoque: um cartão só, com as duas opções
  const sortRows = (list: Product[]) => pairCombos(list, activeProducts)
    .map(({ product, combo }) => ({ ...rowFor(product), combo: combo ? rowFor(combo) : null }))
    .sort((a, b) => Number(a.level === 'out' && a.combo?.level !== 'ok' && a.combo?.level !== 'low') - Number(b.level === 'out' && b.combo?.level !== 'ok' && b.combo?.level !== 'low'));

  const selectedCatObj = categories.find((c) => c.id === selectedCategory);
  // Celular do garçom no Sanduba: cardápio corrido, uma categoria emenda na outra (pedido do dono, 23/12)
  const continuous = locked;
  const showBeverageSubFilters = BRAND.id === 'pontox' && !continuous && !query && !!selectedCatObj && /^bebidas$/i.test(selectedCatObj.name.trim());
  const sections: { id: string; title: string; rows: ReturnType<typeof sortRows> }[] = query
    ? [{ id: 'search', title: 'Resultados', rows: sortRows(activeProducts.filter((p) => p.name.toLocaleLowerCase('pt-BR').includes(query)).sort(byOrder)) }]
    : continuous
    ? [{ id: TOP, title: 'Mais pedidos', rows: sortRows(topProducts) }, ...categories.map((c) => ({ id: c.id, title: c.name, rows: sortRows(activeProducts.filter((p) => p.category_id === c.id).sort(byOrder)) }))]
    : selectedCategory === TOP
      ? [{ id: TOP, title: 'Mais pedidos', rows: sortRows(topProducts) }]
      : selectedCategory === 'GROUP_ESPETOS'
        ? [{ id: 'GROUP_ESPETOS', title: 'Espetos', rows: sortRows(activeProducts.filter((p) => isEspetoProduct(p, categoryNameOf(p))).sort(byOrder)) }]
        : selectedCategory === 'GROUP_BEBIDAS'
          ? [{ id: 'GROUP_BEBIDAS', title: 'Bebidas', rows: sortRows(activeProducts.filter(isBebidaProduct).sort(byOrder)) }]
          : selectedCategory === 'GROUP_PORCOES'
            ? [{ id: 'GROUP_PORCOES', title: 'Porções e entradas', rows: sortRows(activeProducts.filter((p) => isPorcaoProduct(p, categoryNameOf(p))).sort(byOrder)) }]
            : selectedCategory === 'ALL'
              ? categories.map((c) => ({ id: c.id, title: c.name, rows: sortRows(activeProducts.filter((p) => p.category_id === c.id).sort(byOrder)) }))
              : categories.filter((c) => c.id === selectedCategory).map((c) => ({
                  id: c.id,
                  title: c.name,
                  rows: sortRows(
                    activeProducts
                      .filter((p) => p.category_id === c.id && (!showBeverageSubFilters || matchesBeverageSubFilter(p, beverageSubFilter)))
                      .sort(byOrder)
                  ),
                }));

  const { notify, requestChoice } = useFeedback();
  const releaseTable = async () => {
    if (!activeTab) return;
    const answer = await requestChoice({ title: `Liberar a Mesa ${pad2(table.number)}?`, message: 'Use quando abriu a mesa por engano. Ela volta a ficar livre.', choices: [{ value: 'yes', label: 'Sim, liberar a mesa' }, { value: 'no', label: 'Não, continuar atendendo' }] });
    if (answer !== 'yes') return;
    try { useTableStore.getState().releaseEmptyTab(activeTab.id, currentProfile.id); notify(`Mesa ${pad2(table.number)} liberada.`, 'success'); onBackToTables(); }
    catch (error: unknown) { notify(error instanceof Error ? error.message : 'Não foi possível liberar a mesa.', 'error'); }
  };
  /** Rola até a busca do cardápio, descontando o cabeçalho fixo (sem scrollIntoView). */
  const scrollToCatalog = () => {
    const el = document.getElementById('waiter-catalog');
    if (!el) return;
    const header = (document.querySelector('.subnav-sticky') as HTMLElement | null)?.offsetHeight ?? 0;
    // No celular do garçom só o miolo rola; no painel, a página
    const area = dedicated ? document.getElementById('waiter-content') : null;
    if (area) area.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - header - 8), behavior: 'smooth' });
    else window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - header - 8), behavior: 'smooth' });
  };
  const tryAdd = (action: () => void) => {
    try {
      action();
      triggerHaptic(30);
    } catch (error: unknown) {
      triggerHaptic(80);
      notify(error instanceof Error ? error.message : 'Estoque insuficiente.', 'error');
    }
  };
  // Espeto com ponto, Completo (arroz do dia), suco: cada unidade passa pela folha de escolhas
  const needsChoices = (product: Product) => product.allows_doneness || /acompanhamento|arroz|suco|refresco|jarra/i.test(product.name) || productFlavors(product.description).length > 0 || sizesOf(product).length > 0 || extrasFor(product, menuExtras).length > 0;
  const handleAdd = (product: Product) => {
    setOrderSent(false);
    if (sizesOf(product).length) {
      triggerHaptic(25);
      setPizzaProduct(product);
    } else if (needsChoices(product)) {
      triggerHaptic(25);
      setModalProduct(product);
    } else {
      tryAdd(() => addItem(table.id, product, 1));
    }
  };
  const lastLine = (product: Product) => [...cart].reverse().find((item) => item.product.id === product.id);
  const increment = (product: Product) => {
    // O "+" não copia arroz/ponto do anterior: o segundo Completo escolhe o próprio arroz
    const line = needsChoices(product) ? undefined : lastLine(product);
    if (line) tryAdd(() => updateQuantity(table.id, line.id, 1));
    else handleAdd(product);
  };
  const decrement = (product: Product) => {
    const line = lastLine(product);
    if (line) {
      triggerHaptic(25);
      updateQuantity(table.id, line.id, -1);
    }
  };
  const handleDonenessConfirm = (doneness: MeatDoneness | null, notes: string, quantity: number, multiDoneness?: { doneness: MeatDoneness | null; quantity: number; notes?: string }[], chosen?: Product) => {
    const product = chosen ?? modalProduct;
    if (!product) return;
    if (multiDoneness && multiDoneness.length > 0) {
      for (const item of multiDoneness) {
        if (item.quantity > 0) {
          addItem(table.id, product, item.quantity, item.doneness, item.notes ?? notes);
        }
      }
    } else {
      addItem(table.id, product, quantity, doneness, notes);
    }
  };

  // Consumo local: o título é o nome do cliente (não tem número de mesa)
  const local = isLocalTable(table);
  const headerTitle = local ? tabCustomerName(table, activeTab?.customer_name) ?? 'Consumo local' : `Mesa ${pad2(table.number)}`;
  const subtitle = local
    ? ['Consumo local', localTabPhone(activeTab?.notes)].filter(Boolean).join(' · ')
    : [tabCustomerName(table, activeTab?.customer_name), activeTab?.people_count ? `${activeTab.people_count} ${activeTab.people_count === 1 ? 'pessoa' : 'pessoas'}` : null].filter(Boolean).join(' · ');
  const stockText = (level: StockLevel, left: number | null, inCart: number) => {
    if (level === 'out') return { text: left === 0 && inCart ? 'Tudo no pedido' : 'Esgotado', cls: 'text-rose-700' };
    if (level === 'low') return { text: left === 1 ? 'resta 1' : `restam ${left}`, cls: 'font-semibold text-amber-700' };
    if (level === 'ok') return { text: `${left} disponíveis`, cls: 'text-ink-muted' };
    return null;
  };

  /** Uma das opções do cartão do espeto: "Só o espeto" ou "Completo". */
  const renderOption = (row: ReturnType<typeof rowFor>, label: string) => {
    const out = row.level === 'out';
    return (
      <div className="min-w-0">
        <button type="button" disabled={!activeTab || out} onClick={() => handleAdd(row.product)} aria-label={`Adicionar ${row.product.name}, ${formatBRL(row.product.price)}`}
          className={`block min-h-[64px] w-full rounded-lg border px-2.5 py-2 text-left transition active:bg-surface-muted disabled:cursor-not-allowed ${out ? 'border-line' : 'border-brand-500'}`}>
          <span className="block text-[15px] font-medium leading-tight text-ink-secondary">{label}</span>
          {out ? <StatusTag kind="alert" className="mt-1 font-semibold">Esgotado</StatusTag> : <span className="mt-0.5 block font-mono text-[18px] font-semibold text-ink">{formatBRL(row.product.price)}</span>}
        </button>
        {row.inCart > 0 && (
          <div className="mt-1.5 flex h-11 items-center justify-between rounded-md bg-brand-500 text-white">
            <button type="button" className="flex h-11 w-10 items-center justify-center active:bg-brand-600" onClick={() => decrement(row.product)} aria-label={`Tirar 1 ${row.product.name}`}><Minus className="h-5 w-5" /></button>
            <output className="min-w-[1.5rem] text-center font-mono text-lg font-bold" aria-live="polite" aria-label={`${row.inCart} no pedido`}>{row.inCart}</output>
            <button type="button" className="flex h-11 w-10 items-center justify-center disabled:opacity-40 active:bg-brand-600" disabled={!activeTab || out} onClick={() => increment(row.product)} aria-label={`Mais 1 ${row.product.name}`}><Plus className="h-5 w-5" /></button>
          </div>
        )}
      </div>
    );
  };

  // Painel no computador: cartões menores, 3 colunas e o pedido sempre visível à direita
  const wide = !dedicated;
  const maxW = wide ? 'max-w-7xl' : 'max-w-5xl';
  // Celular do garçom: 18 px ainda lê bem e cabe 1 a 2 itens a mais por tela
  const nameCls = wide ? 'text-base sm:text-[17px]' : 'text-[18px]';
  const priceCls = wide ? 'text-base sm:text-[17px]' : 'text-[18px]';
  const hasPhotos = products.some((p) => p.image_url);

  /** Total do pedido e "Enviar": no celular fica no rodapé fixo da tela; no painel, flutua sobre a lista. */
  const sendBar = (
    <div className="flex h-[62px] w-full items-center justify-between gap-2 rounded-2xl bg-brand-500 p-2 text-white shadow-[0_8px_24px_rgba(80,30,10,0.3)]">
      <button
        type="button"
        onClick={() => setIsCartDrawerOpen(true)}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1 text-left active:bg-brand-600 transition"
        aria-label={`Ver carrinho: ${cartCount} itens por ${formatBRL(cartTotal)}`}
      >
        <span className="flex h-8 min-w-[32px] items-center justify-center rounded-lg bg-white px-1.5 font-mono text-base font-bold text-brand-500">
          {cartCount}
        </span>
        <div className="min-w-0 flex-1">
          <span className="block truncate font-mono text-base font-bold leading-tight">
            {formatBRL(cartTotal)}
          </span>
          <span className="block truncate text-sm text-brand-100 font-medium">
            Ver itens ›
          </span>
        </div>
      </button>

      <button
        type="button"
        onClick={handleQuickSend}
        disabled={isSendingQuick}
        className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-white px-4 text-base font-bold text-brand-700 shadow-sm active:bg-brand-50 disabled:opacity-50 transition"
      >
        {isSendingQuick ? (
          <span>Enviando...</span>
        ) : (
          <>
            <span>Enviar</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </>
        )}
      </button>
    </div>
  );

  return (
    <div className={`min-w-0 ${wide ? 'pb-32 xl:pb-10' : 'pb-4'}`}>
      <div className="subnav-sticky bg-canvas px-3 py-2 sm:px-6">
        <div className={`mx-auto flex ${maxW} items-center justify-between gap-1.5`}>
          <div className="flex min-w-0 items-center gap-1.5 min-[375px]:gap-2.5">
            <button type="button" onClick={onBackToTables} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-surface text-ink" aria-label="Voltar às mesas"><ArrowLeft className="h-5 w-5" /></button>
            {/* O número da mesa nunca é cortado: é o que evita lançar pedido na mesa errada */}
            <div className="min-w-0">
              <h1 className={`text-lg font-bold leading-tight text-ink min-[375px]:text-xl ${local ? 'truncate' : 'whitespace-nowrap font-mono'}`}>{headerTitle}</h1>
              {subtitle && <p className="truncate text-sm text-ink-muted min-[375px]:text-base">{subtitle}</p>}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeTab && !(locked && !local) && (
              <button
                type="button"
                onClick={() => setIsTransferModalOpen(true)}
                className="flex min-h-[44px] flex-col items-center justify-center rounded-md border border-line-strong bg-surface px-1.5 text-ink active:bg-surface-muted font-semibold text-sm leading-none sm:flex-row sm:gap-1.5 sm:px-3 sm:text-base"
                aria-label={local ? 'Passar para uma mesa' : 'Trocar de mesa'}
              >
                <ArrowLeftRight className="h-5 w-5 shrink-0" />
                <span className="mt-0.5 whitespace-nowrap sm:mt-0"><span className="sm:hidden">{local ? 'Mesa' : 'Trocar'}</span><span className="hidden sm:inline">{local ? 'Passar p/ mesa' : 'Trocar mesa'}</span></span>
              </button>
            )}
            <button type="button" onClick={() => setIsViewTabOpen(true)} className="flex min-h-[44px] shrink-0 flex-col items-end justify-center rounded-md border border-line-strong bg-surface px-2.5 py-1 text-right active:bg-surface-muted" aria-label={`Ver consumo e conta: ${formatBRL(activeTab?.total)}`}>
              <span className="text-base font-semibold text-brand-700">Ver conta ›</span>
              <span className="font-mono text-[17px] font-bold text-ink">{formatBRL(activeTab?.total)}</span>
            </button>
          </div>
        </div>
        {/* Atalhos principais do cardápio: Sanduba do Del usa as categorias reais do restaurante */}
        {continuous ? (
          <CategoryRail searching={!!query} onPick={() => { triggerHaptic(20); setSearchQuery(''); }}
            items={[{ id: TOP, label: 'Mais pedidos' }, ...categories.map((c) => ({ id: c.id, label: shortCategoryName(c.name) }))]} />
        ) : BRAND.id === 'pontox' ? (
          <div className={`mx-auto mt-2 flex gap-1.5 overflow-x-auto pb-0.5 ${maxW}`} aria-label="Categorias do cardápio">
            {[
              { id: TOP, label: 'Mais pedidos', icon: Star },
              ...categories.map((c) => ({ id: c.id, label: shortCategoryName(c.name), icon: null })),
              { id: 'ALL', label: 'Tudo', icon: null },
            ].map((grp) => {
              const isGroupActive = selectedCategory === grp.id && !query;
              const Icon = grp.icon;
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => { triggerHaptic(20); setSelectedCategory(grp.id); setBeverageSubFilter('ALL'); setSearchQuery(''); scrollToCatalog(); }}
                  className={`flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 text-[14px] font-bold border transition whitespace-nowrap ${isGroupActive ? 'bg-brand-50 text-brand-800 border-brand-600 ring-1 ring-inset ring-brand-600' : 'bg-surface text-ink border-line hover:border-line-strong active:bg-surface-muted'}`}
                >
                  {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  {grp.label}
                </button>
              );
            })}
          </div>
        ) : (
          <div className={`mx-auto mt-2 grid grid-cols-4 gap-1.5 ${maxW}`} aria-label="Grupos principais">
            {[
              { id: TOP, label: 'Top', icon: Star },
              { id: 'GROUP_ESPETOS', label: 'Espetos', icon: Flame },
              { id: 'GROUP_BEBIDAS', label: 'Bebidas', icon: Beer },
              { id: 'GROUP_PORCOES', label: 'Porções', icon: UtensilsCrossed },
            ].map((grp) => {
              const isGroupActive = selectedCategory === grp.id && !query;
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => { triggerHaptic(20); setSelectedCategory(grp.id); setSearchQuery(''); scrollToCatalog(); }}
                  className={`flex h-11 items-center justify-center gap-1 rounded-xl text-center text-[14px] font-bold border transition min-[375px]:text-[15px] ${isGroupActive ? 'bg-brand-50 text-brand-800 border-brand-600 ring-1 ring-inset ring-brand-600' : 'bg-surface text-ink border-line hover:border-line-strong active:bg-surface-muted'}`}>
                  <grp.icon className="hidden h-4 w-4 shrink-0 min-[375px]:block" aria-hidden="true" />{grp.label}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className={`mx-auto ${maxW} px-3 pt-3 sm:px-6 ${wide ? 'xl:grid xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start xl:gap-6' : ''}`}>
      <div className="min-w-0 space-y-3">
        {/* Um aviso só, o mais importante: encerrada > enviado > conta pedida */}
        {!activeTab ? (checkingTab
            ? <p role="status" className="notice border-line bg-surface-soft text-ink-secondary">Conferindo a comanda desta mesa...</p>
            : local ? <p role="status" className="notice border-line bg-surface-soft text-ink-secondary">Esta comanda de consumo local já foi encerrada.</p>
            : <div role="alert" className="notice flex-wrap items-center justify-between gap-2 border-rose-200 bg-rose-50 text-rose-800">
                <span>Esta mesa está sem comanda aberta.</span>
                <button type="button" className="btn-primary min-h-[44px] px-3 text-sm"
                  onClick={() => {
                    if (!currentShift) return;
                    useTableStore.getState().ensureOpenTab(table.id, currentProfile.id, currentShift.id)
                      .then((tab) => { if (tab) notify(`Comanda da Mesa ${pad2(table.number)} aberta.`, 'success'); })
                      .catch((err: unknown) => notify(err instanceof Error ? err.message : 'Não foi possível abrir a comanda.', 'error'));
                  }}>Abrir comanda</button>
              </div>)
          : sending && !(dedicated && sending.waiting) ? <p role="status" className={`notice ${sending.waiting ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-line bg-surface-soft text-ink-secondary'}`}>{sending.waiting ? 'Sem internet agora. O pedido está guardado e sai sozinho quando voltar. Não lance de novo.' : 'Enviando o pedido...'}</p>
          : orderSent && !sending && cartCount === 0 ? <div role="status" className="notice items-center justify-between border-emerald-200 bg-emerald-50 text-emerald-800"><div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5" aria-hidden="true" /><span>Pedido enviado à produção.</span></div><button type="button" className="icon-button bg-emerald-50 text-emerald-800" onClick={() => setOrderSent(false)} aria-label="Dispensar confirmação"><X className="h-4 w-4" /></button></div>
          : isTabInClosing(activeTab) ? <p role="status" className="notice border-brand-200 bg-brand-50 text-brand-900">Em fechamento: {receiptSummary(activeTab!, staffNames, me)}. O caixa encerra a mesa.</p>
          : (billRequested || table.status === 'AGUARDANDO_CONTA') ? <p role="status" className="notice border-brand-200 bg-brand-50 text-brand-900">{billRequestSummary(activeTab, staffNames, me) ?? 'Conta pedida'}. Aguarde o atendimento do caixa.</p>
          : null}
        {/* Mesa aberta sem nenhum pedido: o garçom pode desfazer (abriu a mesa errada) */}
        {activeTab && cartCount === 0 && !useTableStore.getState().getTabOrderItems(activeTab.id).some((item) => item.status !== 'CANCELLED') && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-3.5 py-3">
            <p className="text-[17px] text-ink-secondary">Mesa aberta, ainda sem pedido.</p>
            <button type="button" onClick={() => void releaseTable()} className="min-h-[44px] rounded-md px-3.5 text-[17px] font-semibold text-rose-700 hover:bg-rose-50 active:bg-rose-50">Liberar mesa</button>
          </div>
        )}
        {activeTab && <TabItemsPanel table={table} locked={locked} />}
        <div id="waiter-catalog" className="flex scroll-mt-32 items-center gap-2">
          <label className="relative block flex-1">
            <span className="sr-only">Buscar produto no cardápio</span>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
            <input type="search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Buscar item" className="h-11 w-full rounded-lg border border-line-strong bg-surface pl-10 pr-3 text-base placeholder:text-ink-muted" />
          </label>
          {hasPhotos && <button
            type="button"
            onClick={togglePhotos}
            className={`h-11 shrink-0 px-3 rounded-lg border text-base font-semibold flex items-center gap-1.5 transition ${showPhotos ? 'border-line bg-surface text-ink-muted active:bg-surface-muted' : 'border-brand-500 bg-brand-50 text-brand-700 font-bold'}`}
            title={showPhotos ? 'Ocultar fotos para carregamento instantâneo' : 'Exibir fotos dos produtos'}>
            {showPhotos ? 'Ocultar fotos' : 'Mostrar fotos'}
          </button>}
          {canManageProducts && <button type="button" onClick={() => setIsProductModalOpen(true)} className="btn-secondary h-11 shrink-0 px-3 text-base" title="Cadastrar novo produto no cardápio"><Plus className="h-4 w-4" /><span className="hidden sm:inline">Novo produto</span></button>}
        </div>
        {showBeverageSubFilters && (
          <div className="flex flex-wrap gap-1.5" aria-label="Filtrar bebidas">
            {([
              ['ALL', 'Todas'],
              ['BEER', 'Cervejas e chopp'],
              ['SOFT', 'Sem álcool'],
              ['DRINKS', 'Vinhos e doses'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={beverageSubFilter === id}
                onClick={() => setBeverageSubFilter(id)}
                className={`h-9 rounded-lg border px-3 text-sm font-semibold transition ${beverageSubFilter === id ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line bg-surface text-ink-secondary hover:border-line-strong'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {sections.every((s) => !s.rows.length) ? <EmptyState title="Nenhum produto encontrado" description="Tente outro nome ou escolha uma categoria diferente." action={<button type="button" className="btn-secondary" onClick={() => { setSelectedCategory(TOP); setSearchQuery(''); }}>Limpar busca</button>} /> : sections.filter((s) => s.rows.length).map((section) => (
          <section key={section.id} id={continuous ? sectionDomId(section.id) : undefined} aria-label={section.title} className={`space-y-2 ${continuous ? 'pb-3' : ''}`}>
            <h2 className={`pt-2 font-bold text-ink ${wide ? 'text-lg' : 'text-[20px]'}`}>{section.title}</h2>
            <ul className={`waiter-products grid grid-cols-1 gap-2 sm:grid-cols-2 ${wide ? 'lg:grid-cols-3 xl:grid-cols-2 2xl:grid-cols-3' : ''}`}>
              {section.rows.map(({ product, level, left, inCart, combo }) => {
                if (combo) {
                  const pairTag = stockText(level, left, inCart + combo.inCart);
                  return (
                    <li key={product.id} className="rounded-2xl border border-line bg-surface px-3.5 py-3">
                      <div className="flex items-center gap-3">
                        {showPhotos && <ProductThumb url={product.image_url} size={48} className={`h-12 w-12 ${level === 'out' ? 'opacity-50 grayscale' : ''}`} />}
                        <div className="min-w-0 flex-1">
                          <h3 className={`${nameCls} font-bold leading-tight text-ink`}>{product.name}</h3>
                          {pairTag && <p className={`mt-0.5 ${wide ? 'text-sm' : 'text-[17px]'} ${pairTag.cls}`}>{pairTag.text}</p>}
                        </div>
                      </div>
                      <div className="mt-2.5 grid grid-cols-2 items-start gap-2">
                        {renderOption({ product, level, left, inCart }, 'Só o espeto')}
                        {renderOption(combo, 'Completo')}
                      </div>
                    </li>
                  );
                }
                const out = level === 'out';
                const blocked = !activeTab || (out && inCart === 0);
                const tag = stockText(level, left, inCart);
                // Pizza com vários tamanhos: sem valor na lista; o preço aparece ao escolher o tamanho
                const sizes = sizesOf(product);
                const price = sizes.length > 1 ? null : formatBRL(sizes[0] ? flavorPrice(sizes[0], product)! : product.price);
                return (
                  <li
                    key={product.id}
                    onClick={() => {
                      if (blocked || out) return;
                      handleAdd(product);
                    }}
                    className={`flex ${wide ? 'min-h-[72px]' : 'min-h-[76px]'} items-center gap-3 rounded-2xl border border-line bg-surface px-3.5 py-2.5 transition select-none ${!blocked && !out ? 'cursor-pointer active:bg-surface-muted hover:border-line-strong' : ''}`}
                  >
                    {showPhotos && <ProductThumb url={product.image_url} size={56} className={`h-14 w-14 ${out && !inCart ? 'opacity-50 grayscale' : ''}`} />}
                    <div className="min-w-0 flex-1">
                      <h3 className={`${nameCls} font-bold leading-tight text-ink`}>{product.name}</h3>
                      {(price || tag) && <p className={`mt-1 flex flex-wrap items-baseline gap-x-3 ${priceCls}`}>
                        {price && <span className={`font-mono font-semibold text-ink ${out && !inCart ? 'opacity-50' : ''}`}>{price}</span>}
                        {tag && (out && !inCart ? <StatusTag kind="alert" className="font-semibold">{tag.text}</StatusTag> : <span className={tag.cls}>{tag.text}</span>)}
                      </p>}
                    </div>
                    <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                      {inCart > 0 ? (
                        <div className="flex h-12 items-center rounded-md bg-brand-500 text-white">
                          <button type="button" className="flex h-12 w-11 items-center justify-center active:bg-brand-600" onClick={() => decrement(product)} aria-label={`Tirar 1 ${product.name}`}><Minus className="h-5 w-5" /></button>
                          <output className="min-w-[1.75rem] text-center font-mono text-lg font-bold" aria-live="polite" aria-label={`${inCart} no pedido`}>{inCart}</output>
                          <button type="button" className="flex h-12 w-11 items-center justify-center disabled:opacity-40 active:bg-brand-600" disabled={blocked || out} onClick={() => increment(product)} aria-label={`Mais 1 ${product.name}`}><Plus className="h-5 w-5" /></button>
                        </div>
                      ) : !out && (
                        <button
                          type="button"
                          disabled={blocked}
                          onClick={(e) => { e.stopPropagation(); handleAdd(product); }}
                          className="flex h-12 w-12 items-center justify-center rounded-md border-2 border-brand-500 text-brand-500 active:bg-brand-50 disabled:opacity-40"
                          aria-label={`Adicionar ${product.name}, ${price ?? 'escolher tamanho'}${level === 'low' ? `. Restam ${left}` : ''}`}>
                          <Plus className="h-5 w-5" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {/* Computador largo: o pedido em montagem fica sempre à vista na lateral */}
      {wide && (
        <aside className="hidden xl:sticky xl:block xl:self-start" style={{ top: 'calc(var(--app-header-height, 64px) + 140px)' }} aria-label={`Pedido de ${headerTitle}`}>
          <div className="surface-card flex max-h-[calc(100dvh-260px)] flex-col overflow-hidden">
            <div className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-3">
              <h2 className="section-title">Novo pedido</h2>
              <span className="truncate text-sm text-ink-muted">{headerTitle}</span>
            </div>
            {cart.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-ink-muted">Clique nos itens do cardápio para montar o pedido.</p>
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
                {cart.map((item) => (
                  <li key={item.id} className="px-4 py-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-ink">{item.product.name}</p>
                        {(item.doneness || item.notes) && <p className="text-xs text-ink-muted">{[item.doneness ? formatDoneness(item.doneness) : null, item.notes].filter(Boolean).join(' · ')}</p>}
                      </div>
                      <span className="shrink-0 font-mono text-sm text-ink">{formatBRL(item.product.price * item.quantity)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between">
                      <div className="flex h-9 items-center rounded-md border border-line-strong">
                        <button type="button" className="flex h-9 w-9 items-center justify-center text-ink active:bg-surface-muted" onClick={() => updateQuantity(table.id, item.id, -1)} aria-label={`Tirar 1 ${item.product.name}`}><Minus className="h-4 w-4" /></button>
                        <output className="min-w-[1.75rem] text-center font-mono text-sm font-bold">{item.quantity}</output>
                        <button type="button" className="flex h-9 w-9 items-center justify-center text-ink active:bg-surface-muted" onClick={() => tryAdd(() => updateQuantity(table.id, item.id, 1))} aria-label={`Mais 1 ${item.product.name}`}><Plus className="h-4 w-4" /></button>
                      </div>
                      <button type="button" className="flex min-h-[36px] items-center gap-1 rounded-md px-2 text-sm font-semibold text-rose-700 hover:bg-rose-50" onClick={() => removeItem(table.id, item.id)} aria-label={`Remover ${item.product.name} do pedido`}><X className="h-4 w-4" />Remover</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="space-y-2 border-t border-line px-4 py-3">
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-ink-muted">{cartCount} {cartCount === 1 ? 'item' : 'itens'}</span>
                <span className="font-mono text-lg font-bold text-ink">{formatBRL(cartTotal)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn-secondary" disabled={!cart.length} onClick={() => setIsCartDrawerOpen(true)}>Revisar</button>
                <button type="button" className="btn-primary" disabled={!cart.length || isSendingQuick} onClick={handleQuickSend}>
                  {isSendingQuick ? 'Enviando...' : <>Enviar <ArrowRight className="h-4 w-4" aria-hidden="true" /></>}
                </button>
              </div>
              {cart.length > 0 && <button type="button" className="w-full text-center text-sm font-semibold text-rose-700 hover:underline" onClick={() => clearCart(table.id)}>Limpar pedido</button>}
            </div>
            {activeTab && canCloseTab && (
              <div className="space-y-2 border-t border-line bg-surface-soft px-4 py-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-ink-muted">Conta da mesa</span>
                  <span className="font-mono text-lg font-bold text-ink">{formatBRL(activeTab.total)}</span>
                </div>
                <button type="button" className="btn-primary w-full" disabled={cart.length > 0} title={cart.length > 0 ? 'Envie ou limpe o pedido antes de receber' : undefined} onClick={() => setIsSettlementOpen(true)}>Receber pagamento</button>
                {cart.length > 0 && <p className="text-xs text-ink-muted">Envie o pedido antes de receber a conta.</p>}
              </div>
            )}
          </div>
        </aside>
      )}
      </div>
      {cartCount > 0 && (dedicated
        ? <WaiterFooter><div className="border-t border-line bg-surface px-3 pt-2" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}><div className="mx-auto max-w-2xl">{sendBar}</div></div></WaiterFooter>
        : <div className="fixed inset-x-3 z-30 mx-auto max-w-2xl xl:hidden" style={{ bottom: 'max(26px, calc(env(safe-area-inset-bottom) + 12px))' }}>{sendBar}</div>)}
      {pizzaProduct && (
        <PizzaSheet product={pizzaProduct} onClose={() => setPizzaProduct(null)}
          onAdd={(pizza, quantity, notes) => {
            try { addItem(table.id, pizza, quantity, null, notes); triggerHaptic(40); return null; }
            catch (error: unknown) { return error instanceof Error ? error.message : 'Não foi possível adicionar a pizza.'; }
          }} />
      )}
      <WaiterDonenessModal product={modalProduct} isOpen={!!modalProduct} onClose={() => setModalProduct(null)} onConfirm={handleDonenessConfirm} maxQuantity={(() => { if (!modalProduct) return undefined; const left = remainingFor(modalProduct, products, dailyPrepStock, cart); return left === null ? undefined : Math.max(1, left); })()} />
      <WaiterCartDrawer table={table} isOpen={isCartDrawerOpen} onClose={() => setIsCartDrawerOpen(false)} onSuccess={afterSend} />
      {panel && launching && activeTab && (
        <Suspense fallback={null}>
          <StaffOrderDialog key={activeTab.id} onClose={backToBill} onSent={launched}
            comanda={{ table, tab: activeTab, items: useTableStore.getState().getTabOrderItems(activeTab.id), onRelease: local ? undefined : () => void releaseTable() }} />
        </Suspense>
      )}
      <WaiterViewTab
        table={table}
        isOpen={isViewTabOpen}
        onClose={directBill ? onBackToTables : () => setIsViewTabOpen(false)}
        onAddItems={directBill ? showMenu : undefined}
        onLaunchItems={panel ? launchItems : undefined}
        onFinished={onBackToTables}
        onRequestBill={() => { useTableStore.getState().requestBill(table.id); setBillRequested(true); if (!directBill) setIsViewTabOpen(false); else notify('Conta enviada para a impressora da cozinha.', 'success'); }}
        // Mesa só fecha no caixa (pedido do dono, 11/12): no celular do garçom não há "Receber e encerrar"
        onSettleTab={dedicated || !canCloseTab ? undefined : () => setIsSettlementOpen(true)}
        onTransferTable={locked ? undefined : () => { setIsViewTabOpen(false); setIsTransferModalOpen(true); }}
        locked={locked}
      />
      {activeTab && (
        <TableTransferModal
          sourceTable={table}
          currentTab={activeTab}
          isOpen={isTransferModalOpen}
          onClose={() => {
            setIsTransferModalOpen(false);
            if (panel && !transferred.current) backToBill();
            transferred.current = false;
          }}
          onSuccess={(newTable) => {
            // No painel do Sanduba a conta reabre já na mesa nova
            if (panel) { transferred.current = true; setDirectBill(true); setIsViewTabOpen(true); }
            if (onTableTransferred) {
              onTableTransferred(newTable);
            } else {
              onBackToTables();
            }
          }}
        />
      )}
      {isSettlementOpen && <TableSettlementModal table={table} isOpen={isSettlementOpen} onClose={() => { setIsSettlementOpen(false); if (panel) backToBill(); }} />}
      {canManageProducts && <ProductFormModal isOpen={isProductModalOpen} onClose={() => setIsProductModalOpen(false)} />}
    </div>
  );
}