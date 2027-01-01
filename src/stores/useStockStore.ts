import { create } from 'zustand';
import { Category, DailyPrepStock, Product, StockMovement } from '../types/domain';
import { OrderItemStatus, ProductType, ProductionSector } from '../types/enums';
import { INITIAL_CATEGORIES, INITIAL_PRODUCTS } from '../lib/mockData';
import { launchShiftStockRow, productSync } from '../lib/productSync';
import { isSupabaseConfigured } from '../lib/supabase';
import { generateId } from '../lib/utils';
import { logger } from '../lib/logger';
import { isComboProduct, stockUnitIds } from '../lib/comboStock';

import { realtimeService } from '../lib/realtime';
import { callRpc } from '../lib/remote';

export interface PrepItemInput {
  productId: string;
  cubasCount?: number;
  portionsPerCuba?: number;
  quantity?: number;
}

export type ProductInput = {
  low_stock_threshold?: number | null;
  name: string;
  price: number;
  type: ProductType;
  sector: ProductionSector;
  category_id?: string;
  category?: string;
  description?: string | null;
  image_url?: string | null;
  active?: boolean;
  available?: boolean;
  tracks_stock?: boolean;
  is_cubas?: boolean;
  portions_per_cuba?: number;
  allows_doneness?: boolean;
  allows_notes?: boolean;
  display_order?: number;
};

const PRODUCTS_STORAGE_KEY = 'espetaria_catalog_products';

const loadPersistedProducts = (): Product[] => {
  if (typeof window === 'undefined' || !window.localStorage) return INITIAL_PRODUCTS;
  try {
    const raw = window.localStorage.getItem(PRODUCTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // fallback
  }
  return INITIAL_PRODUCTS;
};

const savePersistedProducts = (products: Product[]) => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PRODUCTS_STORAGE_KEY, JSON.stringify(products));
    } catch {
      // ignore
    }
  }
};

interface StockState {
  products: Product[];
  /** Categorias do cardápio (do banco em produção; de exemplo na demonstração). */
  categories: Category[];
  /** ID da categoria pela posição (1 = espetos nobres, 3 = acompanhamentos, 4 = bebidas...). */
  categoryIdByOrder: (position: number) => string;
  dailyPrepStock: DailyPrepStock[];
  stockMovements: StockMovement[];
  
  // Ações de Negócio
  setProducts: (products: Product[]) => void;
  /** Sabores em falta (Sanduba): só na tela; quem grava é a RPC save_flavors. */
  applyFlavors: (updates: { id: string; description?: string; available: boolean; flavor_list?: string[] }[]) => void;
  addProduct: (
    productData: ProductInput,
    options?: number | { shiftId?: string; initialShiftQuantity?: number; userId?: string }
  ) => Product;
  updateProduct: (id: string, updates: Partial<Product>) => void;
  /** Preços que o banco já gravou (tela Produtos → Preços): só atualiza este aparelho. */
  applyPrices: (prices: Record<string, number>) => void;
  deleteProduct: (id: string) => void;
  toggleProductActive: (id: string) => void;
  resetProductsToDefault: () => void;
  initShiftStock: (shiftId: string, items: PrepItemInput[], userId: string, disabledProductIds?: string[]) => void;
  consumeStockAtomic: (
    shiftId: string,
    items: { productId: string; quantity: number }[],
    userId: string,
    orderId?: string
  ) => void;
  toggleExhaustProduct: (
    shiftId: string,
    productId: string,
    isExhausted: boolean,
    userId: string,
    reason?: string,
    fromRemote?: boolean
  ) => void;
  cancelOrderItemStockAtomic: (
    shiftId: string,
    productId: string,
    quantity: number,
    previousStatus: OrderItemStatus,
    userId: string,
    orderItemId: string,
    reason: string
  ) => { returnedToStock: boolean };
  adjustStockPhysicalCount: (
    shiftId: string,
    productId: string,
    physicalCount: number,
    userId: string,
    reason: string
  ) => void;
  setProductShiftQuantity: (
    shiftId: string,
    productId: string,
    quantity: number,
    userId: string,
    reason?: string
  ) => void;
  getProductDailyStock: (productId: string) => DailyPrepStock | undefined;
  applyRemoteStockChange: (stock: DailyPrepStock) => void;
}

