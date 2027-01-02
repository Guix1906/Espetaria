import { resolvePizza } from '../lib/pizza';
import { resolveExtras } from '../lib/extras';
import { burgerOnlyProblem } from '../lib/burgerOnly';
import type { ExtraChoice, PizzaChoice } from '../types/domain';
import { useSettingsStore } from './useSettingsStore';
import { tableShortLabel } from '../lib/localTables';
import { create } from 'zustand';
import { RestaurantTable, Tab, Order, OrderItem, Payment } from '../types/domain';
import { MeatDoneness, OrderItemStatus, ProductionSector, PaymentMethod } from '../types/enums';
import { INITIAL_TABLES } from '../lib/mockData';
import { generateId } from '../lib/utils';
import { useStockStore } from './useStockStore';
import { realtimeService } from '../lib/realtime';
import { audioService } from '../lib/audio';
import { logger } from '../lib/logger';
import { usePrintStore } from './usePrintStore';
import { callRpc, useRemoteErrorStore } from '../lib/remote';
import { RETRIES, sendOrder } from '../lib/orderOutbox';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { computeTabTotals, fromCents, getServiceFeeRate, sumMoney, toCents } from '../lib/utils';
import { useAuthStore } from './useAuthStore';

/**
 * Decide se um evento remoto deve ser descartado por ser mais antigo que o
 * estado local. Usa o contador `version` (incrementado pelo banco a cada
 * UPDATE) em vez de relógios, que diferem entre aparelhos.
 */
function isStaleRemote(local: { version?: number } | undefined, remote: { version?: number }): boolean {
  if (!local || local.version == null || remote.version == null) return false;
  return local.version > remote.version;
}

/**
 * Status usado na baixa de estoque do cancelamento (mesma regra do banco):
 * pronto/entregue nunca volta; antes disso vale a escolha de quem cancela
 * e, sem escolha, só volta o que ainda não entrou em preparo.
 */
export function stockStatusForCancel(status: OrderItemStatus, returnStock?: boolean): OrderItemStatus {
  const notReady = status === 'RECEIVED' || status === 'IN_PREPARATION';
  const shouldReturn = notReady && (returnStock ?? status === 'RECEIVED');
  if (shouldReturn) return 'RECEIVED';
  return status === 'RECEIVED' ? 'IN_PREPARATION' : status;
}

/** Abertura de comanda a caminho do banco: o primeiro pedido espera por ela para não chegar antes. */
const pendingTabOpens = new Map<string, Promise<unknown>>();
/** Dados dessas aberturas: vão guardados junto do pedido, para o caso de o celular recarregar sem internet. */
const pendingTabArgs = new Map<string, Record<string, unknown>>();

/** Comanda aberta neste aparelho que ainda está a caminho do banco: a recarga não pode apagá-la. */
export function isTabOpening(tabId: string): boolean {
  return pendingTabOpens.has(tabId);
}
/** Pagamentos a caminho do banco: encerrar a conta espera por eles, senão o banco recusa por pagamento insuficiente. */
const pendingPayments = new Map<string, Promise<unknown>>();

/** O último pagamento desta comanda chegou no banco? (na demonstração, sempre) */
export async function paymentConfirmed(tabId: string): Promise<boolean> {
  const sending = pendingPayments.get(tabId);
  if (!isSupabaseConfigured || !sending) return true;
  return (await sending) != null;
}

/** Espera pagamentos e encerramentos de comanda ainda a caminho do banco (antes de fechar o turno). */
export async function waitPendingTabWrites(): Promise<void> {
  await Promise.allSettled([...pendingPayments.values()]);
}

interface OrderItemInput {
  productId: string;
  quantity: number;
  doneness?: MeatDoneness | null;
  notes?: string;
  /** Pizza montada: tamanho e sabores. */
  pizza?: PizzaChoice;
  /** Adicionais pagos escolhidos. */
  extras?: ExtraChoice[];
}

interface TableState {
  tables: RestaurantTable[];
  tabs: Tab[];
  orders: Order[];
  orderItems: OrderItem[];
  payments: Payment[];
  conflictWarning?: string;

  // Ações de Negócio
  openTab: (
    tableId: string,
    customerName: string,
    peopleCount: number,
    notes: string,
    userId: string,
    shiftId: string
  ) => Tab;
  /**
   * Comanda aberta da mesa para lançar pedido: a do aparelho; se ele não tiver, a do banco;
   * se a mesa estiver livre no banco, abre uma nova. Nunca deixa o garçom travado em "comanda não encontrada".
   */
  ensureOpenTab: (tableId: string, userId: string, shiftId: string, openIfMissing?: boolean) => Promise<Tab | null>;
  addOrderAtomic: (
    shiftId: string,
    tabId: string,
    items: OrderItemInput[],
    userId: string,
    notes?: string,
    /** Chamado se o banco não confirmar o pedido (ex.: para devolver os itens ao carrinho). */
    onRejected?: () => void
  ) => Order;
  /** returnStock: devolve ao estoque (só vale antes de ficar pronto). Sem valor, segue a regra padrão. */
  cancelOrderItemAtomic: (
    orderItemId: string,
    reason: string,
    userId: string,
    shiftId: string,
    returnStock?: boolean
  ) => void;
  /** Troca atômica de item: cancela o antigo (enviando cancelamento à produção) e lança o novo (enviando pedido à produção). */
  swapOrderItemAtomic: (
    oldItemId: string,
    newProductId: string,
    newQuantity: number,
    newDoneness: MeatDoneness | null,
    newNotes: string | null,
    userId: string,
    shiftId: string,
    returnStock?: boolean,
    pizza?: PizzaChoice
  ) => OrderItem;
  reprintTableProduction: (tableId: string, sector?: ProductionSector, reason?: string) => Promise<boolean>;
  reprintOrderItemProduction: (orderItemId: string, reason?: string) => Promise<boolean>;
  updateOrderItemStatus: (orderItemId: string, status: OrderItemStatus) => void;
  updateOrderSectorItemsStatus: (orderId: string, sector: ProductionSector, status: OrderItemStatus) => void;
  markDelivered: (orderItemId: string) => void;
  requestBill: (tableId: string, userId?: string) => void;
  /** Garçom recebeu do cliente: a mesa fica "Em fechamento" com o nome dele; só o caixa encerra. */
  markTabPaymentReceived: (tabId: string, method: PaymentMethod, amount: number | null, userId: string, notes?: string) => Promise<boolean>;
  /** Sanduba (029): recebeu tudo o que falta = encerra e libera a mesa. 'waiting' = a conta mudou e o caixa confere; null = não gravou. */
  receiveAndCloseTab: (tabId: string, method: PaymentMethod, amount: number, userId: string, notes?: string) => Promise<'closed' | 'waiting' | null>;
  undoTabPaymentReceived: (tabId: string, userId: string) => Promise<boolean>;
  updateTabBillAdjustments: (tabId: string, options: { includeServiceFee: boolean; discountAmount?: number }) => void;
  addPaymentAtomic: (shiftId: string, tabId: string, amount: number, method: PaymentMethod, receivedBy: string, notes?: string) => Payment;
  removePayment: (paymentId: string) => void;
  getTabPayments: (tabId: string) => Payment[];
  closeTabAtomic: (shiftId: string, tabId: string, userId: string) => { tab: Tab; payments: Payment[]; items: OrderItem[] };
  settleOpenTabsWithPix: (shiftId: string, userId: string) => Promise<{ closed: number; failed: string[] }>;
  quickCloseTabAtomic: (
    shiftId: string,
    tabId: string,
    amount: number,
    method: PaymentMethod,
    userId: string,
    notes?: string
  ) => { tab: Tab; payments: Payment[]; items: OrderItem[] };
  reopenTabAtomic: (tabId: string, userId: string, reason: string) => void;
  /** Anula a comanda inteira (lançamento de teste/engano): cancela itens, estorna pagamentos e libera a mesa. */
  voidTabAtomic: (tabId: string, reason: string, userId: string, returnStock?: boolean) => void;
  /** Sanduba (034): cancela todos os itens e a mesa continua aberta. */
  cancelTabItems: (tabId: string, reason: string, userId: string, returnStock?: boolean) => void;
  /** Garçom/Gerente transfere a comanda para outra mesa livre */
  transferTableAtomic: (tabId: string, targetTableId: string, userId: string) => void;
  /** Transfere apenas itens selecionados de uma comanda para outra mesa (livre ou ocupada). */
  transferItemsAtomic: (
    sourceTabId: string,
    targetTableId: string,
    items: { orderItemId: string; quantity: number }[],
    userId: string
  ) => Promise<void>;
  /** Garçom libera mesa aberta por engano: só comanda sem itens e sem pagamento (fica na auditoria). */
  releaseEmptyTab: (tabId: string, userId: string) => void;
  getTabByTableId: (tableId: string) => Tab | undefined;
  getTabOrderItems: (tabId: string) => OrderItem[];

  // Sincronização em Tempo Real (Multi-dispositivos)
  applyRemoteTableUpdate: (tableData: Partial<RestaurantTable> & { id: string; number?: number }) => void;
  applyRemoteTabChange: (eventType: 'INSERT' | 'UPDATE' | 'DELETE', tabData: Tab) => void;
  applyRemoteOrderChange: (eventType: 'INSERT' | 'UPDATE' | 'DELETE', orderData: Order) => void;
  applyRemoteOrderItemChange: (eventType: 'INSERT' | 'UPDATE' | 'DELETE', itemData: OrderItem) => void;
  applyRemotePaymentChange: (eventType: 'INSERT' | 'UPDATE' | 'DELETE', paymentData: Payment) => void;
}

