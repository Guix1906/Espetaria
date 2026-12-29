import { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured , DB_SCHEMA } from './supabase';
import { logger } from './logger';
import { audioService } from './audio';
import { useTableStore, isTabOpening } from '../stores/useTableStore';
import { useShiftStore } from '../stores/useShiftStore';
import { useStockStore } from '../stores/useStockStore';
import { useAuthStore } from '../stores/useAuthStore';
import { usePrintStore } from '../stores/usePrintStore';
import { useDeliveryStore } from '../stores/useDeliveryStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useConnectionStore } from '../stores/useConnectionStore';
import { useCartStore } from '../stores/useCartStore';
import { isOrderPending, replayOutbox } from './orderOutbox';
import type { RestaurantTable, Tab, Order, OrderItem, DailyPrepStock, Shift, Payment, Product, WhatsAppMessage, Category, PrinterStatusRecord } from '../types/domain';

/** Lista grande de ids não cabe numa URL só: busca em partes e junta (também evita o limite de 1000 linhas). */
async function selectInChunks<T>(table: string, column: string, ids: string[]): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  const results = await Promise.all(chunks.map((part) => supabase.from(table).select('*').in(column, part)));
  const failed = results.find((r) => r.error);
  if (failed?.error) throw failed.error;
  return results.flatMap((r) => (r.data ?? []) as T[]);
}

/** Só o que aparece na tela: se nada mudou, a consulta de segurança não redesenha o aparelho. */
function operationalSnapshot(tables: RestaurantTable[], tabs: Tab[]): string {
  const openTabs = tabs.filter((t) => t.status === 'OPEN').sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify([
    tables.map((t) => [t.id, t.status, t.number, t.current_tab?.id]),
    openTabs.map((t) => [t.id, t.table_id, t.total, t.subtotal, t.discount, t.people_count, t.customer_name]),
  ]);
}

/** Resposta de pontox.sync_pulse (043): "quantidade:soma das versões" de cada coisa. */
interface Pulse { shift: string | null; tables: string; tabs: string; orders: string; items: string; payments: string; delivery: string; stock: string }

/** O mesmo resumo, do que está na tela deste aparelho. Igual ao do banco = nenhum aviso se perdeu. */
export function localPulse(state: { tables: RestaurantTable[]; tabs: Tab[]; orders: Order[]; orderItems: OrderItem[]; payments: Payment[] }): Pick<Pulse, 'tables' | 'tabs' | 'orders' | 'items' | 'payments'> {
  const sum = (rows: { version?: number | null }[]) => `${rows.length}:${rows.reduce((total, row) => total + (row.version ?? 0), 0)}`;
  const open = state.tabs.filter((t) => t.status === 'OPEN');
  const tabIds = new Set(open.map((t) => t.id));
  const orders = state.orders.filter((o) => o.tab_id && tabIds.has(o.tab_id));
  const orderIds = new Set(orders.map((o) => o.id));
  const paid = state.payments.filter((p) => p.tab_id && tabIds.has(p.tab_id) && p.status === 'PAID');
  return {
    tables: sum(state.tables),
    tabs: sum(open),
    orders: sum(orders),
    items: sum(state.orderItems.filter((i) => orderIds.has(i.order_id))),
    payments: `${paid.length}:${Math.round(paid.reduce((total, p) => total + Number(p.amount), 0) * 100)}`,
  };
}

class SyncService {
  private channel: RealtimeChannel | null = null;
  private isHydrated = false;
  private isHydrating = false;
  private isPolling = false;
  private isRefreshingStock = false;
  private pollTimer: number | null = null;
  private deliveryTimer: number | null = null;
  private isPollingDeliveries = false;
  private isSubscribed = false;
  private hadConnectionLoss = false;
  private removeResyncListeners: (() => void) | null = null;
  private lastMessageReceivedAt = 0;
  private hydrateRequested = false;
  private connectionLostAt = 0;
  private lastRecoveryAt = 0;
  private hiddenAt = 0;
  /** Sanduba: uma consulta só no lugar das repetidas. Sem a 043 no banco, volta para o jeito antigo sozinho. */
  private pulseOn = false;
  private isPulsing = false;
  private seenPulse = { ops: '', delivery: '', stock: '' };

  private recordActivity(): void {
    this.lastMessageReceivedAt = Date.now();
  }

  /**
   * Carga inicial (Hydration) do banco compartilhado Supabase.
   * Carrega turno aberto, mesas, comandas ativas, pedidos, itens e estoque diário.
   */
  public async hydrateAll(): Promise<void> {
    if (this.isHydrating) {
      // Pedido durante a carga (ex.: o banco recusou uma ação): repete ao terminar, com os dados mais novos
      this.hydrateRequested = true;
      return;
    }
    if (!isSupabaseConfigured) {
      logger.debug({
        context: 'SyncService',
        message: 'Supabase não configurado. Mantendo dados em memória local.',
      });
      return;
    }

    // As políticas RLS exigem usuário autenticado; sem sessão não há o que carregar.
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      logger.debug({ context: 'SyncService', message: 'Sem sessão autenticada. Hidratação adiada até o login.' });
      return;
    }