export const useStockStore = create<StockState>((set, get) => ({
  products: loadPersistedProducts(),
  categories: INITIAL_CATEGORIES,
  categoryIdByOrder: (position) => {
    const sorted = [...get().categories].sort((a, b) => a.display_order - b.display_order);
    return (sorted[position - 1] ?? sorted[0])?.id ?? `cat-${position}`;
  },
  dailyPrepStock: [],
  stockMovements: [],

  setProducts: (products) => {
    savePersistedProducts(products);
    set({ products });
  },

  addProduct: (productData, options) => {
    const newProduct: Product = {
      // UUID: o banco exige esse formato
      id: generateId(),
      category_id: productData.category_id || get().categoryIdByOrder(productData.type === 'ESPETO' ? 1 : productData.type === 'PORCAO' ? 3 : productData.type === 'BEBIDA' ? 4 : 5),
      description: productData.description ?? null,
      image_url: productData.image_url ?? null,
      available: productData.available ?? true,
      active: productData.active ?? true,
      tracks_stock: productData.tracks_stock ?? true,
      allows_doneness: productData.allows_doneness ?? (productData.sector === 'GRILL' && productData.type === 'ESPETO'),
      allows_notes: productData.allows_notes ?? true,
      is_cubas: productData.is_cubas ?? false,
      portions_per_cuba: productData.portions_per_cuba ?? 1,
      display_order: productData.display_order ?? 99,
      ...productData,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const updatedProducts = [newProduct, ...get().products];
    savePersistedProducts(updatedProducts);

    const resolvedOptions =
      typeof options === 'number'
        ? { initialShiftQuantity: options, shiftId: get().dailyPrepStock[0]?.shift_id }
        : options;

    // Se informado shiftId e quantidade inicial > 0, cria o registro de estoque do turno imediatamente
    if (resolvedOptions?.shiftId && resolvedOptions?.initialShiftQuantity && resolvedOptions.initialShiftQuantity > 0) {
      const initialQty = resolvedOptions.initialShiftQuantity;
      const cubas = newProduct.is_cubas ? Math.ceil(initialQty / (newProduct.portions_per_cuba || 15)) : 0;
      
      const prepRecord: DailyPrepStock = {
        id: generateId(),
        shift_id: resolvedOptions.shiftId,
        product_id: newProduct.id,
        cubas_count: cubas,
        portions_per_cuba: newProduct.portions_per_cuba || 1,
        initial_quantity: initialQty,
        current_quantity: initialQty,
        reserved_quantity: 0,
        consumed_quantity: 0,
        discarded_quantity: 0,
        adjusted_quantity: 0,
        last_counted_quantity: null,
        count_difference: null,
        is_exhausted: false,
        exhausted_at: null,
        exhausted_by: null,
        exhaust_reason: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        updated_by: resolvedOptions.userId || 'sistema',
        version: 1,
        product: newProduct,
      };

      const mov: StockMovement = {
        id: generateId(),
        shift_id: resolvedOptions.shiftId,
        product_id: newProduct.id,
        quantity: initialQty,
        movement_type: 'PRODUCAO',
        previous_balance: 0,
        new_balance: initialQty,
        order_id: null,
        order_item_id: null,
        reason: 'Cadastro de Produto - Adição Imediata ao Turno',
        user_id: resolvedOptions.userId || 'sistema',
        created_at: new Date().toISOString(),
        product_name: newProduct.name,
      };

      set({
        products: updatedProducts,
        dailyPrepStock: [prepRecord, ...get().dailyPrepStock],
        stockMovements: [mov, ...get().stockMovements],
      });
      void productSync.insert(newProduct).then((ok) => {
        if (ok) void launchShiftStockRow(resolvedOptions.shiftId!, newProduct, initialQty, resolvedOptions.userId || 'sistema');
      });
    } else {
      set({ products: updatedProducts });
      void productSync.insert(newProduct);
    }

    logger.info({
      context: 'StockStore',
      message: `Novo produto cadastrado: ${newProduct.name} (${newProduct.price}).`
    });

    return newProduct;
  },

  updateProduct: (id, updates) => {
    const updatedProducts = get().products.map((p) => {
      if (p.id !== id) return p;
      return { ...p, ...updates, updated_at: new Date().toISOString() };
    });
    savePersistedProducts(updatedProducts);

    // Também atualiza o objeto product em dailyPrepStock se existir
    const updatedDailyPrep = get().dailyPrepStock.map((s) => {
      if (s.product_id !== id) return s;
      const prod = updatedProducts.find((p) => p.id === id);
      return { ...s, product: prod };
    });

    set({ products: updatedProducts, dailyPrepStock: updatedDailyPrep });
    void productSync.update(id, updates);

    logger.info({
      context: 'StockStore',
      message: `Produto ${id} atualizado.`
    });
  },

  applyFlavors: (updates) => {
    const change = (p: Product): Product => { const u = updates.find((x) => x.id === p.id); return u ? { ...p, ...u } : p; };
    const products = get().products.map(change);
    savePersistedProducts(products);
    set({ products, dailyPrepStock: get().dailyPrepStock.map((s) => (s.product ? { ...s, product: change(s.product) } : s)) });
  },

  applyPrices: (prices) => {
    const withPrice = (p: Product): Product => (prices[p.id] === undefined ? p : { ...p, price: prices[p.id]! });
    const products = get().products.map(withPrice);
    savePersistedProducts(products);
    set({ products, dailyPrepStock: get().dailyPrepStock.map((s) => (s.product ? { ...s, product: withPrice(s.product) } : s)) });
  },

  deleteProduct: (id) => {
    const updatedProducts = get().products.filter((p) => p.id !== id);
    savePersistedProducts(updatedProducts);
    set({ products: updatedProducts });
    void productSync.remove(id).then(async (result) => {
      if (result !== 'deactivated') return;
      const { syncService } = await import('../lib/syncService');
      await syncService.hydrateAll();
    });

    logger.info({
      context: 'StockStore',
      message: `Produto ${id} removido do catálogo.`
    });
  },

  toggleProductActive: (id) => {
    const prod = get().products.find((p) => p.id === id);
    if (!prod) return;
    const newActive = !prod.active;
    get().updateProduct(id, { active: newActive });
  },

  resetProductsToDefault: () => {
    // Com banco real, restaurar o catálogo de exemplo apagaria o cardápio da loja
    if (isSupabaseConfigured) throw new Error('Restaurar o catálogo de exemplo só existe no modo demonstração.');
    savePersistedProducts(INITIAL_PRODUCTS);
    set({ products: INITIAL_PRODUCTS });
    logger.info({
      context: 'StockStore',
      message: 'Catálogo de produtos restaurado para os padrões iniciais.'
    });
  },

  initShiftStock: (shiftId, items, userId, disabledProductIds = []) => {
    const newDailyPrep: DailyPrepStock[] = [];
    const newMovements: StockMovement[] = [];
    const updatedProducts = [...get().products];
    const disabledSet = new Set(disabledProductIds);

    // 1. Processa itens com quantidade preparada informada
    items.forEach((item) => {
      const product = updatedProducts.find((p) => p.id === item.productId);
      if (!product) return;

      const cubas = item.cubasCount ?? 0;
      const portionsPerCuba = item.portionsPerCuba ?? product.portions_per_cuba ?? 1;
      
      // Cálculo de porções totais (ex: 3 cubas * 15 porções = 45 porções)
      let initialQty = 0;
      if (cubas > 0) {
        initialQty = Math.round(cubas * portionsPerCuba);
      } else {
        initialQty = item.quantity ?? 0;
      }

      if (initialQty > 0) {
        const prepRecord: DailyPrepStock = {
          id: generateId(),
          shift_id: shiftId,
          product_id: product.id,
          cubas_count: cubas,
          portions_per_cuba: portionsPerCuba,
          initial_quantity: initialQty,
          current_quantity: initialQty,
          reserved_quantity: 0,
          consumed_quantity: 0,
          discarded_quantity: 0,
          adjusted_quantity: 0,
          last_counted_quantity: null,
          count_difference: null,
          is_exhausted: false,
          exhausted_at: null,
          exhausted_by: null,
          exhaust_reason: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          updated_by: userId,
          version: 1,
          product: product,
        };

        newDailyPrep.push(prepRecord);

        // Movimentação auditável de PRODUÇÃO inicial (+80 picanhas / +45 arroz)
        newMovements.push({
          id: generateId(),
          shift_id: shiftId,
          product_id: product.id,
          quantity: initialQty,
          movement_type: 'PRODUCAO',
          previous_balance: 0,
          new_balance: initialQty,
          order_id: null,
          order_item_id: null,
          reason: 'Abertura de turno - Produção do dia (Mise en place)',
          user_id: userId,
          created_at: new Date().toISOString(),
          product_name: product.name,
        });

        // Garante que o produto está ativo e disponível
        // (só a tela: no banco quem grava é a abertura do turno, de uma vez, em useShiftStore)
        product.available = true;
      }
    });

    // 2. Processa produtos explicitamente desabilitados pelo operador
    disabledSet.forEach((productId) => {
      const product = updatedProducts.find((p) => p.id === productId);
      if (!product) return;

      product.available = false;

      const prepRecord: DailyPrepStock = {
        id: generateId(),
        shift_id: shiftId,
        product_id: product.id,
        cubas_count: 0,
        portions_per_cuba: product.portions_per_cuba || 1,
        initial_quantity: 0,
        current_quantity: 0,
        reserved_quantity: 0,
        consumed_quantity: 0,
        discarded_quantity: 0,
        adjusted_quantity: 0,
        last_counted_quantity: 0,
        count_difference: 0,
        is_exhausted: true,
        exhausted_at: new Date().toISOString(),
        exhausted_by: userId,
        exhaust_reason: 'Não disponível hoje (abertura do turno)',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        updated_by: userId,
        version: 1,
        product: product,
      };

      newDailyPrep.push(prepRecord);
      realtimeService.broadcastExhaustion(shiftId, product.id, true, 'Não disponível hoje (abertura do turno)');
    });

    // 3. Atualiza disponibilidade de combos ("X com acompanhamento")
    const riceProd = updatedProducts.find((p) => p.active && /^arroz(\b|$)/i.test(p.name.trim()));
    const isRiceDisabled = riceProd ? (!riceProd.available || disabledSet.has(riceProd.id)) : false;

    updatedProducts.filter(isComboProduct).forEach((combo) => {
      const baseName = combo.name.replace(/\s+com acompanhamento\s*$/i, '').trim().toLowerCase();
      const baseProd = updatedProducts.find((p) => p.id !== combo.id && p.name.trim().toLowerCase() === baseName);
      const isBaseDisabled = baseProd ? (!baseProd.available || disabledSet.has(baseProd.id)) : false;

      if (isRiceDisabled || isBaseDisabled) {
        combo.available = false;

        if (!newDailyPrep.some((s) => s.product_id === combo.id)) {
          newDailyPrep.push({
            id: generateId(),
            shift_id: shiftId,
            product_id: combo.id,
            cubas_count: 0,
            portions_per_cuba: 1,
            initial_quantity: 0,
            current_quantity: 0,
            reserved_quantity: 0,
            consumed_quantity: 0,
            discarded_quantity: 0,
            adjusted_quantity: 0,
            last_counted_quantity: 0,
            count_difference: 0,
            is_exhausted: true,
            exhausted_at: new Date().toISOString(),
            exhausted_by: userId,
            exhaust_reason: isBaseDisabled ? 'Sem espeto base no turno' : 'Sem arroz no turno',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            updated_by: userId,
            version: 1,
            product: combo,
          });
          realtimeService.broadcastExhaustion(shiftId, combo.id, true, isBaseDisabled ? 'Sem espeto base no turno' : 'Sem arroz no turno');
        }
      }
    });

    set({
      dailyPrepStock: newDailyPrep,
      stockMovements: [...newMovements, ...get().stockMovements],
      products: updatedProducts,
    });

    logger.info({
      context: 'StockStore',
      message: `Mise en place de turno inicializado com ${newDailyPrep.length} produtos preparados.`
    });
  },

  consumeStockAtomic: (shiftId, rawItems, userId, orderId) => {
    const dailyPrepList = [...get().dailyPrepStock];
    const updatedProducts = [...get().products];
    // Espeto "com acompanhamento" também baixa o espeto base e 1 arroz (igual ao banco, 00031)
    const totals = new Map<string, number>();
    for (const item of rawItems) {
      const prod = updatedProducts.find((p) => p.id === item.productId);
      const units = prod ? stockUnitIds(prod, updatedProducts) : [item.productId];
      for (const unitId of units) {
        const unit = updatedProducts.find((p) => p.id === unitId);
        if (unitId !== item.productId && (!unit?.tracks_stock || !dailyPrepList.some((s) => s.shift_id === shiftId && s.product_id === unitId))) continue;
        totals.set(unitId, (totals.get(unitId) ?? 0) + item.quantity);
      }
    }
    const items = [...totals].map(([productId, quantity]) => ({ productId, quantity }));
    const newMovements: StockMovement[] = [];

    // FASE 1: VALIDAÇÃO ATÔMICA (Todos ou nenhum)
    for (const item of items) {
      const prod = updatedProducts.find((p) => p.id === item.productId);
      if (!prod) {
        throw new Error(`Produto não cadastrado no sistema.`);
      }

      if (!prod.tracks_stock) continue; // Itens sem controle diário de salão

      const dailyStock = dailyPrepList.find(
        (s) => s.shift_id === shiftId && s.product_id === item.productId
      );

      if (!dailyStock) {
        throw new Error(`Produto "${prod.name}" não foi preparado para a produção deste turno.`);
      }

      if (dailyStock.is_exhausted) {
        throw new Error(`Produto "${prod.name}" está ESGOTADO.`);
      }

      if (dailyStock.current_quantity < item.quantity) {
        throw new Error(
          `Estoque insuficiente para "${prod.name}". Saldo disponível: ${dailyStock.current_quantity}, Solicitado: ${item.quantity}.`
        );
      }
    }

    // FASE 2: BAIXA ATÔMICA E REGISTRO AUDITÁVEL
    for (const item of items) {
      const prod = updatedProducts.find((p) => p.id === item.productId);
      if (!prod || !prod.tracks_stock) continue;

      const index = dailyPrepList.findIndex(
        (s) => s.shift_id === shiftId && s.product_id === item.productId
      );
      if (index === -1) continue;

      const dailyStock = dailyPrepList[index]!;
      const prevBalance = dailyStock.current_quantity;
      const newBalance = prevBalance - item.quantity;
      const willExhaust = newBalance === 0;

      dailyPrepList[index] = {
        ...dailyStock,
        current_quantity: newBalance,
        consumed_quantity: dailyStock.consumed_quantity + item.quantity,
        is_exhausted: willExhaust ? true : dailyStock.is_exhausted,
        exhausted_at: willExhaust ? new Date().toISOString() : dailyStock.exhausted_at,
        updated_at: new Date().toISOString(),
      };

      if (willExhaust) {
        prod.available = false;
      }

      newMovements.unshift({
        id: generateId(),
        shift_id: shiftId,
        product_id: prod.id,
        quantity: -item.quantity,
        movement_type: 'VENDA',
        previous_balance: prevBalance,
        new_balance: newBalance,
        order_id: orderId ?? null,
        order_item_id: null,
        reason: 'Venda de Comanda',
        user_id: userId,
        created_at: new Date().toISOString(),
        product_name: prod.name,
      });
    }

    // Saldo dos combos acompanha o menor saldo entre espeto e arroz
    dailyPrepList.forEach((stock, index) => {
      if (stock.shift_id !== shiftId) return;
      const prod = updatedProducts.find((p) => p.id === stock.product_id);
      if (!prod || !isComboProduct(prod)) return;
      const requiredUnitIds = stockUnitIds(prod, updatedProducts).slice(1);
      const parts = requiredUnitIds
        .map((id) => dailyPrepList.find((s) => s.shift_id === shiftId && s.product_id === id))
        .filter((s): s is DailyPrepStock => !!s);
      // Combo exige ambas as peças (espeto base e arroz) no turno
      if (parts.length < requiredUnitIds.length || requiredUnitIds.length < 2) {
        if (stock.current_quantity !== 0 || !stock.is_exhausted) {
          dailyPrepList[index] = { ...stock, current_quantity: 0, is_exhausted: true };
        }
        return;
      }
      const avail = Math.max(0, Math.min(...parts.map((s) => s.current_quantity)));
      if (avail !== stock.current_quantity) dailyPrepList[index] = { ...stock, current_quantity: avail, is_exhausted: avail <= 0 ? true : stock.is_exhausted };
    });

    set({
      dailyPrepStock: dailyPrepList,
      products: updatedProducts,
      stockMovements: [...newMovements, ...get().stockMovements],
    });
  },

  toggleExhaustProduct: (shiftId, productId, isExhausted, userId, reason, fromRemote = false) => {
    const dailyPrepList = [...get().dailyPrepStock];
    const updatedProducts = [...get().products];
    const prod = updatedProducts.find((p) => p.id === productId);

    const index = dailyPrepList.findIndex(
      (s) => s.shift_id === shiftId && s.product_id === productId
    );

    if (index !== -1) {
      dailyPrepList[index] = {
        ...dailyPrepList[index]!,
        is_exhausted: isExhausted,
        exhausted_at: isExhausted ? new Date().toISOString() : null,
        exhausted_by: isExhausted ? userId : null,
        exhaust_reason: reason ?? null,
        updated_at: new Date().toISOString(),
      };
    } else if (isExhausted && prod) {
      dailyPrepList.push({
        id: generateId(),
        shift_id: shiftId,
        product_id: productId,
        cubas_count: 0,
        portions_per_cuba: prod.portions_per_cuba || 1,
        initial_quantity: 0,
        current_quantity: 0,
        reserved_quantity: 0,
        consumed_quantity: 0,
        discarded_quantity: 0,
        adjusted_quantity: 0,
        last_counted_quantity: 0,
        count_difference: 0,
        is_exhausted: true,
        exhausted_at: new Date().toISOString(),
        exhausted_by: userId,
        exhaust_reason: reason ?? 'Não disponível hoje',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        updated_by: userId,
        version: 1,
        product: prod,
      });
    }

    if (prod) {
      prod.available = !isExhausted;
    }

    set({
      dailyPrepStock: dailyPrepList,
      products: updatedProducts,
    });

    // Evento recebido de outro aparelho: só aplica localmente (evita eco/loop)
    if (fromRemote) return;

    void callRpc('toggle_exhaustion', {
      p_shift_id: shiftId,
      p_product_id: productId,
      p_is_exhausted: isExhausted,
      p_reason: reason ?? null,
    }, 'StockStore');

    // Transmite via WebSocket em tempo real (< 100ms)
    realtimeService.broadcastExhaustion(shiftId, productId, isExhausted, reason);

    logger.info({
      context: 'StockStore',
      message: `Produto ${prod?.name ?? productId} marcado como ${isExhausted ? 'ESGOTADO' : 'DISPONÍVEL'} pelo usuário.`
    });
  },

  cancelOrderItemStockAtomic: (shiftId, productId, quantity, previousStatus, userId, orderItemId, reason) => {
    const dailyPrepList = [...get().dailyPrepStock];
    const updatedProducts = [...get().products];
    const prod = updatedProducts.find((p) => p.id === productId);
    const index = dailyPrepList.findIndex(
      (s) => s.shift_id === shiftId && s.product_id === productId
    );

    let returnedToStock = false;

    if (index !== -1 && prod && prod.tracks_stock) {
      const dailyStock = dailyPrepList[index]!;

      // REGRA CRÍTICA DE CANCELAMENTO:
      // Se RECEIVED (ainda não entrou na grelha/cozinha): DEVOLVE AO SALDO
      // Se IN_PREPARATION ou READY: NÃO DEVOLVE, VIRA PERDA / DESCARTE
      if (previousStatus === 'RECEIVED') {
        returnedToStock = true;
        const newBalance = dailyStock.current_quantity + quantity;

        dailyPrepList[index] = {
          ...dailyStock,
          current_quantity: newBalance,
          consumed_quantity: Math.max(0, dailyStock.consumed_quantity - quantity),
          is_exhausted: false, // Reativa se estiver zerado
          updated_at: new Date().toISOString(),
        };

        prod.available = true;

        const mov: StockMovement = {
          id: generateId(),
          shift_id: shiftId,
          product_id: productId,
          quantity: quantity,
          movement_type: 'CANCELAMENTO_RETORNO',
          previous_balance: dailyStock.current_quantity,
          new_balance: newBalance,
          order_id: null,
          order_item_id: orderItemId,
          reason: `Cancelamento antes do preparo: ${reason}`,
          user_id: userId,
          created_at: new Date().toISOString(),
          product_name: prod.name,
        };

        set({
          dailyPrepStock: dailyPrepList,
          products: updatedProducts,
          stockMovements: [mov, ...get().stockMovements],
        });
      } else {
        // Já estava na grelha ou pronto: vira PERDA
        dailyPrepList[index] = {
          ...dailyStock,
          discarded_quantity: dailyStock.discarded_quantity + quantity,
          updated_at: new Date().toISOString(),
        };

        const mov: StockMovement = {
          id: generateId(),
          shift_id: shiftId,
          product_id: productId,
          quantity: -quantity,
          movement_type: 'PERDA',
          previous_balance: dailyStock.current_quantity,
          new_balance: dailyStock.current_quantity, // Saldo comercializável não altera pois já foi consumido
          order_id: null,
          order_item_id: orderItemId,
          reason: `Perda/Descarte após preparo: ${reason}`,
          user_id: userId,
          created_at: new Date().toISOString(),
          product_name: prod.name,
        };

        set({
          dailyPrepStock: dailyPrepList,
          stockMovements: [mov, ...get().stockMovements],
        });
      }
    }

    return { returnedToStock };
  },

  adjustStockPhysicalCount: (shiftId, productId, physicalCount, userId, reason) => {
    if (physicalCount < 0) {
      throw new Error('Contagem física não pode ser negativa.');
    }

    const dailyPrepList = [...get().dailyPrepStock];
    const updatedProducts = [...get().products];
    const prod = updatedProducts.find((p) => p.id === productId);
    const index = dailyPrepList.findIndex(
      (s) => s.shift_id === shiftId && s.product_id === productId
    );

    if (index === -1) {
      throw new Error('Produto não cadastrado na produção deste turno.');
    }

    const stock = dailyPrepList[index]!;
    const diff = physicalCount - stock.current_quantity;

    dailyPrepList[index] = {
      ...stock,
      last_counted_quantity: physicalCount,
      count_difference: diff,
      adjusted_quantity: stock.adjusted_quantity + diff,
      current_quantity: physicalCount,
      is_exhausted: physicalCount === 0,
      updated_at: new Date().toISOString(),
    };

    if (prod) {
      prod.available = physicalCount > 0;
    }

    const mov: StockMovement = {
      id: generateId(),
      shift_id: shiftId,
      product_id: productId,
      quantity: diff,
      movement_type: 'AJUSTE',
      previous_balance: stock.current_quantity,
      new_balance: physicalCount,
      order_id: null,
      order_item_id: null,
      reason: `Contagem Física: ${reason}`,
      user_id: userId,
      created_at: new Date().toISOString(),
      product_name: prod?.name,
    };

    set({
      dailyPrepStock: dailyPrepList,
      products: updatedProducts,
      stockMovements: [mov, ...get().stockMovements],
    });

    void callRpc('adjust_stock', {
      p_shift_id: shiftId,
      p_product_id: productId,
      p_physical_count: physicalCount,
      p_reason: reason,
    }, 'StockStore');
  },

  setProductShiftQuantity: (shiftId, productId, quantity, userId, reason = 'Ajuste pelo cadastro de produtos') => {
    const qty = Math.max(0, Math.floor(quantity));
    const existing = get().dailyPrepStock.find((s) => s.shift_id === shiftId && s.product_id === productId);
    if (existing) {
      get().adjustStockPhysicalCount(shiftId, productId, qty, userId, reason);
      return;
    }

    const updatedProducts = get().products.map((p) => (p.id === productId ? { ...p, available: qty > 0 } : p));
    const prod = updatedProducts.find((p) => p.id === productId);
    if (!prod) return;

    const portions = prod.portions_per_cuba || 1;
    const cubas = prod.is_cubas ? Math.ceil(qty / portions) : 0;
    const prepRecord: DailyPrepStock = {
      id: generateId(),
      shift_id: shiftId,
      product_id: productId,
      cubas_count: cubas,
      portions_per_cuba: portions,
      initial_quantity: qty,
      current_quantity: qty,
      reserved_quantity: 0,
      consumed_quantity: 0,
      discarded_quantity: 0,
      adjusted_quantity: 0,
      last_counted_quantity: null,
      count_difference: null,
      is_exhausted: qty === 0,
      exhausted_at: qty === 0 ? new Date().toISOString() : null,
      exhausted_by: qty === 0 ? userId : null,
      exhaust_reason: qty === 0 ? reason : null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      updated_by: userId,
      version: 1,
      product: prod,
    };

    const mov: StockMovement = {
      id: generateId(),
      shift_id: shiftId,
      product_id: productId,
      quantity: qty,
      movement_type: 'AJUSTE',
      previous_balance: 0,
      new_balance: qty,
      order_id: null,
      order_item_id: null,
      reason,
      user_id: userId,
      created_at: new Date().toISOString(),
      product_name: prod.name,
    };

    savePersistedProducts(updatedProducts);
    set({
      products: updatedProducts,
      dailyPrepStock: [prepRecord, ...get().dailyPrepStock],
      stockMovements: [mov, ...get().stockMovements],
    });
    void launchShiftStockRow(shiftId, prod, qty, userId, reason);
  },

  getProductDailyStock: (productId: string) => {
    return get().dailyPrepStock.find((s) => s.product_id === productId);
  },

  applyRemoteStockChange: (stock: DailyPrepStock) => {
    const { dailyPrepStock, products } = get();
    const exists = dailyPrepStock.some(
      (s) => s.id === stock.id || (s.shift_id === stock.shift_id && s.product_id === stock.product_id)
    );

    let nextStock: DailyPrepStock[];
    if (exists) {
      nextStock = dailyPrepStock.map((s) =>
        s.id === stock.id || (s.shift_id === stock.shift_id && s.product_id === stock.product_id)
          ? { ...s, ...stock }
          : s
      );
    } else {
      nextStock = [...dailyPrepStock, stock];
    }

    // Atualiza disponibilidade no cardápio de produtos
    const updatedProducts = products.map((p) => {
      if (p.id === stock.product_id) {
        return {
          ...p,
          available: !stock.is_exhausted && stock.current_quantity > 0,
        };
      }
      return p;
    });

    set({ dailyPrepStock: nextStock, products: updatedProducts });
  },
}));