export const useTableStore = create<TableState>((set, get) => ({
  // Com o banco, as mesas só aparecem quando chegam de lá: as 60 de exemplo, todas "livres", escondiam
  // as comandas abertas quando o PC da loja ficou sem internet (11/12). Exemplo só na demonstração.
  tables: isSupabaseConfigured ? [] : INITIAL_TABLES,
  tabs: [],
  orders: [],
  orderItems: [],
  payments: [],
  conflictWarning: undefined,

  openTab: (tableId, customerName, peopleCount, notes, userId, shiftId) => {
    const table = get().tables.find((t) => t.id === tableId || `table-${t.number}` === tableId);
    if (!table) throw new Error('Mesa não encontrada.');

    // Verifica se a mesa já tem comanda aberta
    const existingTab = get().tabs.find(
      (tab) => (tab.table_id === table.id || tab.table_id === `table-${table.number}`) && tab.status === 'OPEN'
    );
    if (existingTab) throw new Error(`A Mesa ${table.number} já possui uma comanda aberta.`);

    const now = new Date().toISOString();
    const newTab: Tab = {
      id: generateId(),
      shift_id: shiftId,
      table_id: tableId,
      customer_name: customerName || `Mesa ${table.number}`,
      people_count: Math.max(1, peopleCount || 1),
      status: 'OPEN',
      opened_by: userId,
      closed_by: null,
      subtotal: 0,
      service_fee: 0,
      service_fee_enabled: getServiceFeeRate() > 0,
      discount: 0,
      total: 0,
      notes: notes || null,
      opened_at: now,
      closed_at: null,
      updated_at: now,
      updated_by: userId,
      version: 1,
    };

    set({
      tabs: [newTab, ...get().tabs],
      tables: get().tables.map((t) =>
        t.id === table.id || t.number === table.number ? { ...t, status: 'OCUPADA', current_tab: newTab, updated_at: now } : t
      ),
    });

    const openArgs = {
      p_tab_id: newTab.id,
      p_shift_id: shiftId,
      p_table_id: tableId,
      p_customer_name: newTab.customer_name,
      p_people_count: newTab.people_count,
      p_notes: newTab.notes,
    };
    // Insiste tanto quanto o pedido que vem atrás dela (orderOutbox): com 3 tentativas a mesa caía antes da internet voltar
    const opening = callRpc('open_tab_atomic', openArgs, 'TableStore', RETRIES)
      .finally(() => { pendingTabOpens.delete(newTab.id); pendingTabArgs.delete(newTab.id); });
    pendingTabOpens.set(newTab.id, opening);
    pendingTabArgs.set(newTab.id, openArgs);

    logger.info({
      context: 'TableStore',
      message: `Comanda aberta na Mesa ${table.number} (${newTab.customer_name})`
    });

    return newTab;
  },

  ensureOpenTab: async (tableId, userId, shiftId, openIfMissing = true) => {
    const table = get().tables.find((t) => t.id === tableId || `table-${t.number}` === tableId);
    if (!table) throw new Error('Mesa não encontrada.');
    const isThisTable = (tab: Tab) => tab.status === 'OPEN' && (tab.table_id === table.id || tab.table_id === `table-${table.number}`);
    const local = get().tabs.find(isThisTable);
    if (local) return local;

    if (isSupabaseConfigured) {
      const { data, error } = await supabase.from('tabs').select('*').eq('table_id', table.id).eq('status', 'OPEN')
        .order('opened_at', { ascending: false }).limit(1).maybeSingle();
      if (!error && data) {
        const remote = { ...(data as Tab), subtotal: Number(data.subtotal), service_fee: Number(data.service_fee), discount: Number(data.discount), total: Number(data.total) } as Tab;
        // Outra busca pode ter trazido a comanda enquanto esta voltava
        const again = get().tabs.find(isThisTable);
        if (again) return again;
        set({
          tabs: [remote, ...get().tabs.filter((t) => t.id !== remote.id)],
          tables: get().tables.map((t) => (t.id === table.id ? { ...t, status: t.status === 'AGUARDANDO_CONTA' ? 'AGUARDANDO_CONTA' : 'OCUPADA', current_tab: remote } : t)),
        });
        logger.warn({ context: 'TableStore', message: `Comanda da Mesa ${table.number} recuperada do banco` });
        return remote;
      }
      if (error) throw new Error('Sem conexão para conferir a mesa. Confira a internet e tente de novo.');
    }

    if (!openIfMissing) return null;
    // Mesa livre no banco (a comanda foi encerrada ou liberada): abre outra para o pedido não se perder
    logger.warn({ context: 'TableStore', message: `Mesa ${table.number} sem comanda aberta: abrindo nova para lançar o pedido` });
    return get().openTab(table.id, `Mesa ${table.number}`, 1, '', userId, shiftId);
  },

  addOrderAtomic: (shiftId, tabId, items, userId, notes, onRejected) => {
    const tab = get().tabs.find(
      (t) => (t.id === tabId || t.table_id === tabId || `table-${t.table_id}` === tabId) && t.status === 'OPEN'
    );
    if (!tab) throw new Error('Comanda não encontrada ou já encerrada.');

    const table = get().tables.find((t) => t.id === tab.table_id || `table-${t.number}` === tab.table_id);
    if (!table) throw new Error('Mesa associada não encontrada.');

    const products = useStockStore.getState().products;

    // Prepara itens validados
    const itemsToConsume = items.map((i) => ({
      productId: i.productId,
      quantity: i.quantity,
    }));

    const now = new Date().toISOString();
    const orderId = generateId();

    const { pizza_sizes: pizzaSizes, menu_extras: menuExtras } = useSettingsStore.getState().settings;
    if (items.some((i) => i.pizza && !resolvePizza(i.pizza, products, pizzaSizes))) {
      throw new Error('Um tamanho ou sabor de pizza saiu do cardápio. Monte a pizza de novo.');
    }
    const productOf = (i: OrderItemInput) => {
      if (i.pizza) return resolvePizza(i.pizza, products, pizzaSizes);
      const base = products.find((p) => p.id === i.productId);
      return base ? resolveExtras(base, i.extras, menuExtras) : null;
    };
    if (items.some((i) => i.extras?.length && !productOf(i))) {
      throw new Error('Um adicional saiu do cardápio. Escolha os adicionais de novo.');
    }

    // Item que só sai com hambúrguer (Batata P do Sanduba): vale o que a mesa já pediu
    const byId = (ids: (string | null | undefined)[]) => ids.flatMap((id) => products.find((p) => p.id === id) ?? []);
    const { categories } = useStockStore.getState();
    const alone = burgerOnlyProblem(byId(items.map((i) => i.productId)), (id) => categories.find((c) => c.id === id)?.name,
      byId(get().getTabOrderItems(tab.id).filter((i) => i.status !== 'CANCELLED').map((i) => i.product_id)));
    if (alone) throw new Error(alone);

    // EXECUTA BAIXA ATÔMICA NO ESTOQUE (Se faltar 1 item, falha tudo e não cria pedido!)
    useStockStore.getState().consumeStockAtomic(shiftId, itemsToConsume, userId, orderId);

    // Cria os OrderItems
    let orderSubtotalCents = 0;
    const newItems: OrderItem[] = items.map((i) => {
      const prod = productOf(i)!;
      orderSubtotalCents += toCents(prod.price) * i.quantity;

      return {
        id: generateId(),
        order_id: orderId,
        shift_id: shiftId,
        product_id: prod.id,
        product_name: prod.name,
        unit_price: prod.price,
        quantity: i.quantity,
        doneness: i.doneness ?? null,
        notes: i.notes ?? null,
        sector: /suco|refresco|jarra/i.test(prod.name) ? 'KITCHEN' : prod.sector,
        // Espeto enviado já está "Na brasa": o churrasqueiro não precisa aceitar (igual ao banco)
        // Bebida da mesa (exceto sucos que exigem preparo): o garçom pega e leva na hora, já nasce entregue
        status: prod.sector === 'GRILL' ? 'IN_PREPARATION' : ((prod.sector === 'BAR' || prod.type === 'BEBIDA') && !/suco|refresco|jarra/i.test(prod.name)) ? 'DELIVERED' : 'RECEIVED',
        created_at: now,
        prepared_at: null,
        delivered_at: ((prod.sector === 'BAR' || prod.type === 'BEBIDA') && !/suco|refresco|jarra/i.test(prod.name)) ? now : null,
        updated_at: now,
        updated_by: userId,
        version: 1,
      };
    });

    const newOrder: Order = {
      id: orderId,
      shift_id: shiftId,
      tab_id: tabId,
      table_id: table.id,
      // Número provisório; o definitivo vem da sequência do banco (retorno da RPC)
      order_number: get().orders.reduce((max, o) => Math.max(max, o.order_number), 0) + 1,
      status: newItems.some((i) => i.status === 'IN_PREPARATION') ? 'IN_PREPARATION' : 'CONFIRMED',
      notes: notes ?? null,
      idempotency_key: generateId(),
      created_by: userId,
      created_at: now,
      updated_at: now,
      updated_by: userId,
      version: 1,
      items: newItems,
    };

    // Atualiza saldo da comanda
    const totals = computeTabTotals(
      fromCents(toCents(tab.subtotal) + orderSubtotalCents),
      Boolean(tab.service_fee_enabled) && getServiceFeeRate() > 0,
      tab.discount
    );

    const updatedTab: Tab = {
      ...tab,
      ...totals,
      updated_at: now,
      updated_by: userId,
      version: (tab.version || 0) + 1,
    };

    set({
      orders: [newOrder, ...get().orders],
      orderItems: [...newItems, ...get().orderItems],
      tabs: get().tabs.map((t) => (t.id === tab.id ? updatedTab : t)),
      tables: get().tables.map((t) =>
        t.id === table.id || t.number === table.number ? { ...t, status: 'OCUPADA', current_tab: updatedTab, updated_at: now } : t
      ),
    });

    // Transação única no banco: pedido + itens + baixa de estoque com lock + totais
    // Fica guardado no aparelho até o banco confirmar (orderOutbox): internet caindo ou tela recarregando não perde o pedido
    void sendOrder({
      id: orderId,
      tableId: table.id,
      label: tableShortLabel(table, tab.customer_name),
      at: Date.now(),
      open: pendingTabArgs.get(tab.id),
      cart: items.map((i) => ({ id: generateId(), product: productOf(i)!, quantity: i.quantity, doneness: i.doneness ?? null, notes: i.notes ?? null })),
      args: {
      p_order_id: newOrder.id,
      p_shift_id: shiftId,
      p_tab_id: tab.id,
      p_items: newItems.map((item, index) => ({
        id: item.id,
        product_id: item.product_id,
        quantity: item.quantity,
        doneness: item.doneness,
        notes: item.notes,
        pizza: items[index]!.pizza,
        extras: items[index]!.extras,
      })),
      p_idempotency_key: newOrder.idempotency_key,
      p_notes: newOrder.notes,
      },
    }, pendingTabOpens.get(tab.id)).then((result) => {
      if (!result && isSupabaseConfigured) {
        const reason = useRemoteErrorStore.getState().lastError;
        useRemoteErrorStore.setState({ lastError: `Pedido de ${tableShortLabel(table, tab.customer_name)} NÃO foi enviado. ${reason ?? ''} Os itens voltaram para o carrinho.` });
        onRejected?.();
        return;
      }
      if (result && result.order_number !== newOrder.order_number) {
        set({
          orders: get().orders.map((o) => (o.id === result.order_id ? { ...o, order_number: result.order_number } : o)),
        });
      }
    });

    // Transmite via WebSocket para o KDS da Churrasqueira e Cozinha
    const grillItems = newItems.filter((i) => i.sector === 'GRILL');
    if (grillItems.length > 0) {
      realtimeService.broadcastNewOrder({
        order_id: newOrder.id,
        tab_id: tabId,
        table_number: table.number,
        sector: 'GRILL',
        items: grillItems.map((i) => ({
          product_name: i.product_name,
          quantity: i.quantity,
          doneness: i.doneness,
          notes: i.notes,
        })),
      });
    }

    const kitchenItems = newItems.filter((i) => i.sector === 'KITCHEN');
    if (kitchenItems.length > 0) {
      realtimeService.broadcastNewOrder({
        order_id: newOrder.id,
        tab_id: tabId,
        table_number: table.number,
        sector: 'KITCHEN',
        items: kitchenItems.map((i) => ({
          product_name: i.product_name,
          quantity: i.quantity,
          doneness: null,
          notes: i.notes,
        })),
      });
    }

    const barItems = newItems.filter((i) => i.sector === 'BAR');
    if (barItems.length > 0) {
      realtimeService.broadcastNewOrder({
        order_id: newOrder.id,
        tab_id: tabId,
        table_number: table.number,
        sector: 'BAR',
        items: barItems.map((i) => ({
          product_name: i.product_name,
          quantity: i.quantity,
          doneness: null,
          notes: i.notes,
        })),
      });
    }

    // ENFILEIRA IMPRESSÃO AUTOMÁTICA SETORIZADA (Churrasqueira, Cozinha, Bar)
    const printStore = usePrintStore.getState();
    if (grillItems.length > 0) {
      printStore.enqueuePrintJob({
        order_id: newOrder.id,
        order_number: newOrder.order_number,
        sector: 'GRILL',
        origin: 'SALAO',
        table_number: table.number,
        customer_name: tab.customer_name || undefined,
        items: grillItems.map((i) => ({
          name: i.product_name,
          quantity: i.quantity,
          doneness: i.doneness,
          notes: i.notes,
        })),
      });
    }

    if (kitchenItems.length > 0) {
      printStore.enqueuePrintJob({
        order_id: newOrder.id,
        order_number: newOrder.order_number,
        sector: 'KITCHEN',
        origin: 'SALAO',
        table_number: table.number,
        customer_name: tab.customer_name || undefined,
        items: kitchenItems.map((i) => ({
          name: i.product_name,
          quantity: i.quantity,
          doneness: null,
          notes: i.notes,
        })),
      });
    }

    if (barItems.length > 0) {
      printStore.enqueuePrintJob({
        order_id: newOrder.id,
        order_number: newOrder.order_number,
        sector: 'BAR',
        origin: 'SALAO',
        table_number: table.number,
        customer_name: tab.customer_name || undefined,
        items: barItems.map((i) => ({
          name: i.product_name,
          quantity: i.quantity,
          doneness: null,
          notes: i.notes,
        })),
      });
    }

    logger.info({
      context: 'TableStore',
      message: `Pedido #${newOrder.order_number} lançado na Mesa ${table.number} com ${newItems.length} itens.`
    });

    return newOrder;
  },

  cancelOrderItemAtomic: (orderItemId, reason, userId, shiftId, returnStock) => {
    const currentRole = useAuthStore.getState().currentProfile?.role;
    if (currentRole === 'GARCOM') {
      throw new Error('Garçom não tem permissão para cancelar ou excluir itens da comanda.');
    }
    const item = get().orderItems.find((i) => i.id === orderItemId);
    if (!item) throw new Error('Item não encontrado.');
    if (item.status === 'CANCELLED') throw new Error('Item já cancelado.');

    const now = new Date().toISOString();

    // Executa cancelamento com regra condicional de devolução
    useStockStore
      .getState()
      .cancelOrderItemStockAtomic(
        shiftId,
        item.product_id,
        item.quantity,
        stockStatusForCancel(item.status, returnStock),
        userId,
        orderItemId,
        reason
      );

    const updatedItems = get().orderItems.map((i) =>
      i.id === orderItemId ? { ...i, status: 'CANCELLED' as const, updated_at: now, updated_by: userId, version: (i.version || 0) + 1 } : i
    );

    // Recalcula totais da comanda
    const order = get().orders.find((o) => o.id === item.order_id);
    void callRpc('cancel_order_item_atomic', { p_order_item_id: orderItemId, p_reason: reason, ...(returnStock === undefined ? {} : { p_return_stock: returnStock }) }, 'TableStore');

    if (order) {
      const tab = get().tabs.find((t) => t.id === order.tab_id);
      if (tab) {
        const deductionCents = toCents(item.unit_price) * item.quantity;
        const totals = computeTabTotals(
          fromCents(Math.max(0, toCents(tab.subtotal) - deductionCents)),
          Boolean(tab.service_fee_enabled) && getServiceFeeRate() > 0,
          tab.discount
        );

        set({
          orderItems: updatedItems,
          tabs: get().tabs.map((t) =>
            t.id === tab.id ? { ...t, ...totals, updated_at: now, updated_by: userId, version: (t.version || 0) + 1 } : t
          ),
        });
        return;
      }
    }

    set({ orderItems: updatedItems });
  },

  swapOrderItemAtomic: (oldItemId, newProductId, newQuantity, newDoneness, newNotes, userId, shiftId, returnStock, pizza) => {
    const oldItem = get().orderItems.find((i) => i.id === oldItemId);
    if (!oldItem) throw new Error('Item não encontrado.');
    if (oldItem.status === 'CANCELLED') throw new Error('Item já cancelado.');
    if (oldItem.status === 'DELIVERED') throw new Error('Item já entregue à mesa não pode ser trocado.');

    const order = get().orders.find((o) => o.id === oldItem.order_id);
    if (!order) throw new Error('Pedido vinculado não encontrado.');

    const tab = get().tabs.find((t) => t.id === order.tab_id && t.status === 'OPEN');
    if (!tab) throw new Error('Comanda não encontrada ou encerrada.');

    const table = get().tables.find((t) => t.id === tab.table_id);
    if (!table) throw new Error('Mesa não encontrada.');

    const products = useStockStore.getState().products;
    const newProduct = pizza ? resolvePizza(pizza, products, useSettingsStore.getState().settings.pizza_sizes) : products.find((p) => p.id === newProductId);
    if (!newProduct) throw new Error(pizza ? 'Um tamanho ou sabor de pizza saiu do cardápio. Monte a pizza de novo.' : 'Novo produto não encontrado.');
    if (newProduct.active === false) throw new Error('Novo produto está indisponível.');

    const now = new Date().toISOString();
    const newItemId = generateId();

    // 1. Devolve estoque do item antigo
    useStockStore
      .getState()
      .cancelOrderItemStockAtomic(
        shiftId,
        oldItem.product_id,
        oldItem.quantity,
        stockStatusForCancel(oldItem.status, returnStock ?? true),
        userId,
        oldItemId,
        `Troca por ${newProduct.name}`
      );

    // 2. Dá baixa do novo produto no estoque
    useStockStore
      .getState()
      .consumeStockAtomic(shiftId, [{ productId: newProductId, quantity: newQuantity }], userId, order.id);

    // 3. Cria novo pedido e novo OrderItem para o item substituto
    const newSector: ProductionSector = /suco|refresco|jarra/i.test(newProduct.name) ? 'KITCHEN' : newProduct.sector;
    const newOrderId = generateId();
    const newOrderNumber = get().orders.reduce((max, o) => Math.max(max, o.order_number), 0) + 1;

    const newOrder: Order = {
      id: newOrderId,
      shift_id: shiftId,
      tab_id: tab.id,
      table_id: table.id,
      order_number: newOrderNumber,
      status: newSector === 'GRILL' ? 'IN_PREPARATION' : 'CONFIRMED',
      notes: `Troca de item (${oldItem.product_name} -> ${newProduct.name})`,
      idempotency_key: generateId(),
      created_by: userId,
      created_at: now,
      updated_at: now,
      updated_by: userId,
      version: 1,
      items: [],
    };

    const newItem: OrderItem = {
      id: newItemId,
      order_id: newOrderId,
      shift_id: shiftId,
      product_id: newProduct.id,
      product_name: newProduct.name,
      unit_price: newProduct.price,
      quantity: newQuantity,
      doneness: newDoneness ?? null,
      notes: newNotes ?? null,
      sector: newSector,
      status: newSector === 'GRILL' ? 'IN_PREPARATION' : ((newSector === 'BAR' || newProduct.type === 'BEBIDA') && !/suco|refresco|jarra/i.test(newProduct.name)) ? 'DELIVERED' : 'RECEIVED',
      created_at: now,
      prepared_at: null,
      delivered_at: ((newSector === 'BAR' || newProduct.type === 'BEBIDA') && !/suco|refresco|jarra/i.test(newProduct.name)) ? now : null,
      updated_at: now,
      updated_by: userId,
      version: 1,
    };
    newOrder.items = [newItem];

    // 4. Marca o antigo como CANCELLED
    const updatedOldItem: OrderItem = {
      ...oldItem,
      status: 'CANCELLED',
      updated_at: now,
      updated_by: userId,
      version: (oldItem.version || 0) + 1,
    };

    const updatedItems = get().orderItems.map((i) =>
      i.id === oldItemId ? updatedOldItem : i
    ).concat(newItem);

    // 5. Recalcula totais da comanda
    const oldDeductionCents = toCents(oldItem.unit_price) * oldItem.quantity;
    const newAdditionCents = toCents(newProduct.price) * newQuantity;
    const newSubtotalCents = Math.max(0, toCents(tab.subtotal) - oldDeductionCents + newAdditionCents);
    const totals = computeTabTotals(fromCents(newSubtotalCents), Boolean(tab.service_fee_enabled) && getServiceFeeRate() > 0, tab.discount);

    set({
      orders: [newOrder, ...get().orders],
      orderItems: updatedItems,
      tabs: get().tabs.map((t) => (t.id === tab.id ? { ...t, ...totals, updated_at: now, updated_by: userId, version: (t.version || 0) + 1 } : t)),
    });

    // 6. Enfileira impressões no modo local/demo
    const printStore = usePrintStore.getState();
    // Envia cancelamento para a produção do item antigo com ID único para não colidir
    if (oldItem.sector === 'GRILL' || oldItem.sector === 'KITCHEN') {
      printStore.enqueuePrintJob({
        order_id: generateId(),
        order_number: order.order_number,
        sector: oldItem.sector,
        origin: 'SALAO',
        table_number: table.number,
        customer_name: tab.customer_name || undefined,
        items: [{
          name: `[CANCELADO] ${oldItem.product_name}`,
          quantity: oldItem.quantity,
          doneness: oldItem.doneness,
          notes: `Cancelado para troca por ${newProduct.name}`,
        }],
      });
    }

    // Envia novo pedido para a produção do novo item
    if (newSector === 'GRILL') {
      printStore.enqueuePrintJob({
        order_id: newOrderId,
        order_number: newOrderNumber,
        sector: 'GRILL',
        origin: 'SALAO',
        table_number: table.number,
        customer_name: tab.customer_name || undefined,
        items: [{
          name: newItem.product_name,
          quantity: newItem.quantity,
          doneness: newItem.doneness,
          notes: newItem.notes,
        }],
      });
    }
    if (newSector === 'KITCHEN' || (newSector === 'GRILL' && (newProduct.name.match(/acompanhamento/i) || (newItem.notes && newItem.notes.match(/(?:arroz|bai[aã]o|pur[eê]|vinagrete|farofa|salada|mandioca|batata|fritas)/i))))) {
      printStore.enqueuePrintJob({
        order_id: newOrderId,
        order_number: newOrderNumber,
        sector: 'KITCHEN',
        origin: 'SALAO',
        table_number: table.number,
        customer_name: tab.customer_name || undefined,
        items: [{
          name: newItem.product_name,
          quantity: newItem.quantity,
          doneness: null,
          notes: newItem.notes,
        }],
      });
    }

    // 7. Chamada remota ao banco
    void callRpc('swap_order_item_atomic', {
      p_order_item_id: oldItemId,
      p_new_product_id: newProductId,
      p_new_quantity: newQuantity,
      p_new_doneness: newDoneness,
      p_new_notes: newNotes,
      p_new_item_id: newItemId,
      p_return_stock: returnStock ?? true,
      p_reason: `Troca por ${newProduct.name}`,
      ...(pizza && { p_pizza: pizza }),
    }, 'TableStore');

    logger.info({
      context: 'TableStore',
      message: `Item ${oldItem.product_name} trocado por ${newProduct.name} na Mesa ${table.number}.`
    });

    return newItem;
  },

  reprintTableProduction: async (tableId, sector, reason) => {
    return usePrintStore.getState().reprintTableProduction(tableId, sector, reason);
  },

  reprintOrderItemProduction: async (orderItemId, reason = 'Reimpressão solicitada pelo operador') => {
    const item = get().orderItems.find((i) => i.id === orderItemId);
    if (!item) throw new Error('Item não encontrado.');
    const order = get().orders.find((o) => o.id === item.order_id);
    const table = order ? get().tables.find((t) => t.id === order.table_id) : undefined;
    const tab = order ? get().tabs.find((t) => t.id === order.tab_id) : undefined;

    const sector: ProductionSector = /suco|refresco|jarra/i.test(item.product_name) ? 'KITCHEN' : item.sector;
    if (sector !== 'GRILL' && sector !== 'KITCHEN') {
      return false;
    }

    const printStore = usePrintStore.getState();

    if (!isSupabaseConfigured) {
      const existingJob = printStore.jobs.find((j) => j.order_id === item.order_id && j.sector === sector);
      if (existingJob) {
        printStore.reprintJob(existingJob.id, reason);
        return true;
      }
      printStore.enqueuePrintJob({
        order_id: item.order_id,
        order_number: order?.order_number || 0,
        sector,
        origin: 'SALAO',
        table_number: table?.number,
        customer_name: tab?.customer_name || undefined,
        items: [{
          name: item.product_name,
          quantity: item.quantity,
          doneness: item.doneness,
          notes: item.notes,
        }],
      });
      return true;
    }

    const existingJob = printStore.jobs.find((j) => j.order_id === item.order_id && j.sector === sector);
    if (existingJob) {
      printStore.reprintJob(existingJob.id, reason);
      return true;
    }

    if (table) {
      return await printStore.reprintTableProduction(table.id, sector, reason);
    }
    return false;
  },

  updateOrderItemStatus: (orderItemId, status) => {
    const item = get().orderItems.find((i) => i.id === orderItemId);
    if (!item) return;

    const now = new Date().toISOString();
    const updatedItem: OrderItem = {
      ...item,
      status,
      prepared_at: status === 'READY' ? now : item.prepared_at,
      delivered_at: status === 'DELIVERED' ? now : item.delivered_at,
      updated_at: now,
      updated_by: item.updated_by,
      version: (item.version || 0) + 1,
    };

    const newOrderItems = get().orderItems.map((i) => (i.id === orderItemId ? updatedItem : i));

    // Recalcula status do pedido pai
    const order = get().orders.find((o) => o.id === item.order_id);
    let newOrders = get().orders;
    if (order) {
      const siblings = newOrderItems.filter((i) => i.order_id === order.id && i.status !== 'CANCELLED');
      let newOrderStatus = order.status;
      if (siblings.length > 0) {
        const allDelivered = siblings.every((i) => i.status === 'DELIVERED');
        const allReadyOrDelivered = siblings.every((i) => i.status === 'READY' || i.status === 'DELIVERED');
        const anyInPrep = siblings.some((i) => i.status === 'IN_PREPARATION' || i.status === 'READY');

        if (allDelivered) {
          newOrderStatus = 'DELIVERED';
        } else if (allReadyOrDelivered) {
          newOrderStatus = 'READY';
        } else if (anyInPrep) {
          newOrderStatus = 'IN_PREPARATION';
        }
      }
      newOrders = get().orders.map((o) => (o.id === order.id ? { ...o, status: newOrderStatus } : o));
    }

    set({
      orderItems: newOrderItems,
      orders: newOrders,
    });

    // Controle otimista de concorrência: o banco recusa se a versão mudou em outro aparelho
    void callRpc('update_order_item_status', {
      p_order_item_id: orderItemId,
      p_status: status,
      p_expected_version: item.version || null,
    }, 'TableStore');

    if (status === 'READY') {
      const table = get().tables.find((t) => t.id === order?.table_id);
      const tableNum = table ? table.number : 0;
      realtimeService.broadcastOrderReady({
        order_id: item.order_id,
        order_item_id: item.id,
        table_number: tableNum,
        product_name: item.product_name,
        quantity: item.quantity,
        sector: item.sector,
        timestamp: now,
      });
      audioService.playOrderReadySound();

      logger.info({
        context: 'TableStore',
        message: `Item #${item.id} (${item.product_name}) marcado como PRONTO para Mesa ${tableNum}.`,
      });
    }
  },

  updateOrderSectorItemsStatus: (orderId, sector, status) => {
    const targetItems = get().orderItems.filter(
      (i) => i.order_id === orderId && i.sector === sector && i.status !== 'CANCELLED' && i.status !== 'DELIVERED'
    );
    targetItems.forEach((item) => {
      get().updateOrderItemStatus(item.id, status);
    });
  },

  markDelivered: (orderItemId) => {
    get().updateOrderItemStatus(orderItemId, 'DELIVERED');
  },

  requestBill: (tableId, userId) => {
    const table = get().tables.find((t) => t.id === tableId);
    if (!table) return;

    const now = new Date().toISOString();
    const who = userId ?? useAuthStore.getState().currentProfile?.id ?? null;

    set({
      tables: get().tables.map((t) =>
        t.id === tableId ? { ...t, status: 'AGUARDANDO_CONTA' as const, updated_at: now, updated_by: table.updated_by, version: (t.version || 0) + 1 } : t
      ),
      // Quem pediu a conta (00078); o banco grava o mesmo ao confirmar
      tabs: get().tabs.map((tab) =>
        (tab.table_id === tableId || tab.table_id === `table-${table.number}`) && tab.status === 'OPEN'
          ? { ...tab, bill_requested_by: who, bill_requested_at: now }
          : tab
      ),
    });

    void callRpc('request_bill', { p_table_id: tableId }, 'TableStore');

    logger.info({
      context: 'TableStore',
      message: `Mesa ${table.number} solicitou a conta ao caixa.`,
    });
  },

  markTabPaymentReceived: async (tabId, method, amount, userId, notes) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status !== 'OPEN') throw new Error('Esta comanda já foi encerrada pelo caixa.');
    const value = fromCents(toCents(amount ?? tab.total));
    if (value <= 0) throw new Error('O valor recebido deve ser maior que zero.');

    const now = new Date().toISOString();
    const cleanNotes = notes?.trim() || null;
    // Versão não sobe aqui: o banco devolve a versão certa pelo canal e a tela fica igual
    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? {
        ...t,
        payment_received_by: userId,
        payment_received_at: now,
        payment_received_method: method,
        payment_received_amount: value,
        payment_received_notes: cleanNotes,
        updated_at: now,
      } : t)),
      tables: get().tables.map((t) => (t.id === tab.table_id ? { ...t, status: 'AGUARDANDO_CONTA' as const, updated_at: now } : t)),
    });

    const result = await callRpc('mark_tab_payment_received', {
      p_tab_id: tabId,
      p_method: method,
      p_amount: value,
      p_notes: cleanNotes,
    }, 'TableStore');
    logger.info({ context: 'TableStore', message: `Garçom marcou pagamento recebido na comanda ${tabId}: R$ ${value.toFixed(2)} (${method}).` });
    // Demonstração (sem banco) não tem resposta: vale o que ficou na tela
    return !isSupabaseConfigured || result !== null;
  },

  receiveAndCloseTab: async (tabId, method, amount, userId, notes) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status !== 'OPEN') throw new Error('Esta comanda já foi encerrada.');
    const value = fromCents(toCents(amount));
    if (value <= 0) throw new Error('O valor recebido deve ser maior que zero.');
    const cleanNotes = notes?.trim() || null;
    if (!isSupabaseConfigured) {
      const now = new Date().toISOString();
      set({ tabs: get().tabs.map((t) => (t.id === tabId ? { ...t, payment_received_by: userId, payment_received_at: now, payment_received_method: method, payment_received_amount: value, payment_received_notes: cleanNotes } : t)) });
      get().quickCloseTabAtomic(tab.shift_id, tabId, value, method, userId, cleanNotes ?? undefined);
      return 'closed';
    }

    // Dinheiro: a mesa só sai da tela depois que o banco confirmou (sem atualização otimista)
    const result = await callRpc<Partial<Tab> & { duplicate?: boolean }>('mark_tab_payment_received', {
      p_tab_id: tabId, p_method: method, p_amount: value, p_notes: cleanNotes,
    }, 'TableStore');
    if (!result) return null;
    const closed = result.duplicate === true || result.status === 'CLOSED';
    const now = new Date().toISOString();
    const { duplicate: _duplicate, ...row } = result;
    const orderIds = new Set(get().orders.filter((o) => o.tab_id === tabId).map((o) => o.id));
    // As versões certas chegam pelo canal; aqui só o que a tela precisa agora
    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? { ...t, ...row, status: closed ? 'CLOSED' as const : t.status } : t)),
      tables: get().tables.map((t) => (t.id === tab.table_id ? { ...t, status: closed ? 'LIVRE' as const : 'AGUARDANDO_CONTA' as const, current_tab: closed ? undefined : t.current_tab, updated_at: now } : t)),
      ...(closed ? {
        orders: get().orders.map((o) => (o.tab_id === tabId && o.status !== 'CANCELLED' ? { ...o, status: 'CLOSED' as const } : o)),
        orderItems: get().orderItems.map((i) => (orderIds.has(i.order_id) && i.status !== 'CANCELLED' ? { ...i, status: 'DELIVERED' as const, delivered_at: i.delivered_at ?? now } : i)),
      } : {}),
    });
    return closed ? 'closed' : 'waiting';
  },

  undoTabPaymentReceived: async (tabId, userId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab || !tab.payment_received_by) return true;
    if (tab.status !== 'OPEN') throw new Error('Esta comanda já foi encerrada pelo caixa.');
    const role = useAuthStore.getState().currentProfile.role;
    if (tab.payment_received_by !== userId && !['MASTER', 'GERENTE', 'CAIXA'].includes(role)) {
      throw new Error('Só quem marcou o recebimento, o caixa ou a gerência pode desfazer.');
    }
    const now = new Date().toISOString();
    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? {
        ...t,
        payment_received_by: null,
        payment_received_at: null,
        payment_received_method: null,
        payment_received_amount: null,
        payment_received_notes: null,
        updated_at: now,
      } : t)),
    });
    const result = await callRpc('undo_tab_payment_received', { p_tab_id: tabId }, 'TableStore');
    return !isSupabaseConfigured || result !== null;
  },

  updateTabBillAdjustments: (tabId, options) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');

    const now = new Date().toISOString();
    const { service_fee: serviceFee, discount, total } = computeTabTotals(
      tab.subtotal,
      options.includeServiceFee,
      options.discountAmount ?? tab.discount
    );

    const updatedTab: Tab = {
      ...tab,
      service_fee: serviceFee,
      service_fee_enabled: options.includeServiceFee,
      discount,
      total,
      updated_at: now,
      updated_by: tab.updated_by,
      version: (tab.version || 0) + 1,
    };

    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? updatedTab : t)),
    });

    void callRpc('update_tab_adjustments', {
      p_tab_id: tabId,
      p_service_fee_enabled: options.includeServiceFee,
      p_discount: discount,
    }, 'TableStore');

    logger.info({
      context: 'TableStore',
      message: `Ajuste de conta na comanda ${tabId}: Serviço 10% = ${options.includeServiceFee ? 'SIM' : 'NÃO'}, Desconto = R$ ${discount.toFixed(2)}, Novo Total = R$ ${total.toFixed(2)}.`,
    });
  },

  addPaymentAtomic: (shiftId, tabId, amount, method, receivedBy, notes) => {
    if (amount <= 0) throw new Error('O valor do pagamento deve ser maior que zero.');

    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status === 'CLOSED') throw new Error('Comanda já encerrada.');

    const now = new Date().toISOString();
    const newPayment: Payment = {
      id: generateId(),
      shift_id: shiftId,
      tab_id: tabId,
      amount: fromCents(toCents(amount)),
      method,
      status: 'PAID',
      external_reference: null,
      notes: notes ?? null,
      received_by: receivedBy,
      paid_at: now,
    };

    // Sem aumentar a versão: o banco não muda a comanda ao pagar, e a versão local maior faria
    // este aparelho ignorar o que outro garçom lançar depois (conta dividida com total velho)
    const updatedTab: Tab = {
      ...tab,
      updated_at: now,
      updated_by: receivedBy,
    };

    set({
      payments: [...get().payments, newPayment],
      tabs: get().tabs.map((t) => (t.id === tabId ? updatedTab : t)),
    });

    const paying: Promise<unknown> = Promise.resolve(pendingPayments.get(tabId)).then(() => callRpc('add_payment_atomic', {
      p_payment_id: newPayment.id,
      p_tab_id: tabId,
      p_amount: newPayment.amount,
      p_method: method,
      p_notes: newPayment.notes,
    }, 'TableStore')).then((result) => {
      // Banco não confirmou: a tela não pode mostrar como pago
      if (result == null && isSupabaseConfigured) set({ payments: get().payments.filter((p) => p.id !== newPayment.id) });
      return result;
    }).finally(() => {
      if (pendingPayments.get(tabId) === paying) pendingPayments.delete(tabId);
    });
    pendingPayments.set(tabId, paying);

    logger.info({
      context: 'TableStore',
      message: `Pagamento de R$ ${amount.toFixed(2)} (${method}) registrado na comanda ${tabId}.`,
    });

    return newPayment;
  },

  removePayment: (paymentId) => {
    const payment = get().payments.find((p) => p.id === paymentId);
    if (!payment) return;

    const tab = get().tabs.find((t) => t.id === payment.tab_id);
    if (tab && tab.status === 'CLOSED') {
      throw new Error('Não é possível remover pagamento de uma comanda já fechada.');
    }

    set({
      payments: get().payments.filter((p) => p.id !== paymentId),
    });

    void callRpc('cancel_payment', { p_payment_id: paymentId, p_reason: 'Removido pelo caixa' }, 'TableStore');

    logger.info({
      context: 'TableStore',
      message: `Pagamento #${paymentId} de R$ ${payment.amount.toFixed(2)} removido.`,
    });
  },

  getTabPayments: (tabId) => {
    return get().payments.filter((p) => p.tab_id === tabId && p.status === 'PAID');
  },

  closeTabAtomic: (_shiftId, tabId, userId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status === 'CLOSED') throw new Error('Esta comanda já foi encerrada anteriormente.');

    const tabPayments = get().payments.filter((p) => p.tab_id === tabId && p.status === 'PAID');
    const totalPaid = sumMoney(tabPayments.map((p) => p.amount));

    // Validação estrita em centavos: total pago deve ser maior ou igual ao total devido
    if (toCents(totalPaid) < toCents(tab.total)) {
      const missing = fromCents(toCents(tab.total) - toCents(totalPaid));
      throw new Error(
        `Pagamento insuficiente. Total devido: R$ ${tab.total.toFixed(2)}, Total pago: R$ ${totalPaid.toFixed(2)}. Faltam R$ ${missing.toFixed(2)}.`
      );
    }

    const now = new Date().toISOString();
    const updatedTab: Tab = {
      ...tab,
      status: 'CLOSED',
      closed_by: userId,
      closed_at: now,
      updated_at: now,
      updated_by: userId,
      version: (tab.version || 0) + 1,
    };

    // Atualiza comanda, desocupa mesa e fecha pedidos da comanda
    const table = get().tables.find((t) => t.id === tab.table_id);
    const updatedTables = get().tables.map((t) =>
      t.id === tab.table_id ? { ...t, status: 'LIVRE' as const, current_tab: undefined, updated_at: now, updated_by: t.updated_by, version: (t.version || 0) + 1 } : t
    );

    const tabOrderIds = new Set(get().orders.filter((o) => o.tab_id === tabId).map((o) => o.id));
    const updatedOrderItems = get().orderItems.map((i) =>
      tabOrderIds.has(i.order_id) && i.status !== 'CANCELLED'
        ? { ...i, status: 'DELIVERED' as const, delivered_at: i.delivered_at ?? now, updated_at: now }
        : i
    );

    const updatedOrders = get().orders.map((o) =>
      o.tab_id === tabId ? { ...o, status: 'CLOSED' as const, updated_at: now, updated_by: userId, version: (o.version || 0) + 1 } : o
    );

    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? updatedTab : t)),
      tables: updatedTables,
      orders: updatedOrders,
      orderItems: updatedOrderItems,
    });

    const closing: Promise<unknown> = Promise.resolve(pendingPayments.get(tabId)).then(() => callRpc('close_tab_atomic', { p_tab_id: tabId }, 'TableStore'));
    pendingPayments.set(tabId, closing);
    void closing.finally(() => { if (pendingPayments.get(tabId) === closing) pendingPayments.delete(tabId); });

    const items = get().getTabOrderItems(tabId);

    logger.info({
      context: 'TableStore',
      message: `Comanda da Mesa ${table?.number ?? '??'} encerrada com sucesso pelo Caixa. Total: R$ ${tab.total.toFixed(2)}, Pago: R$ ${totalPaid.toFixed(2)}.`,
    });

    return {
      tab: updatedTab,
      payments: tabPayments,
      items,
    };
  },

  settleOpenTabsWithPix: async (shiftId, userId) => {
    // Fechamento do turno (pedido do dono, 03/12): o que faltar em cada comanda aberta
    // entra como PIX e a comanda é encerrada, para o caixa fechar sem cobrar uma a uma.
    const open = get().tabs.filter((t) => t.shift_id === shiftId && t.status === 'OPEN');
    const failed: string[] = [];
    for (const tab of open) {
      try {
        const paid = sumMoney(get().payments.filter((p) => p.tab_id === tab.id && p.status === 'PAID').map((p) => p.amount));
        const missing = fromCents(toCents(tab.total) - toCents(paid));
        if (missing > 0) get().addPaymentAtomic(shiftId, tab.id, missing, 'PIX', userId, 'Fechamento automático do turno');
        get().closeTabAtomic(shiftId, tab.id, userId);
      } catch {
        failed.push(tab.id);
      }
    }
    await Promise.allSettled(open.map((t) => pendingPayments.get(t.id)));
    return { closed: open.length - failed.length, failed };
  },

  quickCloseTabAtomic: (shiftId, tabId, amount, method, userId, notes) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status === 'CLOSED') throw new Error('Esta comanda já foi encerrada anteriormente.');

    const now = new Date().toISOString();
    const paymentId = generateId();
    const validAmount = fromCents(toCents(amount));

    const newPayment: Payment = {
      id: paymentId,
      shift_id: shiftId,
      tab_id: tabId,
      amount: validAmount,
      method,
      status: 'PAID',
      external_reference: null,
      notes: notes ?? null,
      received_by: userId,
      paid_at: now,
    };

    const existingPayments = get().payments.filter((p) => p.tab_id === tabId && p.status === 'PAID');
    const allPayments = validAmount > 0 ? [...existingPayments, newPayment] : existingPayments;
    const totalPaid = sumMoney(allPayments.map((p) => p.amount));

    // Validação em centavos: total pago deve cobrir o total devido
    if (toCents(totalPaid) < toCents(tab.total)) {
      const missing = fromCents(toCents(tab.total) - toCents(totalPaid));
      throw new Error(
        `Pagamento insuficiente. Total devido: R$ ${tab.total.toFixed(2)}, Total pago: R$ ${totalPaid.toFixed(2)}. Faltam R$ ${missing.toFixed(2)}.`
      );
    }

    const updatedTab: Tab = {
      ...tab,
      status: 'CLOSED',
      closed_by: userId,
      closed_at: now,
      updated_at: now,
      updated_by: userId,
      version: (tab.version || 0) + 1,
    };

    const table = get().tables.find((t) => t.id === tab.table_id);
    const updatedTables = get().tables.map((t) =>
      t.id === tab.table_id ? { ...t, status: 'LIVRE' as const, current_tab: undefined, updated_at: now, updated_by: t.updated_by, version: (t.version || 0) + 1 } : t
    );

    const tabOrderIds = new Set(get().orders.filter((o) => o.tab_id === tabId).map((o) => o.id));
    const updatedOrderItems = get().orderItems.map((i) =>
      tabOrderIds.has(i.order_id) && i.status !== 'CANCELLED'
        ? { ...i, status: 'DELIVERED' as const, delivered_at: i.delivered_at ?? now, updated_at: now }
        : i
    );

    const updatedOrders = get().orders.map((o) =>
      o.tab_id === tabId ? { ...o, status: 'CLOSED' as const, updated_at: now, updated_by: userId, version: (o.version || 0) + 1 } : o
    );

    set({
      payments: validAmount > 0 ? [...get().payments, newPayment] : get().payments,
      tabs: get().tabs.map((t) => (t.id === tabId ? updatedTab : t)),
      tables: updatedTables,
      orders: updatedOrders,
      orderItems: updatedOrderItems,
    });

    // Chamada RPC atômica única: insere pagamento e fecha a comanda na mesma transação no PostgreSQL
    void callRpc('close_tab_with_payment', {
      p_payment_id: paymentId,
      p_tab_id: tabId,
      p_amount: validAmount,
      p_method: method,
      p_notes: notes ?? null,
    }, 'TableStore');

    const items = get().getTabOrderItems(tabId);

    logger.info({
      context: 'TableStore',
      message: `Comanda da Mesa ${table?.number ?? '??'} quitada e encerrada via RPC atômico. Total: R$ ${tab.total.toFixed(2)}, Pago: R$ ${totalPaid.toFixed(2)} (${method}).`,
    });

    return {
      tab: updatedTab,
      payments: allPayments,
      items,
    };
  },

  reopenTabAtomic: (tabId, userId, reason) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status !== 'CLOSED') throw new Error('Apenas comandas fechadas podem ser reabertas.');
    if (!reason.trim()) throw new Error('Informe o motivo da reabertura.');
    const role = useAuthStore.getState().currentProfile.role;
    if (role !== 'MASTER' && role !== 'GERENTE') {
      throw new Error('Somente gerência pode reabrir comandas.');
    }
    if (get().tabs.some((t) => t.table_id === tab.table_id && t.status === 'OPEN')) {
      throw new Error('A mesa já possui outra comanda aberta.');
    }

    const now = new Date().toISOString();
    const updatedTab: Tab = {
      ...tab,
      status: 'OPEN',
      closed_by: null,
      closed_at: null,
      updated_at: now,
      updated_by: userId,
      version: (tab.version || 0) + 1,
    };

    const table = get().tables.find((t) => t.id === tab.table_id);
    const updatedTables = get().tables.map((t) =>
      t.id === tab.table_id ? { ...t, status: 'OCUPADA' as const, current_tab: updatedTab } : t
    );

    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? updatedTab : t)),
      tables: updatedTables,
    });

    void callRpc('reopen_tab_atomic', { p_tab_id: tabId, p_reason: reason }, 'TableStore');

    logger.warn({
      context: 'TableStore',
      message: `Comanda da Mesa ${table?.number} reaberta por ${userId}. Motivo: ${reason}`,
    });
  },

  releaseEmptyTab: (tabId, userId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status !== 'OPEN') throw new Error('Esta comanda já foi encerrada.');
    const orderIds = new Set(get().orders.filter((o) => o.tab_id === tabId).map((o) => o.id));
    if (get().orderItems.some((i) => orderIds.has(i.order_id) && i.status !== 'CANCELLED')) throw new Error('A mesa já tem pedido lançado. Peça ao gerente para anular a comanda.');
    if (get().payments.some((p) => p.tab_id === tabId && p.status === 'PAID')) throw new Error('A mesa já tem pagamento registrado. Peça ao caixa para resolver.');
    const now = new Date().toISOString();
    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? { ...t, status: 'CANCELLED' as const, subtotal: 0, service_fee: 0, discount: 0, total: 0, closed_at: now, closed_by: userId, updated_at: now } : t)),
      tables: get().tables.map((t) => (t.id === tab.table_id ? { ...t, status: 'LIVRE' as const, current_tab: undefined, updated_at: now } : t)),
    });
    void callRpc('release_empty_tab', { p_tab_id: tabId }, 'TableStore');
    logger.info({ context: 'TableStore', message: `Comanda ${tabId} liberada (mesa aberta por engano).` });
  },

  voidTabAtomic: (tabId, reason, userId, returnStock) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status !== 'OPEN') throw new Error('Só é possível anular comanda aberta.');
    if (!reason.trim()) throw new Error('Informe o motivo da anulação.');
    const now = new Date().toISOString();
    const orderIds = new Set(get().orders.filter((o) => o.tab_id === tabId).map((o) => o.id));
    const items = get().orderItems.filter((i) => orderIds.has(i.order_id) && i.status !== 'CANCELLED');

    // Demonstração: devolve ao estoque o que não foi preparado (no banco a RPC faz isso)
    if (!isSupabaseConfigured) {
      items.forEach((i) => {
        try {
          useStockStore.getState().cancelOrderItemStockAtomic(tab.shift_id, i.product_id, i.quantity, stockStatusForCancel(i.status, returnStock), userId, i.id, `Comanda anulada: ${reason}`);
        } catch { /* item sem controle de estoque */ }
      });
    }

    set({
      orderItems: get().orderItems.map((i) => (orderIds.has(i.order_id) && i.status !== 'CANCELLED' ? { ...i, status: 'CANCELLED' as const, updated_at: now } : i)),
      orders: get().orders.map((o) => (orderIds.has(o.id) ? { ...o, status: 'CANCELLED' as const, updated_at: now } : o)),
      payments: get().payments.map((p) => (p.tab_id === tabId && p.status === 'PAID' ? { ...p, status: 'CANCELLED' as const } : p)),
      tabs: get().tabs.map((t) => (t.id === tabId ? { ...t, status: 'CANCELLED' as const, subtotal: 0, service_fee: 0, discount: 0, total: 0, closed_at: now, closed_by: userId, updated_at: now } : t)),
      tables: get().tables.map((t) => (t.id === tab.table_id ? { ...t, status: 'LIVRE' as const, current_tab: undefined, updated_at: now } : t)),
    });

    void callRpc('void_tab_atomic', { p_tab_id: tabId, p_reason: reason, ...(returnStock === undefined ? {} : { p_return_stock: returnStock }) }, 'TableStore');

    logger.info({ context: 'TableStore', message: `Comanda ${tabId} anulada (${items.length} itens). Motivo: ${reason}` });
  },

  cancelTabItems: (tabId, reason, userId, returnStock) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('Comanda não encontrada.');
    if (tab.status !== 'OPEN') throw new Error('Esta mesa já foi encerrada.');
    if (get().payments.some((p) => p.tab_id === tabId && p.status === 'PAID')) throw new Error('Esta mesa já tem pagamento. Cancele liberando a mesa.');
    const now = new Date().toISOString();
    const orderIds = new Set(get().orders.filter((o) => o.tab_id === tabId).map((o) => o.id));
    const items = get().orderItems.filter((i) => orderIds.has(i.order_id) && i.status !== 'CANCELLED');
    if (!isSupabaseConfigured) {
      items.forEach((i) => {
        try { useStockStore.getState().cancelOrderItemStockAtomic(tab.shift_id, i.product_id, i.quantity, stockStatusForCancel(i.status, returnStock), userId, i.id, reason); } catch { /* item sem controle de estoque */ }
      });
    }
    set({
      orderItems: get().orderItems.map((i) => (orderIds.has(i.order_id) && i.status !== 'CANCELLED' ? { ...i, status: 'CANCELLED' as const, updated_at: now } : i)),
      tabs: get().tabs.map((t) => (t.id === tabId ? { ...t, subtotal: 0, service_fee: 0, discount: 0, total: 0, bill_requested_by: null, bill_requested_at: null, updated_at: now } : t)),
      tables: get().tables.map((t) => (t.id === tab.table_id && t.status === 'AGUARDANDO_CONTA' ? { ...t, status: 'OCUPADA' as const, updated_at: now } : t)),
    });
    void callRpc('cancel_tab_items', { p_tab_id: tabId, p_reason: reason, ...(returnStock === undefined ? {} : { p_return_stock: returnStock }) }, 'TableStore');
    logger.info({ context: 'TableStore', message: `Pedidos da comanda ${tabId} cancelados (${items.length} itens). Motivo: ${reason}` });
  },

  transferTableAtomic: (tabId, targetTableId, userId) => {
    const tab = get().tabs.find((t) => t.id === tabId && t.status === 'OPEN');
    if (!tab) throw new Error('Comanda não encontrada ou já encerrada.');

    const sourceTable = get().tables.find((t) => t.id === tab.table_id);
    const targetTable = get().tables.find((t) => t.id === targetTableId);
    if (!targetTable) throw new Error('Mesa de destino não encontrada.');
    if (sourceTable && sourceTable.id === targetTable.id) throw new Error('A comanda já está nesta mesa.');

    const existingTab = get().tabs.find((t) => t.table_id === targetTableId && t.status === 'OPEN');
    if (existingTab) throw new Error(`A Mesa ${targetTable.number} já está ocupada.`);

    const now = new Date().toISOString();
    const targetStatus = sourceTable?.status === 'AGUARDANDO_CONTA' ? 'AGUARDANDO_CONTA' : 'OCUPADA';

    const updatedTab: Tab = {
      ...tab,
      table_id: targetTableId,
      updated_at: now,
      updated_by: userId,
      version: (tab.version || 1) + 1,
    };

    set({
      tabs: get().tabs.map((t) => (t.id === tabId ? updatedTab : t)),
      orders: get().orders.map((o) => (o.tab_id === tabId ? { ...o, table_id: targetTableId, updated_at: now } : o)),
      tables: get().tables.map((tbl) => {
        if (tbl.id === tab.table_id) {
          return { ...tbl, status: 'LIVRE' as const, current_tab: undefined, updated_at: now };
        }
        if (tbl.id === targetTableId) {
          return { ...tbl, status: targetStatus, current_tab: updatedTab, updated_at: now };
        }
        return tbl;
      }),
    });

    void callRpc('transfer_table_atomic', { p_tab_id: tabId, p_target_table_id: targetTableId }, 'TableStore');

    logger.info({
      context: 'TableStore',
      message: `Comanda ${tabId} transferida da Mesa ${sourceTable?.number ?? '?'} para a Mesa ${targetTable.number}`,
    });
  },

  transferItemsAtomic: async (sourceTabId, targetTableId, items, userId) => {
    const valid = items.filter((i) => i.quantity > 0);
    if (!valid.length) throw new Error('Selecione pelo menos um item para transferir.');
    const sourceTab = get().tabs.find((t) => t.id === sourceTabId && t.status === 'OPEN');
    if (!sourceTab) throw new Error('Comanda de origem não encontrada ou já encerrada.');
    if (sourceTab.table_id === targetTableId) throw new Error('Escolha uma mesa diferente da atual.');

    if (isSupabaseConfigured) {
      const { error } = await supabase.rpc('transfer_items_atomic', {
        p_source_tab_id: sourceTabId,
        p_target_table_id: targetTableId,
        p_items: valid.map((i) => ({ order_item_id: i.orderItemId, quantity: i.quantity })),
      });
      if (error) {
        if (/function.*transfer_items_atomic.*does not exist/i.test(error.message)) {
          throw new Error('Para transferir itens separados, execute primeiro o script SQL de atualização do Sanduba do Del no Supabase.');
        }
        throw new Error(error.message);
      }
      const { syncService } = await import('../lib/syncService');
      await syncService.hydrateAll();
      return;
    }

    // Modo demonstração local: move ou divide as linhas selecionadas
    const now = new Date().toISOString();
    const targetTable = get().tables.find((t) => t.id === targetTableId);
    if (!targetTable) throw new Error('Mesa de destino não encontrada.');
    let targetTab = get().tabs.find((t) => t.table_id === targetTableId && t.status === 'OPEN');
    let nextTabs = [...get().tabs];
    let nextTables = [...get().tables];
    if (!targetTab) {
      targetTab = {
        id: generateId(),
        shift_id: sourceTab.shift_id,
        table_id: targetTableId,
        customer_name: `Mesa ${targetTable.number}`,
        people_count: 1,
        status: 'OPEN',
        opened_by: userId,
        closed_by: null,
        subtotal: 0,
        service_fee: 0,
        service_fee_enabled: sourceTab.service_fee_enabled ?? true,
        discount: 0,
        total: 0,
        notes: null,
        opened_at: now,
        closed_at: null,
        updated_at: now,
        updated_by: userId,
        version: 1,
      };
      nextTabs.push(targetTab);
      nextTables = nextTables.map((t) => (t.id === targetTableId ? { ...t, status: 'OCUPADA' as const, current_tab: targetTab, updated_at: now } : t));
    }

    const destOrder: Order = {
      id: generateId(),
      shift_id: sourceTab.shift_id,
      tab_id: targetTab.id,
      table_id: targetTableId,
      order_number: (get().orders.reduce((m, o) => Math.max(m, o.order_number || 0), 0) || 0) + 1,
      status: 'CONFIRMED',
      notes: 'Itens transferidos de outra mesa',
      idempotency_key: null,
      created_by: userId,
      created_at: now,
      updated_at: now,
      updated_by: userId,
      version: 1,
    };
    const nextOrders = [...get().orders, destOrder];
    const moveMap = new Map(valid.map((v) => [v.orderItemId, v.quantity]));
    const nextItems: OrderItem[] = [];
    for (const item of get().orderItems) {
      const moveQty = moveMap.get(item.id);
      if (!moveQty) {
        nextItems.push(item);
        continue;
      }
      const clamped = Math.min(item.quantity, moveQty);
      if (clamped >= item.quantity) {
        nextItems.push({ ...item, order_id: destOrder.id, updated_at: now, updated_by: userId });
      } else {
        nextItems.push({ ...item, quantity: item.quantity - clamped, updated_at: now, updated_by: userId });
        nextItems.push({ ...item, id: generateId(), order_id: destOrder.id, quantity: clamped, updated_at: now, updated_by: userId });
      }
    }

    const recalcTab = (tab: Tab): Tab => {
      const orderIds = new Set(nextOrders.filter((o) => o.tab_id === tab.id).map((o) => o.id));
      const sub = sumMoney(nextItems.filter((i) => orderIds.has(i.order_id) && i.status !== 'CANCELLED').map((i) => fromCents(toCents(i.unit_price) * i.quantity)));
      const totals = computeTabTotals(sub, tab.service_fee_enabled ?? tab.service_fee > 0, tab.discount);
      return { ...tab, ...totals, updated_at: now, version: (tab.version || 1) + 1 };
    };
    nextTabs = nextTabs.map((t) => (t.id === sourceTab.id || t.id === targetTab!.id ? recalcTab(t) : t));
    set({ tabs: nextTabs, orders: nextOrders, orderItems: nextItems, tables: nextTables });
  },

  getTabByTableId: (tableId) => {
    return get().tabs.find((t) => t.table_id === tableId && t.status === 'OPEN');
  },

  getTabOrderItems: (tabId) => {
    const tabOrders = get().orders.filter((o) => o.tab_id === tabId);
    const orderIds = new Set(tabOrders.map((o) => o.id));
    return get().orderItems.filter((i) => orderIds.has(i.order_id));
  },

  // Sincronização em Tempo Real (Multi-dispositivos)
  applyRemoteTableUpdate: (tableData) => {
    const localTable = get().tables.find((t) => t.id === tableData.id || (tableData.number !== undefined && t.number === tableData.number));
    if (localTable) {
      if (isStaleRemote(localTable, tableData)) {
        const tableNumber = tableData.number ?? localTable.number;
        logger.warn({
          context: 'TableStore',
          message: `Conflito detectado ao atualizar Mesa ${tableNumber}. Alteração local é mais recente; mantendo estado local.`,
        });
        set({ conflictWarning: `Conflito na Mesa ${tableNumber}: sua alteração foi mantida.` });
        return;
      }
    }

    const updatedTableId = tableData.id;
    let newOrders = get().orders;
    let newOrderItems = get().orderItems;
    if (tableData.status === 'LIVRE') {
      const targetTable = localTable || get().tables.find((t) => t.id === updatedTableId);
      if (targetTable) {
        // Comanda ainda aberta foi só trocada de mesa: os espetos dela continuam na brasa nos outros aparelhos
        const openTabIds = new Set(get().tabs.filter((t) => t.status === 'OPEN').map((t) => t.id));
        const isFinished = (o: Order) => o.table_id === targetTable.id && !openTabIds.has(o.tab_id);
        const tableOrderIds = new Set(newOrders.filter(isFinished).map((o) => o.id));
        newOrders = newOrders.map((o) => (isFinished(o) && o.status !== 'CANCELLED' ? { ...o, status: 'CLOSED' as const } : o));
        newOrderItems = newOrderItems.map((i) =>
          tableOrderIds.has(i.order_id) && i.status !== 'CANCELLED'
            ? { ...i, status: 'DELIVERED' as const }
            : i
        );
      }
    }

    const currentTabs = get().tabs;
    const isLivre = tableData.status === 'LIVRE';

    set({
      tables: get().tables.map((t) => {
        if (t.id === tableData.id || (tableData.number !== undefined && t.number === tableData.number)) {
          const matchingTab = isLivre
            ? undefined
            : currentTabs.find((tb) => tb.status === 'OPEN' && (tb.table_id === t.id || tb.table_id === `table-${t.number}`));
          return {
            ...t,
            ...tableData,
            status: isLivre ? ('LIVRE' as const) : (matchingTab ? (tableData.status === 'AGUARDANDO_CONTA' ? ('AGUARDANDO_CONTA' as const) : ('OCUPADA' as const)) : (tableData.status ?? t.status)),
            current_tab: matchingTab,
          };
        }
        return t;
      }),
      orders: newOrders,
      orderItems: newOrderItems,
    });
  },

  applyRemoteTabChange: (eventType, tabData) => {
    const { tabs, tables } = get();
    if (eventType === 'DELETE') {
      set({
        tabs: tabs.filter((t) => t.id !== tabData.id),
        tables: tables.map((t) =>
          t.id === tabData.table_id || `table-${t.number}` === tabData.table_id || t.current_tab?.id === tabData.id
            ? { ...t, status: 'LIVRE' as const, current_tab: undefined }
            : t
        ),
      });
      return;
    }

    const normalizedTab: Tab = {
      ...tabData,
      subtotal: Number(tabData.subtotal || 0),
      service_fee: Number(tabData.service_fee || 0),
      discount: Number(tabData.discount || 0),
      total: Number(tabData.total || 0),
      people_count: Number(tabData.people_count || 1),
    };

    const localTab = tabs.find((t) => t.id === normalizedTab.id);
    if (isStaleRemote(localTab, normalizedTab)) {
      const table = tables.find((t) => t.id === normalizedTab.table_id || `table-${t.number}` === normalizedTab.table_id || t.current_tab?.id === normalizedTab.id);
      const tableNumber = table?.number ?? '?';
      logger.warn({
        context: 'TableStore',
        message: `Conflito detectado na Comanda da Mesa ${tableNumber}. Alteração local é mais recente; mantendo estado local.`,
      });
      set({ conflictWarning: `Conflito na Comanda da Mesa ${tableNumber}: sua alteração foi mantida.` });
      return;
    }

    const existingIndex = tabs.findIndex((t) => t.id === normalizedTab.id);
    let newTabs: Tab[];
    if (existingIndex >= 0) {
      newTabs = tabs.map((t) => (t.id === normalizedTab.id ? { ...t, ...normalizedTab } : t));
    } else {
      newTabs = [normalizedTab, ...tabs];
    }

    const newTables = tables.map((t) => {
      if (t.id === normalizedTab.table_id || `table-${t.number}` === normalizedTab.table_id) {
        if (normalizedTab.status === 'CLOSED' || normalizedTab.status === 'CANCELLED') {
          return { ...t, status: 'LIVRE' as const, current_tab: undefined };
        }
        return {
          ...t,
          status: t.status === 'AGUARDANDO_CONTA' ? ('AGUARDANDO_CONTA' as const) : ('OCUPADA' as const),
          current_tab: normalizedTab,
        };
      }
      return t;
    });

    let newOrders = get().orders;
    let newOrderItems = get().orderItems;
    if (normalizedTab.status === 'CLOSED') {
      const tabOrderIds = new Set(newOrders.filter((o) => o.tab_id === normalizedTab.id).map((o) => o.id));
      newOrders = newOrders.map((o) => (o.tab_id === normalizedTab.id ? { ...o, status: 'CLOSED' as const } : o));
      newOrderItems = newOrderItems.map((i) =>
        tabOrderIds.has(i.order_id) && i.status !== 'CANCELLED'
          ? { ...i, status: 'DELIVERED' as const }
          : i
      );
    } else if (normalizedTab.status === 'CANCELLED') {
      const tabOrderIds = new Set(newOrders.filter((o) => o.tab_id === normalizedTab.id).map((o) => o.id));
      newOrders = newOrders.map((o) => (o.tab_id === normalizedTab.id ? { ...o, status: 'CANCELLED' as const } : o));
      newOrderItems = newOrderItems.map((i) =>
        tabOrderIds.has(i.order_id) ? { ...i, status: 'CANCELLED' as const } : i
      );
    }

    set({ tabs: newTabs, tables: newTables, orders: newOrders, orderItems: newOrderItems });
  },

  applyRemoteOrderChange: (eventType, orderData) => {
    const { orders } = get();
    if (eventType === 'DELETE') {
      set({ orders: orders.filter((o) => o.id !== orderData.id) });
      return;
    }

    const localOrder = orders.find((o) => o.id === orderData.id);
    {
      if (isStaleRemote(localOrder, orderData)) {
        logger.warn({
          context: 'TableStore',
          message: `Conflito detectado no Pedido #${orderData.order_number}. Alteração local é mais recente; mantendo estado local.`,
        });
        set({ conflictWarning: `Conflito no Pedido #${orderData.order_number}: sua alteração foi mantida.` });
        return;
      }
    }

    const exists = orders.some((o) => o.id === orderData.id);
    let newOrderItems = get().orderItems;
    if (orderData.status === 'CLOSED') {
      newOrderItems = newOrderItems.map((i) =>
        i.order_id === orderData.id && i.status !== 'CANCELLED'
          ? { ...i, status: 'DELIVERED' as const }
          : i
      );
    } else if (orderData.status === 'CANCELLED') {
      newOrderItems = newOrderItems.map((i) =>
        i.order_id === orderData.id ? { ...i, status: 'CANCELLED' as const } : i
      );
    }

    if (exists) {
      set({
        orders: orders.map((o) => (o.id === orderData.id ? { ...o, ...orderData } : o)),
        orderItems: newOrderItems,
      });
    } else {
      set({
        orders: [orderData, ...orders],
        orderItems: newOrderItems,
      });
    }
  },

  applyRemoteOrderItemChange: (eventType, itemData) => {
    const { orderItems, orders } = get();
    if (eventType === 'DELETE') {
      set({ orderItems: orderItems.filter((i) => i.id !== itemData.id) });
      return;
    }

    const normalizedItem: OrderItem = {
      ...itemData,
      unit_price: Number(itemData.unit_price || 0),
      quantity: Number(itemData.quantity || 1),
    };

    const localItem = orderItems.find((i) => i.id === normalizedItem.id);
    if (isStaleRemote(localItem, normalizedItem)) {
      const order = orders.find((o) => o.id === normalizedItem.order_id);
      const orderNumber = order?.order_number ?? '?';
      logger.warn({
        context: 'TableStore',
        message: `Conflito detectado no Item do Pedido #${orderNumber}. Alteração local é mais recente; mantendo estado local.`,
      });
      set({ conflictWarning: `Conflito no Item do Pedido #${orderNumber}: sua alteração foi mantida.` });
      return;
    }

    const exists = orderItems.some((i) => i.id === normalizedItem.id);
    let newItems: OrderItem[];
    if (exists) {
      newItems = orderItems.map((i) => (i.id === normalizedItem.id ? { ...i, ...normalizedItem } : i));
    } else {
      newItems = [normalizedItem, ...orderItems];
    }

    const order = orders.find((o) => o.id === itemData.order_id);
    let newOrders = orders;
    if (order) {
      const siblings = newItems.filter((i) => i.order_id === order.id && i.status !== 'CANCELLED');
      if (siblings.length > 0) {
        let newOrderStatus = order.status;
        if (siblings.every((i) => i.status === 'DELIVERED')) {
          newOrderStatus = 'DELIVERED';
        } else if (siblings.every((i) => i.status === 'READY' || i.status === 'DELIVERED')) {
          newOrderStatus = 'READY';
        } else if (siblings.some((i) => i.status === 'IN_PREPARATION' || i.status === 'READY')) {
          newOrderStatus = 'IN_PREPARATION';
        } else if (siblings.some((i) => i.status === 'RECEIVED')) {
          newOrderStatus = 'CONFIRMED';
        }

        if (newOrderStatus !== order.status) {
          newOrders = orders.map((o) => (o.id === order.id ? { ...o, status: newOrderStatus } : o));
        }
      }
    }

    set({ orderItems: newItems, orders: newOrders });
  },

  applyRemotePaymentChange: (eventType, paymentData) => {
    const others = get().payments.filter((p) => p.id !== paymentData.id);
    // Pagamentos cancelados/estornados saem da lista local
    if (eventType === 'DELETE' || paymentData.status !== 'PAID') {
      set({ payments: others });
      return;
    }
    set({ payments: [...others, { ...paymentData, amount: Number(paymentData.amount) }] });
  },
}));