    // Pedido que ficou no caminho (internet caiu, tela recarregou): termina de enviar e atualiza a tela
    void replayOutbox((tableId, items) => useCartStore.getState().restoreItems(tableId, items)).then((sent) => { if (sent) void this.hydrateAll(); });

    this.isHydrating = true;
    try {
      logger.info({ context: 'SyncService', message: 'Iniciando sincronização e hidratação de dados remotos...' });

      // 0. Carga inicial em paralelo: produtos, categorias, turno ativo e mesas
      const [
        { data: dbProducts, error: productsError },
        { data: dbCategories, error: categoriesError },
        { data: shiftData, error: shiftError },
        { data: dbTables, error: tablesError },
      ] = await Promise.all([
        supabase.from('products').select('*').order('display_order', { ascending: true }),
        supabase.from('categories').select('*').order('display_order', { ascending: true }),
        supabase.from('shifts').select('*').eq('status', 'ABERTO').order('opened_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('restaurant_tables').select('*').eq('active', true).order('number', { ascending: true }),
      ]);

      if (productsError) {
        logger.warn({ context: 'SyncService', message: 'Aviso ao buscar produtos', error: productsError });
      } else if (dbProducts && dbProducts.length > 0) {
        useStockStore.setState({
          products: dbProducts.map((p) => ({ ...p, price: Number(p.price) })) as Product[],
        });
      }

      if (categoriesError) {
        logger.warn({ context: 'SyncService', message: 'Aviso ao buscar categorias', error: categoriesError });
      } else if (dbCategories && dbCategories.length > 0) {
        useStockStore.setState({ categories: dbCategories as Category[] });
      }

      // Falha de rede aqui não pode apagar a tela: mantém o que o aparelho já tem e tenta de novo depois
      if (shiftError) throw shiftError;
      if (tablesError) throw tablesError;
      useShiftStore.setState({ currentShift: (shiftData as Shift | null) ?? null });

      // 3. Busca comandas abertas + as já fechadas do turno atual (faturamento, caixa e fechamento do turno dependem delas)
      const shiftId = (shiftData as Shift | null)?.id;
      const { data: dbTabs, error: tabsError } = await supabase
        .from('tabs')
        .select('*')
        .or(shiftId ? `status.eq.OPEN,shift_id.eq.${shiftId}` : 'status.eq.OPEN');

      if (tabsError) throw tabsError;

      const dbTabList = ((dbTabs || []) as Tab[]).map((t) => ({
        ...t,
        subtotal: Number(t.subtotal),
        service_fee: Number(t.service_fee),
        discount: Number(t.discount),
        total: Number(t.total),
      }));
      // Mesa recém-aberta neste celular que o banco ainda não devolveu (envio a caminho, celular estava bloqueado):
      // mantém, senão o garçom recebe "comanda não encontrada" ao lançar (sábado 14/11)
      const dbTabIds = new Set(dbTabList.map((t) => t.id));
      const keptLocalTabs = useTableStore.getState().tabs.filter((t) =>
        t.status === 'OPEN' && !dbTabIds.has(t.id) &&
        (isTabOpening(t.id) || Date.now() - new Date(t.opened_at).getTime() < 60_000)
      );
      const activeTabs = [...dbTabList, ...keptLocalTabs];

      // 4. Busca pagamentos, pedidos e itens das comandas (em partes, para não estourar a URL em noite cheia)
      // Garçom no celular só precisa dos detalhes das comandas abertas (mantém o aparelho leve em noites de 200+ comandas)
      const isWaiterRole = useAuthStore.getState().currentProfile?.role === 'GARCOM';
      const tabIds = (isWaiterRole ? activeTabs.filter((t) => t.status === 'OPEN') : activeTabs).map((t) => t.id);
      const [dbPayments, dbOrders] = await Promise.all([
        selectInChunks<Payment>('payments', 'tab_id', tabIds),
        selectInChunks<Order>('orders', 'tab_id', tabIds),
      ]);

      const ordersList = dbOrders.map((o) => ({
        ...o,
        updated_at: o.updated_at ?? new Date().toISOString(),
        updated_by: o.updated_by ?? null,
        version: o.version ?? 1,
      })) as Order[];

      const closedOrderIds = new Set(ordersList.filter((o) => o.status === 'CLOSED').map((o) => o.id));
      const cancelledOrderIds = new Set(ordersList.filter((o) => o.status === 'CANCELLED').map((o) => o.id));
      const dbItems = await selectInChunks<OrderItem>('order_items', 'order_id', ordersList.map((o) => o.id));

      const itemsList = dbItems.map((item) => {
        let itemStatus = item.status;
        if (closedOrderIds.has(item.order_id) && (itemStatus === 'IN_PREPARATION' || itemStatus === 'RECEIVED' || itemStatus === 'READY')) {
          itemStatus = 'DELIVERED';
        } else if (cancelledOrderIds.has(item.order_id) && itemStatus !== 'CANCELLED') {
          itemStatus = 'CANCELLED';
        }
        return {
          ...item,
          status: itemStatus,
          unit_price: Number(item.unit_price),
          updated_at: item.updated_at ?? new Date().toISOString(),
          updated_by: item.updated_by ?? null,
          version: item.version ?? 1,
        };
      }) as OrderItem[];

      // Pedido deste aparelho ainda a caminho do banco: continua na tela enquanto é enviado
      const dbOrderIds = new Set(ordersList.map((o) => o.id));
      const sending = useTableStore.getState().orders.filter((o) => isOrderPending(o.id) && !dbOrderIds.has(o.id));
      const sendingIds = new Set(sending.map((o) => o.id));
      const sendingItems = useTableStore.getState().orderItems.filter((i) => sendingIds.has(i.order_id));

      // Atualiza mesas associando comanda atual
      const mergedTables: RestaurantTable[] | null = dbTables && dbTables.length > 0
        ? dbTables.map((tbl) => {
            const matchingTab = activeTabs.find((tab) => tab.status === 'OPEN' && (tab.table_id === tbl.id || tab.table_id === `table-${tbl.number}`));
            return {
              ...tbl,
              updated_at: tbl.updated_at ?? new Date().toISOString(),
              updated_by: tbl.updated_by ?? null,
              version: tbl.version ?? 1,
              status: matchingTab ? (tbl.status === 'AGUARDANDO_CONTA' ? 'AGUARDANDO_CONTA' : 'OCUPADA') : 'LIVRE',
              current_tab: matchingTab,
            };
          })
        : null;

      // Tudo de uma vez: a mesa nunca aparece "sem pedido" enquanto os itens ainda estão chegando
      useTableStore.setState({
        ...(mergedTables ? { tables: mergedTables } : {}),
        tabs: activeTabs,
        payments: dbPayments.filter((p) => p.status === 'PAID').map((p) => ({ ...p, amount: Number(p.amount) })),
        orders: [...sending, ...ordersList],
        orderItems: [...sendingItems, ...itemsList],
      });
      useConnectionStore.getState().markTablesLoaded();
      useConnectionStore.getState().markOk();

      // 5. Busca estoque do turno se houver turno aberto
      if (shiftData) {
        const { data: dbStock, error: stockError } = await supabase
          .from('daily_prep_stock')
          .select('*')
          .eq('shift_id', shiftData.id);
        if (stockError) throw stockError;

        useStockStore.setState({ dailyPrepStock: (dbStock || []) as DailyPrepStock[] });
      } else if (!shiftError) {
        useStockStore.setState({ dailyPrepStock: [] });
      }

      // 6. Configurações e filas auxiliares (garçom no celular carrega apenas o essencial)
      const currentRole = useAuthStore.getState().currentProfile?.role;
      const isWaiter = currentRole === 'GARCOM';

      const auxPromises: Promise<unknown>[] = [
        useSettingsStore.getState().loadRemoteSettings(),
        usePrintStore.getState().loadPrinterStatus(),
      ];

      if (!isWaiter) {
        auxPromises.push(
          useDeliveryStore.getState().loadWhatsAppMessages(),
          usePrintStore.getState().loadRemoteJobs(),
          useDeliveryStore.getState().loadRemoteDeliveryOrders()
        );
      }

      await Promise.all(auxPromises);

      this.isHydrated = true;
      logger.info({ context: 'SyncService', message: 'Hidratação de dados remotos concluída com sucesso.' });
    } catch (err) {
      useConnectionStore.getState().markFail();
      logger.error({ context: 'SyncService', message: 'Erro ao hidratar dados do Supabase', error: err });
    } finally {
      this.isHydrating = false;
      if (this.hydrateRequested) {
        this.hydrateRequested = false;
        void this.hydrateAll();
      }
    }
  }

