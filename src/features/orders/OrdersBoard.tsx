import { ArrowRight, Bike, CheckCheck, ChefHat, ChevronRight, Clock3, MapPin, MessageSquareText, PackageCheck, Search, ShoppingBag, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { StatusTag } from '../../components/ui/StatusTag';
import { deliveryPaymentLabel, focusOrderKind, isDineInOrder, isPickupOrder, localOrderLabel } from '../../lib/deliveryStatus';
import { etaMaxMinutes } from '../../lib/eta';
import { formatDoneness, formatElapsedMinutes } from '../../lib/formatters';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { isLocalTable, tabCustomerName, tableLabel } from '../../lib/localTables';
import { BRAND } from '../../lib/brand';
import { METHOD_LABELS } from '../../lib/financeData';
import { firstName, isTabInClosing, orderAuthorLabel, staffNameOf, useStaffNameMap } from '../../lib/staffNames';
import { isOnBoardProduction, SALON_PRODUCTION_MINUTES } from '../../lib/productionStatus';
import { canCloseTabs } from '../../lib/tabPermissions';
import { useAuthStore } from '../../stores/useAuthStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useTableStore } from '../../stores/useTableStore';
import type { DeliveryOrder, Tab } from '../../types/domain';
import type { MeatDoneness } from '../../types/enums';
import { useConfirmReceived } from '../cashier/confirmReceived';
import { allowTap, useAdvanceDelivery, useNewOnTop, useSteadyOrder } from '../delivery/useAdvanceDelivery';
import { BOARD_TONES, BoardColumn, GroupTitle, type BoardTone } from './BoardColumn';
import type { ActiveTab } from '../../components/layout/navigation';
import { NewOrderButton } from './NewOrderButton';
import { useLineNumbers } from './useLineNumbers';
import { useMinWidth } from './useMinWidth';
import { DeliveryOrderDialog } from './DeliveryOrderDialog';
import { byReadyTime, byTableNeed, clientNotice, deadline, isReadyColumn, newestFirst, nextStep, orderFlags, orderStage, readyGroups, readyWait, sendLabel, servedByBill, withAdditions, type TableNeed } from './orderBoard';

const LEVEL = {
  ok: { bar: 'bg-emerald-600', text: 'text-emerald-700', chip: 'bg-emerald-50 text-emerald-800' },
  soon: { bar: 'bg-amber-500', text: 'text-amber-800', chip: 'bg-amber-100 text-amber-900' },
  late: { bar: 'bg-rose-600', text: 'text-rose-700', chip: 'bg-rose-600 text-white' },
};
const hour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Os quadros vão até o fim da tela: desconta só a barra do topo (e a linha da busca em tela menor). */
const HEIGHT = 'lg:h-[calc(100vh_-_var(--app-topbar-height)_-_8.75rem)] 2xl:h-[calc(100vh_-_var(--app-topbar-height)_-_5.5rem)]';

/**
 * Sanduba (29/12, pedido do dono): as três colunas vão até embaixo em qualquer monitor. Mede onde o quadro começa em vez
 * de descontar uma altura fixa, porque o que fica em cima muda (aviso, busca na outra linha, turno fechado).
 */
const BOTTOM_GAP = 10;
const MIN_HEIGHT = 416;
export const fillHeight = (screenHeight: number, top: number) => Math.max(MIN_HEIGHT, Math.floor(screenHeight - top - BOTTOM_GAP));
function useFillHeight(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const measure = () => {
    const el = ref.current;
    if (!on || !el) return;
    // Celular deitado: a altura das colunas vem do index.css (data-deitado)
    setHeight(window.matchMedia('(min-width: 1024px)').matches && document.documentElement.dataset.deitado === undefined ? fillHeight(window.innerHeight, el.getBoundingClientRect().top + window.scrollY) : undefined);
  };
  // A cada desenho da tela (pedido novo, relógio) e quando a janela muda de tamanho
  useEffect(measure);
  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return { ref, style: height ? { height, gridTemplateRows: 'minmax(0, 1fr)' } : undefined };
}

interface CardProps {
  tone: BoardTone;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  since: string;
  /** `addedAt`: lançado depois na mesma mesa (Sanduba). */
  items: { id: string; quantity: number; product_name: string; doneness?: MeatDoneness | null; notes?: string | null; addedAt?: string }[];
  onOpen?: () => void;
  children?: ReactNode;
  /** Barra do prazo (só na produção). */
  limit?: { minutes: number; now: number };
  footer?: ReactNode;
  action?: { label: string; run: () => void; done?: boolean };
  /** Faixa de aviso acima do botão (pedido que já saiu). */
  notice?: string;
  /** Sanduba: marcar para sair junto com outros. */
  pick?: { checked: boolean; toggle: () => void };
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
              {i.addedAt && <span className="mb-1 mt-2 block w-fit rounded-sm bg-amber-100 px-1.5 text-sm font-bold text-amber-900">Acrescentado às {hour(i.addedAt)}</span>}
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

/**
 * Sanduba (30/12, pedido do dono): o mesmo cartão, baixo, para caber mais pedido na tela. Nada foi tirado: número e nome na
 * mesma linha, observação ao lado do item, saída na linha do endereço e pagamento ao lado do botão. O tempo CONTA os minutos desde o pedido (não quanto falta); a cor avisa do prazo.
 */
function CompactTicket({ tone, icon: Icon, title, subtitle, since, items, onOpen, children, limit, footer, action, notice, pick }: CardProps) {
  const level = limit ? deadline(since, limit.minutes, limit.now).level : null;
  return (
    <li data-late={level === 'late' ? since : undefined} className={`relative overflow-hidden rounded-lg border-l-[6px] bg-surface shadow-card ${BOARD_TONES[tone].accent} ${level === 'late' ? 'lg:border-l-rose-600 lg:bg-rose-50' : ''} ${pick?.checked ? 'ring-2 ring-[#6A3BB5]' : ''}`}>
      {/* No lugar do desenho da moto; a área de toque é maior que o quadradinho */}
      {pick && <label className="absolute left-0 top-0 z-[1] flex h-9 w-9 cursor-pointer items-center justify-center"><input type="checkbox" checked={pick.checked} onChange={pick.toggle} aria-label={`Marcar pedido ${title} para sair`} className="h-5 w-5 cursor-pointer accent-[#6A3BB5]" /></label>}
      <button type="button" onClick={onOpen} disabled={!onOpen} className="block w-full px-2.5 pb-1 pt-1.5 text-left enabled:hover:bg-surface-soft">
        <span className="flex items-start gap-2">
          {pick ? <span className="w-5 shrink-0" aria-hidden="true" /> : <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ink-secondary" aria-hidden="true" />}
          <span className="min-w-0 flex-1 break-words leading-snug">
            <span className="text-base font-bold text-ink">{title}</span> <span className="text-sm text-ink-secondary">{subtitle}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 font-mono text-sm font-semibold text-ink-secondary">
            {hour(since)}
            {limit && level && <span className={`rounded-sm px-1.5 font-bold ${LEVEL[level].chip}`} title="Tempo desde o pedido">{formatElapsedMinutes(since, limit.now)}</span>}
          </span>
        </span>
        <span className="mt-0.5 block border-t border-dashed border-line pt-0.5">
          {items.length === 0 && <span className="block text-sm text-ink-muted">Sem pedido</span>}
          {items.map((i) => (
            <span key={i.id} className="block text-[15px] leading-snug text-ink">
              {i.addedAt && <span className="mb-0.5 mt-1 block w-fit rounded-sm bg-amber-100 px-1.5 text-sm font-bold text-amber-900">Acrescentado às {hour(i.addedAt)}</span>}
              <strong className="font-mono font-bold">{i.quantity}×</strong> {i.product_name}
              {i.doneness && <span className="text-sm font-semibold text-ink"> · {formatDoneness(i.doneness)}</span>}
              {i.notes && <span className="text-sm font-semibold text-amber-800"> · {i.notes}</span>}
            </span>
          ))}
        </span>
        {(children || notice) && (
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {children}
            {notice && <span className="flex items-center gap-1 rounded-sm bg-emerald-50 px-1.5 text-sm font-bold text-emerald-800"><Bike className="h-4 w-4 shrink-0" aria-hidden="true" />{notice}</span>}
          </span>
        )}
      </button>
      {(footer || action) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 pb-1.5">
          {footer && <span className="flex items-center gap-1.5 text-sm text-ink-secondary">{footer}</span>}
          {action && (
            <button type="button" onClick={action.run} className={`flex min-h-[40px] min-w-[11.5rem] flex-1 lg:min-h-[34px] items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 text-[15px] font-bold text-white transition-colors ${action.done ? 'bg-emerald-700 hover:bg-emerald-800' : BOARD_TONES[tone].button}`}>
              {action.label}<ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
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
  const confirm = useConfirm();
  const [picked, setPicked] = useState<string[]>([]);
  const canClose = canCloseTabs(useAuthStore((s) => s.currentProfile.role));
  // Sanduba (28/12, pedidos do dono): um cartão por mesa na produção (o que pedir depois entra nele) e a coluna Mesas resumida, com toda mesa aberta
  const sanduba = BRAND.id === 'pontox';
  const board = useFillHeight(sanduba);
  const columnHeight = board.style ? 'lg:h-full' : HEIGHT;
  // Sanduba no computador (02/01, prévia aprovada pelo dono): mesas em quadradinhos e, com largura, produção dividida: pedidos do cardápio de um lado, mesas do outro
  const desktop = useMinWidth(1024) && sanduba;
  const splitProduction = useMinWidth(1280) && sanduba;
  const openTabIds = new Set(openTabs.map((t) => t.id));
  const { names, me } = useStaffNameMap(sanduba ? [...openTabs.map((t) => t.payment_received_by), ...orders.filter((o) => openTabIds.has(o.tab_id)).map((o) => o.created_by)] : []);
  const loaded = useDeliveryStore((s) => s.ordersLoaded);
  const whatsappMessages = useDeliveryStore((s) => s.whatsappMessages);
  const lineNumbers = useLineNumbers();
  const [search, setSearch] = useState('');
  // Sanduba: pedido de entrega ou retirada aberto por cima do quadro
  const [opened, setOpened] = useState<string | null>(null);
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSearchSlot(document.getElementById('overview-header-search')); }, []);
  const term = search.trim().toLowerCase();
  const matches = (...parts: (string | null | undefined)[]) => !term || parts.join(' ').toLowerCase().includes(term);

  const tabRows = openTabs.map((tab) => {
    const tabOrders = orders.filter((o) => o.tab_id === tab.id);
    const ids = new Set(tabOrders.map((o) => o.id));
    const items = orderItems.filter((i) => ids.has(i.order_id) && i.status !== 'CANCELLED');
    const table = tables.find((t) => t.id === tab.table_id);
    const bill = table?.status === 'AGUARDANDO_CONTA';
    const pending = items.filter((i) => isOnBoardProduction(i, bill, now) && !(sanduba && servedByBill(i, tab, bill)));
    const waiting = new Set(pending.map((i) => i.order_id));
    // O prazo conta do pedido mais antigo que ainda falta, não da abertura da mesa
    const since = tabOrders.filter((o) => waiting.has(o.id)).map((o) => o.created_at).sort()[0] ?? tab.opened_at;
    // Mesa com algo ainda por fazer fica na produção; servida ou com a conta pedida fica em Mesas
    const waitingOrders = tabOrders.filter((o) => waiting.has(o.id));
    return { tab, table, items, pending: sanduba ? withAdditions(tabOrders, items, pending) : pending, waitingOrders, since, stage: pending.length ? 'production' as const : 'tables' as const, name: tabCustomerName(table, tab.customer_name) };
  }).filter((r) => matches(tableLabel(r.table), r.name, ...r.items.map((i) => i.product_name)));

  const deliveries = activeDeliveries
    .filter((o) => matches(o.customer_name, `#${o.order_number}`, o.address_street, ...o.items.map((i) => i.product_name)))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const inStage = (stage: string) => deliveries.filter((o) => orderStage(o.status) === stage);
  const awaiting = inStage('awaiting');
  // Sabor da Carne: quem saiu não muda de lugar. Sanduba: desce para "Na rua" (readyGroups)
  const ready = deliveries.filter((o) => isReadyColumn(o.status)).sort(byReadyTime);
  const tableRows = tabRows.filter((r) => r.stage === 'tables');

  // ---- Sanduba (01/01, pedido do dono): todo toque vale na hora, sem a tarja "Desfazer" de 5 s (não voltar). A proteção que ficou
  // é a trava de clique repetido: 0,7 s no quadro todo e 3 s entre "Saiu para entrega" e "Confirmar entrega" do mesmo pedido ----
  /** Grava só se o pedido ainda estiver como na tela: outro aparelho pode ter cancelado ou mandado antes. */
  const sendNow = (list: DeliveryOrder[]) => {
    if (!list.length || !allowTap(list[0]!, Date.now(), list.slice(1).map((o) => o.id))) return false;
    list.forEach((o) => {
      const to = nextStep(o);
      const store = useDeliveryStore.getState();
      if (to && store.deliveryOrders.find((x) => x.id === o.id)?.status === o.status) store.updateDeliveryStatus(o.id, to);
    });
    return true;
  };
  const serveNow = (r: (typeof tabRows)[number]) => {
    if (!allowTap({ id: r.tab.id, status: 'PREPARING' }, Date.now())) return;
    const ids = new Set(r.pending.map((i) => i.id));
    const store = useTableStore.getState();
    store.orderItems.filter((i) => ids.has(i.id) && (i.status === 'RECEIVED' || i.status === 'IN_PREPARATION')).forEach((i) => store.updateOrderItemStatus(i.id, 'READY'));
  };
  const canPick = (o: DeliveryOrder) => sanduba && o.status === 'READY' && !isPickupOrder(o);
  const pickable = ready.filter(canPick);
  const chosen = pickable.filter((o) => picked.includes(o.id));
  const out = ready.filter((o) => o.status === 'OUT_FOR_DELIVERY');
  const sendChosen = () => { if (sendNow(chosen)) setPicked([]); };
  const finishOut = async () => {
    const ok = await confirm({ title: 'Finalizar entregas', message: `Marcar como entregues os pedidos que já saíram: ${out.map((o) => `#${o.order_number}`).join(', ')}?`, confirmText: 'Finalizar' });
    if (!ok) return;
    const store = useDeliveryStore.getState();
    const still = out.filter((o) => store.deliveryOrders.find((x) => x.id === o.id)?.status === 'OUT_FOR_DELIVERY');
    still.forEach((o) => store.updateDeliveryStatus(o.id, 'DELIVERED'));
    notify(still.length === 1 ? 'Entrega finalizada.' : `${still.length} entregas finalizadas.`, 'success');
  };
  const barButton = 'inline-flex !min-h-[34px] lg:!min-h-[32px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm font-bold lg:px-2 lg:text-[13px] 2xl:px-2.5 2xl:text-sm';
  // Altura fixa e sempre presente com entrega na coluna: se aparecesse e sumisse, os cartões andariam debaixo do dedo
  const readyBar = !sanduba || !ready.some((o) => !isPickupOrder(o)) ? null : chosen.length ? (
    <div key="marcados" className="flex h-[46px] shrink-0 items-end gap-2 px-2 lg:ml-auto lg:h-auto lg:gap-1.5 lg:px-0"><button type="button" onClick={() => setPicked([])} className={`${barButton} border border-line-strong bg-surface text-ink`}>Limpar</button><button type="button" onClick={sendChosen} className={`${barButton} flex-1 text-white lg:bg-[#F6BD4F] lg:text-[#111111] lg:hover:bg-[#FFD170] ${BOARD_TONES.ready.button}`}><Bike className="h-4 w-4" aria-hidden="true" />{chosen.length === 1 ? 'Saiu 1 entrega' : `Saíram ${chosen.length} entregas`}</button></div>
  ) : (
    <div key="acoes" className="flex h-[46px] shrink-0 items-end gap-2 px-2 lg:ml-auto lg:h-auto lg:gap-1.5 lg:px-0">
      <button type="button" disabled={!pickable.length} onClick={() => setPicked(pickable.map((o) => o.id))} className={`${barButton} flex-1 border border-[#6A3BB5] bg-surface text-[#542C93] disabled:opacity-50`}>Marcar prontos</button>
      <button type="button" disabled={!out.length} onClick={() => void finishOut()} className={`${barButton} flex-1 border border-emerald-700 bg-surface text-emerald-800 disabled:opacity-50`}><span className="sm:hidden lg:inline">Finalizar saídas</span><span className="hidden sm:inline lg:hidden">Finalizar os que saíram</span></button>
    </div>
  );
  const needOf = (r: (typeof tabRows)[number]): TableNeed => (isTabInClosing(r.tab) ? 'received' : r.table?.status === 'AGUARDANDO_CONTA' ? 'bill' : tabInfo(r.tab).ready > 0 ? 'ready' : r.pending.length ? 'preparing' : 'none');
  const summaryRows = sanduba ? tabRows.map((row) => ({ row, need: needOf(row), number: row.table?.number ?? 0 })).sort(byTableNeed) : [];
  const production = [
    ...inStage('production').map((order) => ({ since: order.created_at, latest: order.created_at, limit: etaMaxMinutes(settings, isPickupOrder(order)), table: false, card: () => orderCard(order, 'production') })),
    ...tabRows.filter((r) => r.stage === 'production').map((row) => ({ since: row.since, latest: row.waitingOrders.map((o) => o.created_at).sort(newestFirst)[0] ?? row.since, limit: etaMaxMinutes(settings, true), table: !isLocalTable(row.table), card: () => (sanduba ? tableTicket(row) : tabCard(row, 'production')) })),
  ].sort((a, b) => (sanduba ? newestFirst(a.latest, b.latest) : a.since.localeCompare(b.since)));
  // O consumo no local vem do cardápio e não ocupa mesa do salão: fica no lado do cardápio
  const productionSide = (title: string, table: boolean, empty: string) => {
    const cards = production.filter((p) => p.table === table);
    return { title, count: cards.length, empty, cards: cards.map((p) => p.card()) };
  };
  useNewOnTop(production[0]?.latest, sanduba);
  const groups = readyGroups(ready);
  useSteadyOrder(groups.flatMap((g) => g.orders.map((o) => o.id)), sanduba);
  // O mais novo fica em cima, então o atrasado pode estar lá embaixo: o aviso do cabeçalho leva até ele
  const late = desktop ? production.filter((p) => deadline(p.since, p.limit, now).level === 'late').length : 0;
  const showLate = () => {
    const cards = [...(board.ref.current?.querySelectorAll<HTMLElement>('[data-late]') ?? [])];
    cards.sort((a, b) => Date.parse(a.dataset.late!) - Date.parse(b.dataset.late!))[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const goDelivery = (o: DeliveryOrder) => (go ? () => { if (isDineInOrder(o)) focusOrderKind('DINE_IN'); go('delivery'); } : undefined);
  const openOrder = (o: DeliveryOrder) => (sanduba ? () => setOpened(o.id) : goDelivery(o));
  const openTable = (tab: Tab, bill: boolean) => (goTable && tab.table_id ? () => goTable(tab.table_id, bill ? 'cashier' : 'waiter') : undefined);

  const orderCard = (o: DeliveryOrder, tone: BoardTone) => {
    const pickup = isPickupOrder(o);
    const stage = orderStage(o.status);
    const run = stage === 'production'
      ? () => void advance(o.status === 'PREPARING' ? o : { ...o, status: 'PREPARING' }).then((ok) => { if (ok) notify(`Pedido #${o.order_number} foi para o quadro Prontos para entrega.`, 'success'); })
      : () => void advance(o);
    const label = stage === 'production' ? sendLabel(o) : stage === 'out' ? 'Confirmar entrega' : pickup ? (isDineInOrder(o) ? 'Concluir pedido' : 'Cliente retirou') : 'Saiu para entrega';
    const Ticket = sanduba ? CompactTicket : OrderTicket;
    const flags = sanduba ? orderFlags(o) : null;
    const wait = sanduba && stage === 'ready' ? readyWait(o.ready_at, now) : null;
    const told = sanduba ? clientNotice(o, whatsappMessages, lineNumbers, now) : null;
    return (
      <Ticket
        key={o.id}
        tone={tone}
        icon={pickup ? ShoppingBag : Bike}
        title={sanduba ? `#${o.order_number}` : `Pedido #${o.order_number}`}
        subtitle={o.customer_name}
        since={o.created_at}
        items={o.items}
        onOpen={openOrder(o)}
        limit={stage === 'production' ? { minutes: etaMaxMinutes(settings, pickup), now } : undefined}
        footer={<>
          <span>{deliveryPaymentLabel(o.payment_method, o.order_type)}</span>
          <StatusTag kind={o.paid_at ? 'ready' : 'reserved'}>{o.paid_at ? 'Pago' : 'A receber'}</StatusTag>
          {flags?.change && <span className="whitespace-nowrap rounded-sm bg-amber-100 px-1.5 font-bold text-amber-900">{flags.change}</span>}
        </>}
        action={{ label, run: sanduba ? () => { sendNow([o]); } : run, done: stage === 'out' }}
        pick={canPick(o) ? { checked: picked.includes(o.id), toggle: () => setPicked((list) => (list.includes(o.id) ? list.filter((id) => id !== o.id) : [...list, o.id])) } : undefined}
        notice={stage === 'out' ? sanduba
          ? ['Saiu', o.dispatched_at && ` ${hour(o.dispatched_at)}`, o.driver_name && ` · ${o.driver_name}`].filter(Boolean).join('')
          : `Saiu para entrega${o.dispatched_at ? ` às ${hour(o.dispatched_at)}` : ''}${o.driver_name ? ` com ${o.driver_name}` : ''}` : undefined}
      >
        <span className={`flex items-start gap-1.5 text-sm text-ink-secondary ${sanduba ? 'min-w-0 leading-snug' : 'mt-2.5'}`}>
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {pickup ? localOrderLabel(o) : [`${o.address_street}, ${o.address_number}`, o.address_neighborhood, sanduba && stage === 'ready' && o.address_complement].filter(Boolean).join(' · ')}
        </span>
        {wait && <span className={`rounded-sm px-1.5 text-sm font-bold ${LEVEL[wait.level].chip}`}>Pronto há {formatElapsedMinutes(o.ready_at!, now)}</span>}
        {told && <span title="Mensagem automática no WhatsApp do cliente" className={`flex items-center gap-1 whitespace-nowrap rounded-sm text-sm font-bold ${told.level === 'ok' ? 'text-emerald-800' : `px-1.5 ${LEVEL[told.level].chip}`}`}>{told.level === 'ok' ? <CheckCheck className="h-4 w-4 shrink-0" aria-hidden="true" /> : <MessageSquareText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}{told.text}</span>}
        {flags?.message && <span title={flags.message} className="flex items-center gap-1 rounded-sm bg-amber-100 px-1.5 text-sm font-bold text-amber-900"><MessageSquareText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Tem recado</span>}
      </Ticket>
    );
  };

  const tabCard = (r: (typeof tabRows)[number], tone: BoardTone) => {
    const bill = r.table?.status === 'AGUARDANDO_CONTA';
    const info = tabInfo(r.tab);
    const cooking = r.stage === 'production';
    return (
      <OrderTicket
        key={r.tab.id}
        tone={tone}
        icon={UtensilsCrossed}
        title={tableLabel(r.table)}
        subtitle={r.name ?? 'Salão'}
        since={r.since}
        items={cooking ? r.pending : r.items}
        onOpen={openTable(r.tab, bill)}
        limit={cooking ? { minutes: SALON_PRODUCTION_MINUTES, now } : undefined}
        footer={cooking ? undefined : <>
          <StatusTag kind={bill ? 'bill' : info.ready > 0 ? 'ready' : 'occupied'}>{bill ? 'Conta pedida' : info.ready > 0 ? `${info.ready} para levar à mesa` : r.items.length ? 'Consumindo' : 'Sem pedido'}</StatusTag>
          <span>aberta há {formatElapsedMinutes(r.tab.opened_at, now)}</span>
        </>}
        action={cooking ? { label: 'Pronto para servir', run: () => {
          r.pending.forEach((i) => updateOrderItemStatus(i.id, 'READY'));
          notify(`${tableLabel(r.table)}: pedido pronto para levar.`, 'success');
        } } : undefined}
      />
    );
  };

  /** Sanduba: a mesa na produção, com tudo o que falta e quem lançou. */
  const tableTicket = (r: (typeof tabRows)[number]) => (
    <CompactTicket
      key={r.tab.id}
      tone="production"
      icon={UtensilsCrossed}
      title={tableLabel(r.table)}
      subtitle={[r.name, ...new Set(r.waitingOrders.map((o) => firstName(orderAuthorLabel(o, names, me))))].filter(Boolean).join(' · ') || 'Salão'}
      since={r.since}
      items={r.pending}
      onOpen={openTable(r.tab, false)}
      limit={{ minutes: etaMaxMinutes(settings, true), now }}
      action={{ label: 'Pronto para servir', run: () => serveNow(r) }}
    />
  );

  /** Sanduba: mesa em uma linha (número, situação e tempo). Tocar abre a conta. */
  const tableSummary = ({ row: r, need }: (typeof summaryRows)[number]) => {
    const local = isLocalTable(r.table);
    // O garçom recebeu e a conta mudou depois (senão a mesa já teria fechado sozinha): a operadora confere
    const received = need === 'received'
      ? [`${firstName(staffNameOf(r.tab.payment_received_by, names, me)) || 'Garçom'} recebeu`, r.tab.payment_received_method && (METHOD_LABELS[r.tab.payment_received_method] ?? r.tab.payment_received_method)].filter(Boolean).join(' · ')
      : null;
    const label = received ?? (need === 'bill' ? 'Conta pedida' : need === 'ready' ? `${tabInfo(r.tab).ready} para levar` : need === 'preparing' ? 'Em preparo' : r.items.length ? 'Consumindo' : 'Sem pedido');
    const open = openTable(r.tab, need === 'received' || need === 'bill');
    if (desktop) {
      const look = need === 'received' ? 'bg-emerald-700 text-white' : need === 'bill' ? 'bg-amber-300 text-[#111111]' : need === 'ready' ? 'bg-emerald-100 text-emerald-900' : r.items.length ? 'bg-surface text-ink' : 'bg-surface text-ink-muted';
      const title = local ? r.name ?? 'Consumo local' : tableLabel(r.table);
      return (
        <li key={r.tab.id} className={`min-w-0 overflow-hidden rounded-lg shadow-card ${look} ${local || received ? 'col-span-2' : ''}`}>
          <button type="button" onClick={open} disabled={!open} aria-label={`${title}, ${label}`} title={[title, r.name, label].filter(Boolean).join(' · ')} className="block min-h-[62px] w-full px-2 py-1.5 text-left enabled:hover:bg-black/5">
            <span className="flex items-baseline justify-between gap-1">
              <span className={`min-w-0 truncate font-bold leading-tight ${local ? 'text-lg' : 'text-[21px]'}`}>{local ? title : String(r.table?.number ?? '').padStart(2, '0')}</span>
              <span className="shrink-0 whitespace-nowrap text-sm font-semibold">{formatElapsedMinutes(r.tab.opened_at, now)}</span>
            </span>
            <span className="block truncate text-[13px] font-bold leading-tight min-[1340px]:text-[14.5px]">{local ? `Consumo local · ${label}` : label}</span>
            {!local && r.name && <span className="block truncate text-[13px] leading-tight">{r.name}</span>}
          </button>
          {received && canClose && r.table && (
            <div className="px-2 pb-2"><button type="button" onClick={() => void confirmReceived(r.table!, r.tab, names, open)} className="min-h-[34px] w-full rounded-md bg-white px-2 text-[15px] font-bold text-emerald-900 hover:bg-emerald-50">Conferir e encerrar</button></div>
          )}
        </li>
      );
    }
    return (
      <li key={r.tab.id} className={`overflow-hidden rounded-lg border-l-[6px] bg-surface shadow-card ${BOARD_TONES.neutral.accent}`}>
        <button type="button" onClick={open} disabled={!open} className="flex min-h-[44px] w-full items-center gap-2 px-3 py-1 text-left lg:min-h-[40px] enabled:hover:bg-surface-soft">
          <span className="min-w-[4.75rem] flex-1">
            <span className="block truncate text-lg font-bold leading-tight text-ink">{local ? r.name ?? 'Consumo local' : tableLabel(r.table)}</span>
            {(local || r.name) && <span className="block truncate text-sm text-ink-secondary">{local ? 'Consumo local' : r.name}</span>}
          </span>
          <span className="flex min-w-0 shrink [&>*]:block [&>*]:max-w-full [&>*]:truncate" title={label}><StatusTag kind={need === 'received' || need === 'ready' ? 'ready' : need === 'bill' ? 'bill' : need === 'preparing' ? 'preparing' : 'occupied'}>{label}</StatusTag></span>
          <span className="min-w-[3.25rem] shrink-0 whitespace-nowrap text-right font-mono text-sm font-semibold text-ink-secondary">{formatElapsedMinutes(r.tab.opened_at, now)}</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
        </button>
        {received && canClose && r.table && (
          <div className="px-3 pb-2">
            <button type="button" onClick={() => void confirmReceived(r.table!, r.tab, names, open)} className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md bg-emerald-700 px-3 text-[15px] lg:min-h-[34px] font-bold text-white transition-colors hover:bg-emerald-800">Conferir e encerrar</button>
          </div>
        )}
      </li>
    );
  };

  const openedOrder = opened ? activeDeliveries.find((o) => o.id === opened) : undefined;

  const searchField = (
    <label className="relative block min-w-0">
      <span className="sr-only">Buscar mesa, cliente ou pedido</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar pedido, cliente ou mesa" className="min-h-[36px] w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-sm focus:border-brand-500 focus:outline-none" />
    </label>
  );

  return (
    <div className={`space-y-3 ${sanduba ? 'lg:!mt-0' : ''}`}>
      {searchSlot && createPortal(searchField, searchSlot)}
      {/* Sanduba (01/01): a busca sobe para o topo e esta linha some; "Lançar entrega" repetia o "Novo pedido" */}
      <div className={`board-search flex flex-wrap items-center gap-3 ${sanduba && searchSlot ? 'lg:hidden' : ''}`}>
        {!sanduba && <NewOrderButton label="Lançar entrega ou retirada" className="btn-secondary min-h-[40px] px-3.5" />}
        <div className={`min-w-0 flex-1 sm:max-w-sm ${searchSlot ? (sanduba ? 'lg:hidden' : '2xl:hidden') : ''}`}>{searchField}</div>
        {!sanduba && awaiting.length > 0 && (
          <button type="button" onClick={go ? () => go('delivery') : undefined} className="min-h-[40px] rounded-md bg-amber-50 px-3 text-sm font-semibold text-amber-900">
            {awaiting.length} aguardando pagamento: {awaiting.map((o) => `#${o.order_number}`).join(', ')}
          </button>
        )}
      </div>
      {openedOrder && <DeliveryOrderDialog order={openedOrder} onClose={() => setOpened(null)} onDelivery={goDelivery(openedOrder)} />}
      <div ref={board.ref} style={board.style} className={`grid grid-cols-1 ${sanduba ? 'gap-2.5 lg:!mt-0 lg:gap-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.1fr)_minmax(0,0.75fr)] xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1.1fr)_minmax(0,0.72fr)]' : 'gap-3 lg:grid-cols-3'}`}>
        <BoardColumn dense={sanduba} height={columnHeight} title="Em produção" icon={ChefHat} tone="production" sides={splitProduction ? [productionSide('Cardápio', false, 'Nenhum pedido do cardápio agora.'), productionSide('Mesas', true, 'Nenhuma mesa esperando preparo.')] : undefined} action={late > 0 && <button type="button" onClick={showLate} title="Mostrar o pedido mais atrasado" className="!min-h-[28px] shrink-0 whitespace-nowrap rounded-md bg-white px-2.5 text-[15px] font-bold text-rose-700 hover:bg-rose-50">{late === 1 ? '1 atrasado' : `${late} atrasados`}</button>} bar={sanduba && awaiting.length > 0 && (
          <button type="button" onClick={go ? () => go('delivery') : undefined} className="mx-2 mt-2 !min-h-[32px] shrink-0 rounded-md bg-amber-100 px-3 text-left text-sm font-bold text-amber-900">{awaiting.length} aguardando pagamento: {awaiting.map((o) => `#${o.order_number}`).join(', ')}</button>
        )} count={production.length} empty={term ? 'Nada encontrado aqui.' : loaded ? 'Nenhum pedido em produção. Os novos aparecem aqui sozinhos.' : 'Carregando os pedidos...'}>
          {!splitProduction && production.map((p) => p.card())}
        </BoardColumn>
        <BoardColumn dense={sanduba} height={columnHeight} title="Prontos para entrega" icon={PackageCheck} tone="ready" shortTitle={sanduba ? 'Prontos' : undefined} action={desktop && readyBar} bar={!desktop && readyBar} count={ready.length} empty={term ? 'Nada encontrado aqui.' : 'Toque em "Mandar para entrega" na produção e o pedido vem para cá.'}>
          {sanduba ? groups.map((g) => <Fragment key={g.title}><GroupTitle title={g.title} count={g.orders.length} />{g.orders.map((o) => orderCard(o, 'ready'))}</Fragment>) : ready.map((o) => orderCard(o, 'ready'))}
        </BoardColumn>
        <BoardColumn dense={sanduba} height={columnHeight} title="Mesas" icon={UtensilsCrossed} tone="neutral" tiles={desktop} count={sanduba ? summaryRows.length : tableRows.length} empty={term ? 'Nada encontrado aqui.' : sanduba ? 'Nenhuma mesa aberta.' : 'Nenhuma mesa servida ou esperando a conta.'}>
          {sanduba ? summaryRows.map(tableSummary) : tableRows.map((r) => tabCard(r, 'neutral'))}
        </BoardColumn>
      </div>
    </div>
  );
}
