import { ArrowRight, Bike, ChefHat, Clock3, MapPin, PackageCheck, Search, ShoppingBag, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { StatusTag } from '../../components/ui/StatusTag';
import { deliveryPaymentLabel, focusOrderKind, isDineInOrder, isPickupOrder, localOrderLabel } from '../../lib/deliveryStatus';
import { etaMaxMinutes } from '../../lib/eta';
import { formatElapsedMinutes } from '../../lib/formatters';
import { tabCustomerName, tableLabel } from '../../lib/localTables';
import { BRAND } from '../../lib/brand';
import { METHOD_LABELS } from '../../lib/financeData';
import { firstName, isTabInClosing, staffNameOf, useStaffNameMap } from '../../lib/staffNames';
import { isOnBoardProduction, SALON_PRODUCTION_MINUTES } from '../../lib/productionStatus';
import { canCloseTabs } from '../../lib/tabPermissions';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useTableStore } from '../../stores/useTableStore';
import type { DeliveryOrder, Tab } from '../../types/domain';
import { useConfirmReceived } from '../cashier/confirmReceived';
import { useAdvanceDelivery } from '../delivery/useAdvanceDelivery';
import { BOARD_TONES, BoardColumn, type BoardTone } from './BoardColumn';
import type { ActiveTab } from '../../components/layout/navigation';
import { NewOrderButton } from './NewOrderButton';
import { byReadyTime, deadline, isReadyColumn, orderStage, sendLabel } from './orderBoard';

const LEVEL = {
  ok: { bar: 'bg-emerald-600', text: 'text-emerald-700' },
  soon: { bar: 'bg-amber-500', text: 'text-amber-800' },
  late: { bar: 'bg-rose-600', text: 'text-rose-700' },
};
const hour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Os quadros vão até o fim da tela: desconta só a barra do topo (e a linha da busca em tela menor). */
const HEIGHT = 'lg:h-[calc(100vh_-_var(--app-topbar-height)_-_8.75rem)] 2xl:h-[calc(100vh_-_var(--app-topbar-height)_-_5.5rem)]';

interface CardProps {
  tone: BoardTone;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  since: string;
  items: { id: string; quantity: number; product_name: string; notes?: string | null }[];
  onOpen?: () => void;
  children?: ReactNode;
  /** Barra do prazo (só na produção). */
  limit?: { minutes: number; now: number };
  footer?: ReactNode;
  action?: { label: string; run: () => void; done?: boolean };
  /** Faixa de aviso acima do botão (pedido que já saiu). */
  notice?: string;
}