  /**
   * Assina canais Realtime do Postgres (postgres_changes) para sincronizar
   * mutações originadas em qualquer aparelho (celular, KDS, caixa).
   */
  private openChannel(): RealtimeChannel {
      const channel: RealtimeChannel = supabase
        .channel('postgres-db-sync')
        // 1. Mudanças em restaurant_tables
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'restaurant_tables' },
          (payload) => {
            this.recordActivity();
            const tableStore = useTableStore.getState();
            if (payload.eventType === 'UPDATE' || payload.eventType === 'INSERT') {
              const updated = payload.new as RestaurantTable;
              if (payload.eventType === 'INSERT' && !tableStore.tables.some((t) => t.id === updated.id)) {
                useTableStore.setState({ tables: [...tableStore.tables, updated].sort((a, b) => a.number - b.number) });
              } else {
                tableStore.applyRemoteTableUpdate(updated);
              }
            } else if (payload.eventType === 'DELETE') {
              const removedId = (payload.old as Partial<RestaurantTable>).id;
              useTableStore.setState({ tables: tableStore.tables.filter((t) => t.id !== removedId) });
            }
          }
        )
        // 2. Mudanças em tabs (comandas)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'tabs' },
          (payload) => {
            this.recordActivity();
            const tableStore = useTableStore.getState();
            if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
              tableStore.applyRemoteTabChange(payload.eventType, payload.new as Tab);
            } else if (payload.eventType === 'DELETE') {
              tableStore.applyRemoteTabChange('DELETE', payload.old as Tab);
            }
          }
        )
        // 3. Mudanças em orders (pedidos)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'orders' },
          (payload) => {
            this.recordActivity();
            const tableStore = useTableStore.getState();
            if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
              tableStore.applyRemoteOrderChange(payload.eventType, payload.new as Order);
            } else if (payload.eventType === 'DELETE') {
              tableStore.applyRemoteOrderChange('DELETE', payload.old as Order);
            }
          }
        )
        // 3a. Fila de impressão (status confirmado pelo printer-bridge)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'print_queue' },
          (payload) => {
            this.recordActivity();
            if (payload.eventType === 'DELETE') {
              const id = (payload.old as { id?: string } | null)?.id;
              if (id) usePrintStore.getState().removeRemoteJob(id);
            } else usePrintStore.getState().applyRemoteJob(payload.new as Record<string, unknown>);
          }
        )
        // 3a-2. Status em tempo real das impressoras e do PC da loja
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'printer_status' },
          (payload) => {
            // Batimento da impressora não conta como atividade: adiava a conferência das mesas
            if (payload.new) {
              usePrintStore.getState().applyRemotePrinterStatus(payload.new as PrinterStatusRecord);
            }
          }
        )
        // 3c. Pedidos do cardápio digital
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'delivery_orders' },
          (payload) => {
            if (payload.eventType !== 'DELETE') void useDeliveryStore.getState().applyRemoteDeliveryOrder(payload.new as Record<string, unknown>);
          }
        )
        // 3d. Mensagens automáticas de WhatsApp (enviado / falhou)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'whatsapp_outbox' },
          (payload) => {
            if (payload.eventType !== 'DELETE') useDeliveryStore.getState().applyRemoteWhatsAppMessage(payload.new as WhatsAppMessage);
          }
        )
        // 3b. Pagamentos (caixas simultâneos)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'payments' },
          (payload) => {
            const tableStore = useTableStore.getState();
            if (payload.eventType === 'DELETE') {
              tableStore.applyRemotePaymentChange('DELETE', payload.old as Payment);
            } else {
              tableStore.applyRemotePaymentChange(payload.eventType, payload.new as Payment);
            }
          }
        )
        // 4. Mudanças em order_items (itens de pedido)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'order_items' },
          (payload) => {
            this.recordActivity();
            const tableStore = useTableStore.getState();
            const currentRole = useAuthStore.getState().currentProfile?.role;

            if (payload.eventType === 'INSERT') {
              const newItem = payload.new as OrderItem;
              tableStore.applyRemoteOrderItemChange('INSERT', newItem);

              // Toca alerta sonoro nos setores correspondentes
              if (
                (newItem.sector === 'GRILL' && ['CHURRASQUEIRA', 'GERENTE', 'MASTER'].includes(currentRole)) ||
                (newItem.sector === 'KITCHEN' && ['COZINHA', 'GERENTE', 'MASTER'].includes(currentRole)) ||
                (newItem.sector === 'BAR' && ['BAR', 'GERENTE', 'MASTER'].includes(currentRole))
              ) {
                audioService.playNewOrderSound();
              }
            } else if (payload.eventType === 'DELETE') {
              tableStore.applyRemoteOrderItemChange('DELETE', payload.old as OrderItem);
            } else if (payload.eventType === 'UPDATE') {
              const updatedItem = payload.new as OrderItem;
              const oldItem = payload.old as Partial<OrderItem>;
              tableStore.applyRemoteOrderItemChange('UPDATE', updatedItem);

              // Alerta de 'Item Pronto para Servir' para garçons e gerência
              // payload.old só traz o status com REPLICA IDENTITY FULL; usa o estado local como referência
              const previousStatus =
                oldItem?.status ?? tableStore.orderItems.find((i) => i.id === updatedItem.id)?.status;
              if (
                updatedItem.status === 'READY' &&
                previousStatus !== 'READY' &&
                ['GARCOM', 'GERENTE', 'MASTER'].includes(currentRole)
              ) {
                audioService.playOrderReadySound();
              }
            }
          }
        )
        // 5. Mudanças no estoque diário (daily_prep_stock)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'daily_prep_stock' },
          (payload) => {
            this.recordActivity();
            if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
              useStockStore.getState().applyRemoteStockChange(payload.new as DailyPrepStock);
            }
          }
        )
        // 5b. Cardápio: produto cadastrado, editado, pausado ou removido em outro aparelho
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'products' },
          (payload) => {
            const products = useStockStore.getState().products;
            if (payload.eventType === 'DELETE') {
              const removedId = (payload.old as Partial<Product>).id;
              useStockStore.setState({ products: products.filter((p) => p.id !== removedId) });
              return;
            }
            const row = payload.new as Product;
            const product = { ...row, price: Number(row.price) };
            const exists = products.some((p) => p.id === product.id);
            useStockStore.setState({
              products: (exists ? products.map((p) => (p.id === product.id ? { ...p, ...product } : p)) : [...products, product])
                .sort((a, b) => a.display_order - b.display_order),
            });
          }
        )
        // 5c. Configurações da loja (modelos de cupom, PIX, taxa de serviço)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: DB_SCHEMA, table: 'restaurant_settings' },
          () => { void useSettingsStore.getState().loadRemoteSettings(); }
        )
        // 6. Mudanças de Turno (shifts)
        .on(
          'postgres_changes',
          { event: '*', schema: DB_SCHEMA, table: 'shifts' },
          (payload) => {
            if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
              const shift = payload.new as Shift;
              if (shift.status === 'ABERTO') {
                const isNewShift = useShiftStore.getState().currentShift?.id !== shift.id;
                useShiftStore.setState({ currentShift: shift });
                // Turno novo: traz o estoque do dia junto, para o garçom não ver tudo esgotado
                if (isNewShift) void this.hydrateAll();
              } else if (shift.status === 'FECHADO') {
                useShiftStore.setState({ currentShift: null });
                useStockStore.setState({ dailyPrepStock: [] });
                const tableStore = useTableStore.getState();
                const now = new Date().toISOString();
                useTableStore.setState({
                  tables: tableStore.tables.map((t) => ({ ...t, status: 'LIVRE' as const, current_tab: undefined, updated_at: now })),
                  tabs: tableStore.tabs.map((t) => (t.status === 'OPEN' ? { ...t, status: 'CLOSED' as const, closed_at: now } : t)),
                  orders: tableStore.orders.map((o) => (o.status !== 'CANCELLED' && o.status !== 'CLOSED' ? { ...o, status: 'CLOSED' as const, updated_at: now } : o)),
                  orderItems: tableStore.orderItems.map((i) => (i.status !== 'CANCELLED' && i.status !== 'DELIVERED' ? { ...i, status: 'DELIVERED' as const, delivered_at: now, updated_at: now } : i)),
                });
              }
            }
          }
        )
        .subscribe((status) => {
          // Canal antigo sendo trocado por um novo: não conta como queda
          if (this.channel && this.channel !== channel) return;
          logger.debug({ context: 'SyncService', message: `Canal postgres-db-sync: ${status}` });
          if (status === 'SUBSCRIBED') {
            this.connectionLostAt = 0;
            // Reconexão após queda: recarrega o estado para recuperar eventos perdidos
            if (this.hadConnectionLoss) {
              this.hadConnectionLoss = false;
              void this.hydrateAll();
            }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            this.hadConnectionLoss = true;
            if (!this.connectionLostAt) this.connectionLostAt = Date.now();
          }
        });
      return channel;
  }

  /** Canal caído: recarrega tudo de tempos em tempos (a tela não pode ficar parada) e reabre o canal se ele não voltar sozinho. */
  private recoverFromConnectionLoss(): void {
    if (!this.hadConnectionLoss) return;
    const now = Date.now();
    if (now - this.lastRecoveryAt < 20000) return;
    this.lastRecoveryAt = now;
    void this.hydrateAll();
    if (this.channel && this.connectionLostAt && now - this.connectionLostAt > 30000) {
      const dead = this.channel;
      this.channel = null;
      void supabase.removeChannel(dead);
      this.connectionLostAt = now;
      this.channel = this.openChannel();
    }
  }

  /**
   * Assina o canal e liga as redes de segurança (volta do modo suspenso, volta da internet, consulta periódica).
   */
  public subscribeToDatabaseChanges(): () => void {
    if (!isSupabaseConfigured) {
      return () => {};
    }

    if (this.isSubscribed && this.channel) {
      return () => this.unsubscribe();
    }

    try {
      this.channel = this.openChannel();
      this.isSubscribed = true;
      this.pulseOn = DB_SCHEMA === 'pontox';

      // Aparelho voltou do modo suspenso ou recuperou a rede: ressincroniza
      const resync = (event: Event) => {
        if (document.visibilityState !== 'visible') {
          this.hiddenAt = Date.now();
          return;
        }
        // Celular bloqueado pode perder eventos sem o canal perceber: nesse caso recarrega tudo, inclusive os pedidos
        const wasAway = event.type === 'online' || (this.hiddenAt > 0 && Date.now() - this.hiddenAt > 20000);
        this.hiddenAt = 0;
        void (wasAway ? this.hydrateAll() : this.pollOperationalDelta(true));
        if (!wasAway) void this.refreshStock();
      };
      window.addEventListener('online', resync);
      document.addEventListener('visibilitychange', resync);

      // Heartbeat delta adaptativo a cada 10s: atua como rede de segurança se o WebSocket oscilar,
      // sem sobrecarregar o banco com consultas excessivas de múltiplos celulares
      const intervalId = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          this.recoverFromConnectionLoss();
          if (this.pulseOn) return;
          void this.pollOperationalDelta(false);
          void this.refreshStock();
        }
      }, 10000);
      this.pollTimer = intervalId;
      // Pedido do cardápio: se o aviso em tempo real se perder, aparece em até 5 s (Sanduba, 21/12)
      this.deliveryTimer = window.setInterval(() => {
        const visible = document.visibilityState === 'visible';
        // Computador com o programa minimizado continua conferindo: o som do pedido novo não pode depender da janela aberta
        if (this.pulseOn && (visible || useAuthStore.getState().currentProfile?.role !== 'GARCOM')) void this.checkPulse();
        else if (visible) void this.pollDeliveries();
      }, 5000);

      this.removeResyncListeners = () => {
        if (this.pollTimer) {
          window.clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        if (this.deliveryTimer) {
          window.clearInterval(this.deliveryTimer);
          this.deliveryTimer = null;
        }
        window.removeEventListener('online', resync);
        document.removeEventListener('visibilitychange', resync);
      };

      return () => this.unsubscribe();
    } catch (err) {
      logger.warn({ context: 'SyncService', message: 'Erro ao assinar canal postgres-db-sync', error: err });
      return () => {};
    }
  }

  /**
   * "Perdi alguma coisa?" a cada 5 s (29/12). O tempo real entrega quase tudo em menos de 1 s; se um aviso se perder, de qualquer
   * lugar (cardápio, QR da mesa, consumo local, garçom, painel), o pedido entra aqui, mesmo com a loja cheia.
   */
  public async checkPulse(): Promise<void> {
    if (!isSupabaseConfigured || this.isPulsing || this.isHydrating) return;
    this.isPulsing = true;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session) return;
      const { data, error } = await supabase.rpc('sync_pulse');
      if (error || !data) {
        if (error?.code === 'PGRST202') this.pulseOn = false;
        else if (error?.code !== '42501') useConnectionStore.getState().markFail();
        return;
      }
      useConnectionStore.getState().markOk();
      const remote = data as Pulse;
      // Cada resumo novo do banco vale no máximo uma busca; se ela falhar, tenta de novo no próximo
      const ops = [remote.shift, remote.tables, remote.tabs, remote.orders, remote.items, remote.payments].join('|');
      if (ops !== this.seenPulse.ops) {
        const local = localPulse(useTableStore.getState());
        const lost = (remote.shift ?? null) !== (useShiftStore.getState().currentShift?.id ?? null)
          || (Object.keys(local) as (keyof typeof local)[]).some((key) => local[key] !== remote[key]);
        if (!lost || await this.pollOperationalDelta(true)) this.seenPulse.ops = ops;
      }
      if (remote.delivery !== this.seenPulse.delivery && await this.pollDeliveries()) this.seenPulse.delivery = remote.delivery;
      if (remote.stock !== this.seenPulse.stock && await this.refreshStock()) this.seenPulse.stock = remote.stock;
    } catch (err) {
      useConnectionStore.getState().markFail();
      logger.debug({ context: 'SyncService', message: 'Falha na conferência rápida', error: err });
    } finally {
      this.isPulsing = false;
    }
  }

  /**
   * Estoque do turno e disponibilidade dos produtos direto do banco (consulta leve, ~40 linhas).
   * Roda a cada 10 s e ao abrir uma mesa no celular do garçom, além do aviso em tempo real:
   * o saldo que o garçom vê nunca fica parado se um aviso se perder (pedido do dono, 14/11).
   */
  public async refreshStock(): Promise<boolean> {
    if (!isSupabaseConfigured || this.isHydrating || this.isRefreshingStock) return false;
    const shiftId = useShiftStore.getState().currentShift?.id;
    if (!shiftId) return true;
    this.isRefreshingStock = true;
    try {
      const [{ data: stock, error: stockErr }, { data: availability, error: prodErr }] = await Promise.all([
        supabase.from('daily_prep_stock').select('*').eq('shift_id', shiftId),
        supabase.from('products').select('id,available,active'),
      ]);
      if (stockErr || prodErr || !stock || !availability) return false;
      // O turno pode ter mudado enquanto a consulta voltava
      if (useShiftStore.getState().currentShift?.id !== shiftId) return false;
      const byId = new Map(availability.map((p) => [p.id as string, p as { available: boolean; active: boolean }]));
      const { products } = useStockStore.getState();
      const changed = products.some((p) => {
        const remote = byId.get(p.id);
        return remote && (remote.available !== p.available || remote.active !== p.active);
      });
      // Nada mudou: não redesenha a tela do garçom à toa
      const rowKey = (rows: DailyPrepStock[]) => rows.map((r) => `${r.id}:${r.current_quantity}:${r.is_exhausted}:${r.updated_at}`).sort().join('|');
      if (!changed && rowKey(stock as DailyPrepStock[]) === rowKey(useStockStore.getState().dailyPrepStock)) return true;
      useStockStore.setState({
        dailyPrepStock: stock as DailyPrepStock[],
        ...(changed
          ? { products: products.map((p) => { const r = byId.get(p.id); return r ? { ...p, available: r.available, active: r.active } : p; }) }
          : {}),
      });
      return true;
    } catch (err) {
      logger.warn({ context: 'SyncService', message: 'Falha ao atualizar estoque', error: err });
      return false;
    } finally {
      this.isRefreshingStock = false;
    }
  }

  /** Pedidos do cardápio: o garçom não acompanha delivery, então o celular dele não consulta. */
  public async pollDeliveries(): Promise<boolean> {
    if (!isSupabaseConfigured || this.isHydrating || this.isPollingDeliveries) return false;
    if (useAuthStore.getState().currentProfile?.role === 'GARCOM') return true;
    // Master/Gerente usando a área do garçom: também não precisa conferir o delivery
    if (typeof window !== 'undefined' && window.location.hash === '#/garcom') return true;
    this.isPollingDeliveries = true;
    try {
      return await useDeliveryStore.getState().pollDeliveryOrders();
    } catch (err) {
      logger.debug({ context: 'SyncService', message: 'Falha ao conferir pedidos do cardápio', error: err });
      return false;
    } finally {
      this.isPollingDeliveries = false;
    }
  }

  /**
   * Sincronização delta ultra-rápida (polling heartbeat operacional a cada 4s).
   * Garante que mesas ativadas, comandas e fechamento de turno apareçam em tempo real
   * em todos os celulares e computadores conectados sem qualquer atraso ou perda de pacotes.
   */
  public async pollOperationalDelta(force = false): Promise<boolean> {
    if (this.isPolling || this.isHydrating || !isSupabaseConfigured) return false;
    if (!force && this.isSubscribed && Date.now() - this.lastMessageReceivedAt < 15000) return false;
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) return false;

    this.isPolling = true;
    try {
      const [
        { data: activeShift, error: shiftErr },
        { data: openTabsData, error: tabsErr },
        { data: activeTablesData, error: tablesErr },
      ] = await Promise.all([
        supabase.from('shifts').select('*').eq('status', 'ABERTO').order('opened_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('tabs').select('*').eq('status', 'OPEN'),
        supabase.from('restaurant_tables').select('*').eq('active', true).order('number', { ascending: true }),
      ]);

      if (shiftErr || tabsErr || tablesErr) { useConnectionStore.getState().markFail(); return false; }
      useConnectionStore.getState().markOk();

      const localShift = useShiftStore.getState().currentShift;

      // Se o turno foi fechado em outro aparelho, zera imediatamente este aparelho
      if (!activeShift && localShift && localShift.status === 'ABERTO') {
        useShiftStore.setState({ currentShift: null });
        useStockStore.setState({ dailyPrepStock: [] });
        const tableStore = useTableStore.getState();
        const now = new Date().toISOString();
        useTableStore.setState({
          tables: tableStore.tables.map((t) => ({ ...t, status: 'LIVRE' as const, current_tab: undefined, updated_at: now })),
          tabs: tableStore.tabs.map((t) => (t.status === 'OPEN' ? { ...t, status: 'CLOSED' as const, closed_at: now } : t)),
          orders: tableStore.orders.map((o) => (o.status !== 'CANCELLED' && o.status !== 'CLOSED' ? { ...o, status: 'CLOSED' as const, updated_at: now } : o)),
          orderItems: tableStore.orderItems.map((i) => (i.status !== 'CANCELLED' && i.status !== 'DELIVERED' ? { ...i, status: 'DELIVERED' as const, delivered_at: now, updated_at: now } : i)),
        });
        return true;
      } else if (activeShift && (!localShift || localShift.id !== activeShift.id)) {
        // Turno aberto em outro aparelho: carrega tudo (o estoque do dia vem junto)
        void this.hydrateAll();
        return true;
      }

      if (!activeShift) return true;

      // Normaliza comandas abertas recebidas
      const normalizedOpenTabs: Tab[] = ((openTabsData || []) as Tab[]).map((t) => ({
        ...t,
        subtotal: Number(t.subtotal || 0),
        service_fee: Number(t.service_fee || 0),
        discount: Number(t.discount || 0),
        total: Number(t.total || 0),
        people_count: Number(t.people_count || 1),
      }));

      const currentTabs = useTableStore.getState().tabs;
      const openTabIds = new Set(normalizedOpenTabs.map((t) => t.id));
      const missing = currentTabs.filter((t) => t.status === 'OPEN' && !openTabIds.has(t.id));
      // Recém-aberta aqui pode ainda estar a caminho do banco; a mais antiga foi encerrada em outro aparelho e o aviso se perdeu
      const justOpened = missing.filter((t) => Date.now() - new Date(t.opened_at).getTime() < 30000);
      if (missing.length > justOpened.length) {
        void this.hydrateAll();
        return true;
      }

      // Atualiza mesas conectando comanda aberta
      if (activeTablesData && activeTablesData.length > 0) {
        const tabsForTables = [...normalizedOpenTabs, ...justOpened];
        const mergedTables = activeTablesData.map((tbl) => {
          const matchingTab = tabsForTables.find(
            (tab) => tab.table_id === tbl.id || tab.table_id === `table-${tbl.number}`
          );
          return {
            ...tbl,
            updated_at: tbl.updated_at ?? new Date().toISOString(),
            status: matchingTab ? (tbl.status === 'AGUARDANDO_CONTA' ? 'AGUARDANDO_CONTA' : 'OCUPADA') : 'LIVRE',
            current_tab: matchingTab,
          } as RestaurantTable;
        });

        const mergedTabs = [...normalizedOpenTabs, ...currentTabs.filter((t) => !openTabIds.has(t.id))];
        const store = useTableStore.getState();
        if (operationalSnapshot(mergedTables, mergedTabs) !== operationalSnapshot(store.tables, store.tabs)) {
          useTableStore.setState({ tables: mergedTables, tabs: mergedTabs });
        }
        useConnectionStore.getState().markTablesLoaded();
      }
      await this.pollOpenTabOrders(normalizedOpenTabs.map((t) => t.id));
      return true;
    } catch (err) {
      useConnectionStore.getState().markFail();
      logger.debug({ context: 'SyncService', message: 'Aviso em pollOperationalDelta', error: err });
      return false;
    } finally {
      this.isPolling = false;
    }
  }

  /**
   * Tempo real caído: a comanda chega pela consulta de segurança e os pedidos dela precisam vir junto,
   * senão a mesa aparece ocupada com "Sem pedido" até alguém recarregar a tela.
   */
  private async pollOpenTabOrders(tabIds: string[]): Promise<void> {
    if (!tabIds.length) return;
    const remoteOrders = await selectInChunks<Order>('orders', 'tab_id', tabIds);
    const remoteItems = await selectInChunks<OrderItem>('order_items', 'order_id', remoteOrders.map((o) => o.id));
    if (this.pulseOn) await this.pollOpenTabPayments(tabIds);
    const isNewer = (remote: { version?: number | null }, local: { version?: number | null }) => (remote.version ?? 0) > (local.version ?? 0);
    const store = useTableStore.getState();
    // Pedido que só chegou por aqui também toca (no tempo real quem toca é o aviso do item)
    const arrived = this.pulseOn && this.isHydrated && ['COZINHA', 'GERENTE', 'MASTER'].includes(useAuthStore.getState().currentProfile?.role)
      && remoteItems.some((i) => i.sector === 'KITCHEN' && i.status !== 'CANCELLED' && i.status !== 'DELIVERED' && !store.orderItems.some((l) => l.id === i.id));
    remoteOrders.forEach((order) => {
      const local = store.orders.find((o) => o.id === order.id);
      if (!local) store.applyRemoteOrderChange('INSERT', order);
      else if (isNewer(order, local)) store.applyRemoteOrderChange('UPDATE', order);
    });
    remoteItems.forEach((item) => {
      const local = store.orderItems.find((i) => i.id === item.id);
      if (!local) store.applyRemoteOrderItemChange('INSERT', item);
      else if (isNewer(item, local)) store.applyRemoteOrderItemChange('UPDATE', item);
    });
    if (arrived) audioService.playNewOrderSound();
  }

  /** Parte da conta recebida em outro aparelho cujo aviso se perdeu. O que este aparelho acabou de lançar fica até o banco devolver. */
  private async pollOpenTabPayments(tabIds: string[]): Promise<void> {
    const remote = await selectInChunks<Payment>('payments', 'tab_id', tabIds);
    const ids = new Set(remote.map((p) => p.id));
    const open = new Set(tabIds);
    const kept = useTableStore.getState().payments.filter((p) => !p.tab_id || !open.has(p.tab_id)
      || (!ids.has(p.id) && Date.now() - new Date(p.paid_at).getTime() < 60_000));
    useTableStore.setState({ payments: [...kept, ...remote.filter((p) => p.status === 'PAID').map((p) => ({ ...p, amount: Number(p.amount) }))] });
  }

  public unsubscribe(): void {
    this.removeResyncListeners?.();
    this.removeResyncListeners = null;
    if (this.channel) {
      supabase.removeChannel(this.channel);
      this.channel = null;
      this.isSubscribed = false;
    }
  }

  public getHydrated(): boolean {
    return this.isHydrated;
  }
}

export const syncService = new SyncService();