/** Cartão em forma de comanda: cabeçalho, picote, itens, prazo e o próximo passo. */
function OrderTicket({ tone, icon: Icon, title, subtitle, since, items, onOpen, children, limit, footer, action, notice }: CardProps) {
  const time = limit ? deadline(since, limit.minutes, limit.now) : null;
  return (
    <li className={`overflow-hidden rounded-lg border-l-[6px] bg-surface shadow-card ${BOARD_TONES[tone].accent}`}>
      <button type="button" onClick={onOpen} disabled={!onOpen} className="block w-full p-3 text-left enabled:hover:bg-surface-soft">
        <span className="flex items-start gap-2.5">
          <Icon className="mt-0.5 h-5 w-5 shrink-0 text-ink-secondary" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-bold leading-tight text-ink">{title}</span>
            <span className="block truncate text-sm text-ink-secondary">{subtitle}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 font-mono text-sm font-semibold text-ink-secondary"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />{hour(since)}</span>
        </span>
        <span className="my-2.5 block border-t-2 border-dashed border-line" aria-hidden="true" />
        <span className="block space-y-1">
          {items.length === 0 && <span className="block text-sm text-ink-muted">Sem pedido</span>}
          {items.map((i) => (
            <span key={i.id} className="block text-[15px] leading-snug text-ink">
              <strong className="font-mono font-bold">{i.quantity}×</strong> {i.product_name}
              {i.notes && <span className="block pl-6 text-sm font-semibold text-amber-800">{i.notes}</span>}
            </span>
          ))}
        </span>
        {children}
        {footer && <span className="mt-2.5 flex flex-wrap items-center gap-1.5 text-sm text-ink-secondary">{footer}</span>}
        {time && (
          <span className="mt-3 block">
            <span className={`block text-sm font-bold ${LEVEL[time.level].text}`}>{time.text}</span>
            <span className="mt-1 block h-2 overflow-hidden rounded-sm bg-surface-muted" aria-hidden="true">
              <span className={`block h-full ${LEVEL[time.level].bar}`} style={{ width: `${Math.max(3, time.percent)}%` }} />
            </span>
          </span>
        )}
      </button>
      {notice && <p className="mx-3 mb-2 flex items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800"><Bike className="h-4 w-4 shrink-0" aria-hidden="true" />{notice}</p>}
      {action && (
        <div className="px-3 pb-3">
          <button type="button" onClick={action.run} className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md px-3 text-base font-bold text-white transition-colors ${action.done ? 'bg-emerald-700 hover:bg-emerald-800' : BOARD_TONES[tone].button}`}>
            {action.label}<ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </li>
  );
}

interface OrdersBoardProps {
  now: number;
  openTabs: Tab[];
  tabInfo: (tab: Tab) => { ready: number };
  activeDeliveries: DeliveryOrder[];
  go?: (tab: ActiveTab) => void;
  goTable?: (tableId: string, tab: ActiveTab) => void;
}

/** Visão geral das duas lojas: produção, prontos para entrega e mesas. Sem valores em dinheiro (ficam na aba Delivery). */
export function OrdersBoard({ now, openTabs, tabInfo, activeDeliveries, go, goTable }: OrdersBoardProps) {
  const { tables, orders, orderItems, updateOrderItemStatus } = useTableStore();
  const settings = useSettingsStore((s) => s.settings);
  const { notify } = useFeedback();
  const advance = useAdvanceDelivery();
  const confirmReceived = useConfirmReceived();
  const canClose = canCloseTabs(useAuthStore((s) => s.currentProfile.role));
  const { names, me } = useStaffNameMap(openTabs.map((t) => t.payment_received_by));
  const [search, setSearch] = useState('');
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSearchSlot(document.getElementById('overview-header-search')); }, []);
  const term = search.trim().toLowerCase();
  const matches = (...parts: (string | null | undefined)[]) => !term || parts.join(' ').toLowerCase().includes(term);

  const tabRows = openTabs.map((tab) => {
    const tabOrders = orders.filter((o) => o.tab_id === tab.id);
    const ids = new Set(tabOrders.map((o) => o.id));
    const items = orderItems.filter((i) => ids.has(i.order_id) && i.status !== 'CANCELLED');
    const table = tables.find((t) => t.id === tab.table_id);
    const pending = items.filter((i) => isOnBoardProduction(i, table?.status === 'AGUARDANDO_CONTA', now));
    const waiting = new Set(pending.map((i) => i.order_id));
    // O prazo conta do pedido mais antigo que ainda falta, não da abertura da mesa
    const since = tabOrders.filter((o) => waiting.has(o.id)).map((o) => o.created_at).sort()[0] ?? tab.opened_at;
    // Mesa com algo ainda por fazer fica na produção; servida ou com a conta pedida fica em Mesas
    return { tab, table, items, pending, since, stage: pending.length ? 'production' as const : 'tables' as const, name: tabCustomerName(table, tab.customer_name) };
  }).filter((r) => matches(tableLabel(r.table), r.name, ...r.items.map((i) => i.product_name)));

  const deliveries = activeDeliveries
    .filter((o) => matches(o.customer_name, `#${o.order_number}`, o.address_street, ...o.items.map((i) => i.product_name)))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const inStage = (stage: string) => deliveries.filter((o) => orderStage(o.status) === stage);
  const awaiting = inStage('awaiting');
  // Quem saiu não muda de lugar: se mudasse, outro botão pararia embaixo do dedo
  const ready = deliveries.filter((o) => isReadyColumn(o.status)).sort(byReadyTime);
  // Sanduba (28/12, pedido do dono): Mesas mostra toda mesa aberta; a que está em preparo aparece também na produção
  const allTables = BRAND.id === 'pontox';
  const tableRows = allTables ? [...tabRows].sort((a, b) => (a.table?.number ?? 0) - (b.table?.number ?? 0)) : tabRows.filter((r) => r.stage === 'tables');
  const production = [
    ...inStage('production').map((order) => ({ since: order.created_at, order, row: null })),
    ...tabRows.filter((r) => r.stage === 'production').map((row) => ({ since: row.since, order: null, row })),
  ].sort((a, b) => a.since.localeCompare(b.since));

  const openOrder = (o: DeliveryOrder) => (go ? () => { if (isDineInOrder(o)) focusOrderKind('DINE_IN'); go('delivery'); } : undefined);
  const openTable = (tab: Tab, bill: boolean) => (goTable && tab.table_id ? () => goTable(tab.table_id, bill ? 'cashier' : 'waiter') : undefined);

  const orderCard = (o: DeliveryOrder, tone: BoardTone) => {
    const pickup = isPickupOrder(o);
    const stage = orderStage(o.status);
    const run = stage === 'production'
      ? () => void advance(o.status === 'PREPARING' ? o : { ...o, status: 'PREPARING' }).then((ok) => { if (ok) notify(`Pedido #${o.order_number} foi para o quadro Prontos para entrega.`, 'success'); })
      : () => void advance(o);
    const label = stage === 'production' ? sendLabel(o) : stage === 'out' ? 'Confirmar entrega' : pickup ? (isDineInOrder(o) ? 'Concluir pedido' : 'Cliente retirou') : 'Saiu para entrega';
    return (
      <OrderTicket
        key={o.id}
        tone={tone}
        icon={pickup ? ShoppingBag : Bike}
        title={`Pedido #${o.order_number}`}
        subtitle={o.customer_name}
        since={o.created_at}
        items={o.items}
        onOpen={openOrder(o)}
        limit={stage === 'production' ? { minutes: etaMaxMinutes(settings, pickup), now } : undefined}
        footer={<>
          <span>{deliveryPaymentLabel(o.payment_method, o.order_type)}</span>
          <StatusTag kind={o.paid_at ? 'ready' : 'reserved'}>{o.paid_at ? 'Pago' : 'A receber'}</StatusTag>
        </>}
        action={{ label, run, done: stage === 'out' }}
        notice={stage === 'out' ? `Saiu para entrega${o.dispatched_at ? ` às ${hour(o.dispatched_at)}` : ''}${o.driver_name ? ` com ${o.driver_name}` : ''}` : undefined}
      >
        <span className="mt-2.5 flex items-start gap-1.5 text-sm text-ink-secondary">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {pickup ? localOrderLabel(o) : [`${o.address_street}, ${o.address_number}`, o.address_neighborhood].filter(Boolean).join(' · ')}
        </span>
      </OrderTicket>
    );
  };

  const tabCard = (r: (typeof tabRows)[number], tone: BoardTone) => {
    const bill = r.table?.status === 'AGUARDANDO_CONTA';
    const info = tabInfo(r.tab);
    // Garçom já recebeu do cliente (28/12: continuava "Conta pedida"): falta só o caixa encerrar
    const received = BRAND.id === 'pontox' && isTabInClosing(r.tab)
      ? [`${firstName(staffNameOf(r.tab.payment_received_by, names, me)) || 'Garçom'} recebeu`, r.tab.payment_received_method && (METHOD_LABELS[r.tab.payment_received_method] ?? r.tab.payment_received_method)].filter(Boolean).join(' · ')
      : null;
    const cooking = tone === 'production';
    const preparing = !cooking && r.pending.length > 0;
    return (
      <OrderTicket
        key={r.tab.id}
        tone={tone}
        icon={UtensilsCrossed}
        title={tableLabel(r.table)}
        subtitle={r.name ?? 'Salão'}
        since={preparing ? r.tab.opened_at : r.since}
        items={cooking ? r.pending : r.items}
        onOpen={openTable(r.tab, bill)}
        limit={cooking ? { minutes: BRAND.id === 'pontox' ? etaMaxMinutes(settings, true) : SALON_PRODUCTION_MINUTES, now } : undefined}
        footer={cooking ? undefined : <>
          <StatusTag kind={received ? 'ready' : bill ? 'bill' : info.ready > 0 ? 'ready' : preparing ? 'preparing' : 'occupied'}>{received ?? (bill ? 'Conta pedida' : info.ready > 0 ? `${info.ready} para levar à mesa` : preparing ? 'Em preparo' : r.items.length ? 'Consumindo' : 'Sem pedido')}</StatusTag>
          <span>{received ? 'falta encerrar no caixa' : `aberta há ${formatElapsedMinutes(r.tab.opened_at, now)}`}</span>
        </>}
        action={cooking ? { label: 'Pronto para servir', run: () => {
          r.pending.forEach((i) => updateOrderItemStatus(i.id, 'READY'));
          notify(`${tableLabel(r.table)}: pedido pronto para levar.`, 'success');
        } } : received && canClose && r.table ? {
          // O garçom já recebeu: a operadora confere e encerra (conta que mudou abre o caixa)
          label: 'Conferir e encerrar', done: true, run: () => void confirmReceived(r.table!, r.tab, names, openTable(r.tab, true)),
        } : undefined}
      />
    );
  };

  const searchField = (
    <label className="relative block min-w-0">
      <span className="sr-only">Buscar mesa, cliente ou pedido</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar pedido, cliente ou mesa" className="min-h-[36px] w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-sm focus:border-brand-500 focus:outline-none" />
    </label>
  );

  return (
    <div className="space-y-3">
      {searchSlot && createPortal(searchField, searchSlot)}
      <div className="flex flex-wrap items-center gap-3">
        <NewOrderButton label="Lançar entrega ou retirada" className="btn-secondary min-h-[40px] px-3.5" />
        <div className={`min-w-0 flex-1 sm:max-w-sm ${searchSlot ? '2xl:hidden' : ''}`}>{searchField}</div>
        {awaiting.length > 0 && (
          <button type="button" onClick={go ? () => go('delivery') : undefined} className="min-h-[40px] rounded-md bg-amber-50 px-3 text-sm font-semibold text-amber-900">
            {awaiting.length} aguardando pagamento: {awaiting.map((o) => `#${o.order_number}`).join(', ')}
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <BoardColumn height={HEIGHT} title="Em produção" icon={ChefHat} tone="production" count={production.length} empty={term ? 'Nada encontrado aqui.' : 'Nenhum pedido em produção. Os novos aparecem aqui sozinhos.'}>
          {production.map((p) => (p.order ? orderCard(p.order, 'production') : p.row && tabCard(p.row, 'production')))}
        </BoardColumn>
        <BoardColumn height={HEIGHT} title="Prontos para entrega" icon={PackageCheck} tone="ready" count={ready.length} empty={term ? 'Nada encontrado aqui.' : 'Toque em "Mandar para entrega" na produção e o pedido vem para cá.'}>
          {ready.map((o) => orderCard(o, 'ready'))}
        </BoardColumn>
        <BoardColumn height={HEIGHT} title="Mesas" icon={UtensilsCrossed} tone="neutral" count={tableRows.length} empty={term ? 'Nada encontrado aqui.' : allTables ? 'Nenhuma mesa aberta.' : 'Nenhuma mesa servida ou esperando a conta.'}>
          {tableRows.map((r) => tabCard(r, 'neutral'))}
        </BoardColumn>
      </div>
    </div>
  );
}
