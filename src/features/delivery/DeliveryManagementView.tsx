import {
  BadgeCheck,
  Bike,
  CheckCheck,
  ChefHat,
  ChevronDown,
  Clock3,
  DollarSign,
  Flame,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Navigation,
  PackageCheck,
  PauseCircle,
  Pencil,
  PlayCircle,
  Printer,
  QrCode,
  Send,
  ShoppingBag,
  Trash2,
  Banknote,
  CreditCard
} from 'lucide-react';
import { BRAND } from '../../lib/brand';
import { isDeliveryManuallyClosed } from '../../lib/storeHours';
import { etaMaxMinutes } from '../../lib/eta';
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { lazyNamed } from '../../lib/lazyWithReload';
import { DriverPayoutsView } from './DriverPayoutsView';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { EmptyState } from '../../components/ui/EmptyState';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { PageHeader } from '../../components/ui/PageHeader';
import { SectionTabs } from '../../components/ui/SectionTabs';
import { StatusTag } from '../../components/ui/StatusTag';
import { deliveryPaymentLabel, getDeliveryStatusConfig, hasGrillItems, isDineInOrder, isPickupOrder, clearOrderKindFocus, orderKind, peekOrderKindFocus, type OrderKind } from '../../lib/deliveryStatus';
import { formatBRL, formatDoneness } from '../../lib/formatters';
import { buildWhatsAppLink } from '../../lib/whatsapp';
import { renderWhatsAppTemplate, resolveWhatsAppTemplates, whatsAppVariables } from '../../lib/whatsappTemplates';
import { useAuthStore } from '../../stores/useAuthStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { DeliveryOrder, WhatsAppEvent, WhatsAppMessage } from '../../types/domain';
import { publicAppUrl } from '../../lib/publicUrl';

type DeliveryFilter = 'ALL_ACTIVE' | 'AWAITING_PAYMENT' | 'READY' | 'OUT_FOR_DELIVERY' | 'DELIVERED';

const EVENT_LABEL: Record<WhatsAppMessage['event'], string> = {
  PAYMENT_LINK: 'Link de pagamento',
  REFUNDED: 'Pagamento devolvido',
  CONFIRMED: 'Confirmação',
  PAID: 'PIX recebido',
  PREPARING: 'Na brasa',
  READY: 'Pronto',
  OUT_FOR_DELIVERY: 'Saiu para entrega',
  DELIVERED: 'Entregue',
  CANCELLED: 'Cancelamento',
};

const MESSAGE_STATUS_LABEL: Record<WhatsAppMessage['status'], string> = {
  SENT: 'enviada',
  FAILED: 'falhou',
  SKIPPED: 'desligada',
  PENDING: 'na fila',
  SENDING: 'na fila',
};

/** Mensagem que o botão manual de WhatsApp abre, conforme a etapa do pedido. */
const MANUAL_EVENT: Partial<Record<DeliveryOrder['status'], WhatsAppEvent>> = {
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
};

// "Pronto" só é mensagem de retirada; no delivery o cliente é avisado quando sai
function manualEvent(order: DeliveryOrder): WhatsAppEvent {
  if (order.status === 'READY' && isPickupOrder(order)) return 'READY';
  return MANUAL_EVENT[order.status] ?? 'CONFIRMED';
}

/** A primeira aba é o quadro com produção e prontos lado a lado (Sanduba, 21/12; Sabor da Carne, 27/12); quem saiu fica nos prontos até confirmar a entrega. */
/** Só o Sanduba diz "Em preparo" para tudo; na Sabor da Carne o pedido com espeto continua "Na brasa". */
const alwaysPreparing = BRAND.id === 'pontox';
const isInProduction = (status: DeliveryOrder['status']) => status === 'CONFIRMED' || status === 'PREPARING' || status === 'READY' || status === 'OUT_FOR_DELIVERY';

const timeOf = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null);
const minutesSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));

/** Quando o pedido entrou na etapa atual (para "Na brasa · 12 min"). */
function stageStart(order: DeliveryOrder): string {
  if (order.status === 'READY') return order.ready_at ?? order.created_at;
  if (order.status === 'OUT_FOR_DELIVERY') return order.dispatched_at ?? order.created_at;
  if (order.status === 'DELIVERED') return order.delivered_at ?? order.created_at;
  if (order.status === 'AWAITING_PAYMENT') return order.created_at;
  return order.preparing_at ?? order.confirmed_at ?? order.created_at;
}

/** Pago pelo Mercado Pago: desfazer ou devolver é só por lá. */
const isPaidOnline = (order: DeliveryOrder) => Boolean(order.paid_at && (order as { pix_provider_id?: string | null }).pix_provider_id);

/** Pagamento numa linha: "PIX", "PIX · pago 20:06", "Dinheiro · troco p/ R$ 100 · receber na entrega". */
function paymentLine(order: DeliveryOrder): string {
  const pickup = isPickupOrder(order);
  const parts = [deliveryPaymentLabel(order.payment_method, order.order_type)];
  if (order.cash_change_for) parts.push(`troco p/ ${formatBRL(order.cash_change_for)}`);
  if (order.paid_at) parts.push(`pago ${timeOf(order.paid_at)}`);
  else if (order.status === 'AWAITING_PAYMENT') parts.push('aguardando pagamento');
  else if (order.payment_method === 'PIX') return parts.join(' · ');
  else parts.push(isDineInOrder(order) ? 'receber no local' : pickup ? 'receber na retirada' : 'receber na entrega');
  return parts.join(' · ');
}

/** Hora de cada etapa já registrada (na brasa, pronto, saiu, entregue/retirado). */
function StatusTimeline({ order }: { order: DeliveryOrder }) {
  const pickup = isPickupOrder(order);
  const steps = [
    { label: hasGrillItems(order) ? 'Na brasa' : 'Em preparo', at: order.status === 'AWAITING_PAYMENT' ? null : order.preparing_at ?? order.confirmed_at ?? order.created_at },
    { label: 'Pronto', at: order.ready_at },
    ...(pickup ? [] : [{ label: 'Saiu', at: order.dispatched_at }]),
    { label: pickup ? 'Retirado' : 'Entregue', at: order.delivered_at },
    { label: 'Cancelado', at: order.cancelled_at },
  ].filter((s) => s.at);
  return (
    <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-muted tabular-nums" aria-label="Horário de cada etapa">
      {steps.map((s) => <span key={s.label}>{s.label} {timeOf(s.at)}</span>)}
    </p>
  );
}

/** Situação das mensagens automáticas enviadas ao cliente. */
function WhatsAppStatus({ messages, onRetry }: { messages: WhatsAppMessage[]; onRetry: (id: string) => void }) {
  if (messages.length === 0) return null;
  const ordered = [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Mensagens automáticas de WhatsApp">
      {ordered.map((m) => (
        <li key={m.id} title={m.last_error ?? undefined} className={`inline-flex items-center gap-1 rounded-sm border px-2 py-1 text-[13px] font-semibold ${m.status === 'SENT' ? 'bg-emerald-50 text-emerald-800' : m.status === 'FAILED' ? 'bg-rose-50 text-rose-800' : 'border-line bg-surface-muted text-ink-muted'}`}>
          <MessageCircle className="h-3 w-3" aria-hidden="true" />
          {EVENT_LABEL[m.event] ?? m.event}: {MESSAGE_STATUS_LABEL[m.status]}
          {m.status === 'FAILED' && <button type="button" className="ml-1 underline" onClick={() => onRetry(m.id)}>reenviar</button>}
        </li>
      ))}
    </ul>
  );
}

import { RefundNotices } from './RefundNotices';
import { useCancelDeliveryOrder } from './useCancelDeliveryOrder';
import { useReprintDelivery } from '../orders/useReprintDelivery';
import { isEditableOrder } from '../orders/staffOrder';
import { useAdvanceDelivery, useNewOnTop, useSteadyOrder } from './useAdvanceDelivery';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { BoardColumn, GroupTitle } from '../orders/BoardColumn';
import { NewOrderButton } from '../orders/NewOrderButton';
import { DriverLinkButton } from '../courier/DriverLinkButton';
import { byReadyTime, isReadyColumn, newestFirst, orderStage, readyGroups, sendLabel } from '../orders/orderBoard';
import { useShiftStore } from '../../stores/useShiftStore';
import { KDSElapsedTimer, LEVEL_STRIP, useNow } from '../kds/KDSElapsedTimer';

const StaffOrderDialog = lazyNamed(() => import('../orders/StaffOrderDialog'), 'StaffOrderDialog');

export const DeliveryManagementView: React.FC = () => {
  const { notify } = useFeedback();
  const confirm = useConfirm();
  const { deliveryOrders, ordersLoaded, updateDeliveryStatus, markDeliveryPaid, whatsappMessages, retryWhatsAppMessage } = useDeliveryStore();
  const { currentProfile } = useAuthStore();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const [activeTab, setActiveTab] = useState<'orders' | 'payouts'>('orders');
  const [openCards, setOpenCards] = useState<Record<string, boolean>>({});
  const toggleCard = (id: string) => setOpenCards((current) => ({ ...current, [id]: !current[id] }));
  const now = useNow();

  const isDeliveryClosed = isDeliveryManuallyClosed(new Date(now), settings.delivery_cutoff_time, settings.updated_at);

  const handleToggleDelivery = () => {
    if (isDeliveryClosed) {
      updateSettings({ delivery_cutoff_time: null });
      notify('Delivery reaberto com sucesso. Novos pedidos liberados no cardápio.', 'success');
    } else {
      updateSettings({ delivery_cutoff_time: '00:00:00' });
      notify('Delivery encerrado para novos pedidos. O salão continua aberto normalmente.', 'success');
    }
  };
  // Entregador abre direto nos pedidos prontos para sair
  const [filter, setFilter] = useState<DeliveryFilter>(() => (currentProfile.role === 'ENTREGADOR' ? 'READY' : 'ALL_ACTIVE'));
  // Mensagens que falharam por instabilidade da API ficam "na fila": tenta de novo a cada minuto
  const hasPendingWhatsApp = whatsappMessages.some((m) => m.status === 'PENDING');
  useEffect(() => {
    if (!isSupabaseConfigured || !hasPendingWhatsApp) return;
    const timer = window.setInterval(() => { void supabase.rpc('wake_whatsapp_dispatch'); }, 60_000);
    return () => window.clearInterval(timer);
  }, [hasPendingWhatsApp]);

  // Mesma regra do banco (cancel_delivery_order)
  const canCancel = ['MASTER', 'GERENTE', 'CAIXA'].includes(currentProfile.role);
  const canManage = ['MASTER', 'GERENTE'].includes(currentProfile.role);

  // Tipo do pedido: entregador vê só as entregas
  const [kindFilter, setKindFilter] = useState<OrderKind | 'ALL'>(() => peekOrderKindFocus() ?? (currentProfile.role === 'ENTREGADOR' ? 'DELIVERY' : 'ALL'));
  useEffect(() => { clearOrderKindFocus(); }, []);
  const typedOrders = deliveryOrders.filter((order) => (kindFilter === 'ALL' ? orderKind(order) !== 'DINE_IN' : orderKind(order) === kindFilter));
  const openShift = useShiftStore((s) => (s.currentShift?.status === 'ABERTO' ? s.currentShift : null));
  const openShiftId = openShift?.id ?? null;
  const shiftsHistory = useShiftStore((s) => s.shiftsHistory);
  const closedShiftIds = useMemo(() => new Set(shiftsHistory.filter((sh) => sh.status === 'FECHADO').map((sh) => sh.id)), [shiftsHistory]);

  // Pedidos de turnos encerrados ou com mais de 6 horas não devem aparecer como pendentes nas abas ativas do dia seguinte
  const isOrderActiveInCurrentSession = (o: DeliveryOrder) => {
    if (o.status === 'DELIVERED' || o.status === 'CANCELLED') return false;
    const hoursAgo = (Date.now() - new Date(o.created_at).getTime()) / (1000 * 60 * 60);
    // Pedidos feitos há mais de 6 horas pertencem a turnos anteriores e não ficam pendentes acumulados no dia seguinte
    if (hoursAgo >= 6) return false;
    if (openShiftId) {
      return !o.shift_id || o.shift_id === openShiftId;
    }
    // Turno fechado: se tem shift_id de turno encerrado, é de turno anterior
    if (o.shift_id && closedShiftIds.has(o.shift_id)) return false;
    return !o.shift_id;
  };

  const isDeliveredHere = (o: DeliveryOrder) => {
    if (o.status !== 'DELIVERED') return false;
    const hoursAgo = (Date.now() - new Date(o.created_at).getTime()) / (1000 * 60 * 60);
    if (openShiftId) return hoursAgo < 16 && (!o.shift_id || o.shift_id === openShiftId);
    return hoursAgo < 16;
  };

  const filteredOrders = typedOrders.filter((order) => {
    if (filter === 'ALL_ACTIVE') return isOrderActiveInCurrentSession(order) && isInProduction(order.status);
    if (filter === 'AWAITING_PAYMENT') return isOrderActiveInCurrentSession(order) && order.status === 'AWAITING_PAYMENT';
    if (filter === 'READY') return isOrderActiveInCurrentSession(order) && order.status === 'READY';
    if (filter === 'OUT_FOR_DELIVERY') return isOrderActiveInCurrentSession(order) && order.status === 'OUT_FOR_DELIVERY';
    if (filter === 'DELIVERED') return isDeliveredHere(order);
    return true;
  });

  const handleAdvanceStatus = useAdvanceDelivery();

  const { cancel: handleCancelOrder } = useCancelDeliveryOrder();
  const { reprint, busy: reprinting } = useReprintDelivery();
  const [editing, setEditing] = useState<DeliveryOrder | null>(null);

  // Mesmo texto das mensagens automáticas (Configurações → WhatsApp), aberto no WhatsApp da loja
  const sendWhatsAppUpdate = (order: DeliveryOrder) => {
    const template = resolveWhatsAppTemplates(settings.whatsapp_templates)[manualEvent(order)];
    const msg = renderWhatsAppTemplate(template.text, whatsAppVariables(order, settings.name, publicAppUrl()));
    window.open(buildWhatsAppLink(order.phone, msg), '_blank', 'noopener,noreferrer');
  };

  // Pedido parado no PIX: reabre a página do pedido (com o QR do PIX) no WhatsApp do cliente
  const resendPixLink = (order: DeliveryOrder) => {
    const vars = whatsAppVariables(order, settings.name, publicAppUrl());
    const msg = `Olá, ${order.customer_name.trim().split(' ')[0]}! Seu pedido #${order.order_number} está aguardando o pagamento. Pague por aqui: ${vars.link}`;
    // Lançado sem WhatsApp: não há para quem abrir a conversa
    if (!order.phone) { void navigator.clipboard?.writeText(vars.link ?? '').then(() => notify('Link de pagamento copiado.', 'success')); return; }
    window.open(buildWhatsAppLink(order.phone, msg), '_blank', 'noopener,noreferrer');
  };

  /** Ação principal do cartão (48px), conforme a etapa. */
  const mainAction = (order: DeliveryOrder): { label: string; short: string; icon: typeof Bike; tone: string; run: () => void } | null => {
    const pickup = isPickupOrder(order);
    const advance = () => void handleAdvanceStatus(order);
    switch (order.status) {
      case 'AWAITING_PAYMENT': return { label: order.phone ? 'Enviar link de pagamento' : 'Copiar link de pagamento', short: 'Link', icon: Send, tone: 'btn-secondary', run: () => resendPixLink(order) };
      case 'CONFIRMED': return { label: 'Iniciar preparo', short: 'Preparar', icon: BRAND.id === 'pontox' ? ChefHat : Flame, tone: 'btn-primary', run: advance };
      case 'PREPARING': return { label: sendLabel(order), short: 'Pronto', icon: PackageCheck, tone: 'btn-success', run: advance };
      case 'READY': return pickup ? { label: isDineInOrder(order) ? 'Concluir pedido' : 'Cliente retirou', short: isDineInOrder(order) ? 'Concluir' : 'Retirou', icon: CheckCheck, tone: 'btn-success', run: advance } : { label: 'Saiu para entrega', short: 'Saiu', icon: Bike, tone: 'btn-primary', run: advance };
      case 'OUT_FOR_DELIVERY': return { label: 'Confirmar entrega', short: 'Entregue', icon: CheckCheck, tone: 'btn-success', run: advance };
      default: return null;
    }
  };

  // Cancelado com o dinheiro já recebido: alguém precisa devolver (o aviso some quando o Mercado Pago confirma a devolução)
  const toRefund = deliveryOrders.filter((o) => o.status === 'CANCELLED' && isPaidOnline(o));

  const countActive = typedOrders.filter((o) => isOrderActiveInCurrentSession(o) && isInProduction(o.status)).length;
  const countAwaiting = typedOrders.filter((o) => isOrderActiveInCurrentSession(o) && o.status === 'AWAITING_PAYMENT').length;
  const countReady = typedOrders.filter((o) => isOrderActiveInCurrentSession(o) && o.status === 'READY').length;
  const countDispatched = typedOrders.filter((o) => isOrderActiveInCurrentSession(o) && o.status === 'OUT_FOR_DELIVERY').length;
  const countDelivered = typedOrders.filter(isDeliveredHere).length;

  const renderCard = (order: DeliveryOrder) => {
    const isPickup = isPickupOrder(order);
    const status = getDeliveryStatusConfig(order.status, order.order_type);
    const isActive = order.status !== 'DELIVERED' && order.status !== 'CANCELLED';
    const eta = etaMaxMinutes(settings, isPickup);
    const elapsed = minutesSince(order.created_at, now);
    // Passou da previsão de Configurações (entrega ou retirada)
    const lateBy = isActive && order.status !== 'AWAITING_PAYMENT' ? Math.max(0, elapsed - eta) : 0;
    const level = !isActive ? null : lateBy > 0 ? 'urgent' : elapsed >= eta * 0.75 ? 'warning' : 'ok';
    const itemCount = order.items.reduce((s, i) => s + i.quantity, 0);
    const action = mainAction(order);
    const isOpen = Boolean(openCards[order.id]);

    return (
      <li key={order.id} className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-3 shadow-xs">
        {/* Tudo do pedido à vista: número e hora, cliente, endereço, pagamento e o próximo passo */}
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-muted text-ink-secondary" aria-hidden="true">
            {isPickup ? <ShoppingBag className="h-[18px] w-[18px]" /> : <Bike className="h-[18px] w-[18px]" />}
          </span>
          <span className="min-w-0 flex-1">
            <h4 className="truncate text-base font-bold leading-tight text-ink">Pedido #{order.order_number}</h4>
            <span className="block truncate text-xs text-ink-muted">{isPickup ? (isDineInOrder(order) ? 'Consumir no local' : 'Retirada no balcão') : 'Entrega'} · {order.status === 'PREPARING' && (alwaysPreparing || !hasGrillItems(order)) ? 'Em preparo' : status.label}</span>
          </span>
          <span className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-mono text-sm font-semibold ${level === 'urgent' ? 'bg-rose-50 text-rose-700' : level === 'warning' ? 'bg-amber-50 text-amber-800' : 'bg-surface-muted text-ink-secondary'}`} title={isActive ? `${elapsed} min desde o pedido` : undefined}>
            <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />{timeOf(order.created_at)}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2 text-[15px]">
          <span className="min-w-0 truncate font-semibold text-ink">{order.customer_name}</span>
          {order.phone ? <a href={`tel:${order.phone.replace(/\D/g, '')}`} className="shrink-0 font-mono text-sm text-ink-secondary hover:text-ink">{order.phone}</a> : <span className="shrink-0 text-sm text-ink-muted">Sem WhatsApp</span>}
        </div>

        {!isPickup && (
          <div className="flex items-center gap-2 rounded-md border border-line px-2.5 py-2">
            <MapPin className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-sm leading-snug text-ink">
              <strong className="font-semibold">{order.address_street}, {order.address_number}</strong>
              {order.address_neighborhood && ` · ${order.address_neighborhood}`}
              {order.address_complement && <span className="block text-ink-muted">{order.address_complement}</span>}
              {order.address_reference && <span className="block text-amber-800">Ref: {order.address_reference}</span>}
              {order.notes && <span className="block font-semibold text-amber-800">Recado: {order.notes}</span>}
            </span>
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([`${order.address_street}, ${order.address_number}`, order.address_neighborhood, settings.address].filter(Boolean).join(', '))}`}
              target="_blank" rel="noreferrer" className="btn-secondary h-9 min-h-0 w-9 shrink-0 justify-center px-0" aria-label={`Abrir o endereço de ${order.customer_name} no mapa`} title="Abrir no mapa">
              <Navigation className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-ink-secondary">
            {order.payment_method === 'DINHEIRO' ? <Banknote className="h-4 w-4 shrink-0" aria-hidden="true" /> : order.payment_method === 'PIX' ? <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" /> : <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />}
            <span>{deliveryPaymentLabel(order.payment_method, order.order_type)}{order.cash_change_for ? ` · troco p/ ${formatBRL(order.cash_change_for)}` : ''}</span>
            {order.paid_at
              ? <StatusTag kind="ready">Pago</StatusTag>
              : order.status === 'AWAITING_PAYMENT' ? <StatusTag kind="preparing">Aguardando</StatusTag>
              : order.status !== 'CANCELLED' && <StatusTag kind="reserved">A receber</StatusTag>}
          </span>
          <span className="shrink-0 font-mono text-base font-bold text-ink">{formatBRL(order.total)}</span>
        </div>

        <div className="flex gap-2">
          {action && (
            <button type="button" onClick={action.run} className={`${action.tone} min-h-[44px] min-w-0 flex-1 px-2 text-[15px] font-semibold leading-tight sm:whitespace-nowrap sm:px-3`}>
              <action.icon className="h-4 w-4" aria-hidden="true" />{action.label}
            </button>
          )}
          <button type="button" onClick={() => toggleCard(order.id)} aria-expanded={isOpen} className={`btn-secondary min-h-[44px] shrink-0 whitespace-nowrap px-3 text-sm ${action ? '' : 'flex-1'}`}>
            {isOpen ? 'Fechar' : `${itemCount} ${itemCount === 1 ? 'item' : 'itens'}`}
            <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        </div>

        {isOpen && (
          <div className="space-y-3 border-t border-line pt-3">

          <div className="space-y-1.5 text-[15px]">
            {order.items.map((item) => (
              <div key={item.id} className="flex items-start justify-between gap-2">
                <span className="text-ink">
                  <span className="font-mono font-bold">{item.quantity}x</span> {item.product_name}
                  {item.doneness && <span className="ml-1.5 text-sm text-amber-800">{formatDoneness(item.doneness)}</span>}
                  {item.notes && <span className="block text-sm text-ink-muted">Obs: {item.notes}</span>}
                </span>
                <span className="shrink-0 font-mono text-ink-muted">{formatBRL(item.unit_price * item.quantity)}</span>
              </div>
            ))}
            <div className="space-y-1 border-t border-line pt-1.5">
              {!!order.cashback_used && <p className="flex justify-between gap-2 text-ink-secondary"><span>Cashback usado</span><span className="font-mono">−{formatBRL(order.cashback_used)}</span></p>}
              {!isPickup && <p className="flex justify-between gap-2 text-ink-secondary"><span>Taxa de entrega</span><span className="font-mono">{formatBRL(order.delivery_fee)}</span></p>}
              <p className="flex justify-between gap-2 font-semibold text-ink"><span>Total</span><span className="font-mono font-bold">{formatBRL(order.total)}</span></p>
            </div>
            <StatusTimeline order={order} />
            <WhatsAppStatus messages={whatsappMessages.filter((m) => m.delivery_order_id === order.id)} onRetry={(id) => void retryWhatsAppMessage(id)} />
          </div>
        {/* Pagamento numa linha só */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
          <span className="text-ink">{paymentLine(order)}</span>
          {/* PIX não pede confirmação por enquanto: sem botão de marcar recebido */}
          {canCancel && order.status !== 'CANCELLED' && order.status !== 'AWAITING_PAYMENT' && order.payment_method !== 'PIX' && !isPaidOnline(order) && (
            order.paid_at
              ? <button type="button" className="min-h-[44px] text-sm font-semibold text-ink-secondary underline" onClick={() => void markDeliveryPaid(order.id, false)}>Desfazer</button>
              : <button type="button" className="btn-secondary min-h-[44px] px-3 text-sm" onClick={() => void markDeliveryPaid(order.id, true)}><BadgeCheck className="h-4 w-4" aria-hidden="true" />Marcar pago</button>
          )}
        </div>

          {BRAND.id === 'pontox' && canCancel && order.status !== 'AWAITING_PAYMENT' && order.status !== 'CANCELLED' && (
            <div className="grid grid-cols-2 gap-2">
              {isEditableOrder(order) && <button type="button" onClick={() => setEditing(order)} className="btn-secondary min-h-[44px] px-2 text-[15px]"><Pencil className="h-4 w-4" aria-hidden="true" />Editar pedido</button>}
              <button type="button" disabled={reprinting} onClick={() => void reprint(order)} className={`btn-secondary min-h-[44px] px-2 text-[15px] ${isEditableOrder(order) ? '' : 'col-span-2'}`}><Printer className="h-4 w-4" aria-hidden="true" />Reimprimir</button>
            </div>
          )}
          <div className="flex gap-2">
            {order.phone && <button type="button" onClick={() => sendWhatsAppUpdate(order)} className="btn-secondary min-h-[44px] flex-1 px-3.5" aria-label="Enviar atualização de status no WhatsApp do cliente">
              <MessageCircle className="h-4 w-4 text-ink-muted" aria-hidden="true" />WhatsApp
            </button>}
            {isActive && canCancel && (
              <details className="relative">
                <summary className="btn-secondary flex min-h-[44px] min-w-[44px] cursor-pointer list-none items-center justify-center px-3 [&::-webkit-details-marker]:hidden" aria-label={`Mais opções do pedido #${order.order_number}`}>
                  <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                </summary>
                <div className="absolute bottom-full right-0 z-10 mb-1 w-48 rounded-md border border-line bg-surface p-1 shadow-card">
                  {order.status !== 'AWAITING_PAYMENT' && <button
                    type="button"
                    onClick={() => {
                      updateDeliveryStatus(order.id, 'DELIVERED');
                      notify(`Pedido #${order.order_number} marcado como entregue.`, 'success');
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-3 text-left text-[15px] font-semibold text-emerald-700 hover:bg-emerald-50"
                  >
                    <CheckCheck className="h-4 w-4" aria-hidden="true" />Marcar entregue
                  </button>}
                  <button type="button" onClick={() => void handleCancelOrder(order)} className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-3 text-left text-[15px] font-semibold text-rose-700 hover:bg-rose-50">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />Cancelar pedido
                  </button>
                </div>
              </details>
            )}
          </div>
          {order.driver_name && <p className="text-center text-sm text-ink-secondary">Entregador: <strong>{order.driver_name}</strong></p>}
          </div>
        )}

        <div className={`flex h-7 items-center justify-between gap-2 rounded-b-xl px-3 text-xs font-bold ${level ? LEVEL_STRIP[level] : 'bg-surface-muted text-ink-secondary'}`}>
          <span className="min-w-0 truncate">{itemCount} {itemCount === 1 ? 'item' : 'itens'} · {lateBy > 0 ? `Atrasado ${lateBy} min` : order.status === 'PREPARING' && (alwaysPreparing || !hasGrillItems(order)) ? 'Em preparo' : status.label}</span>
          {isActive && <span className="shrink-0 font-mono text-sm font-black"><KDSElapsedTimer compact createdAt={stageStart(order)} /></span>}
        </div>
      </li>
    );
  };

  const boardOrders = [...filteredOrders].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const inStage = (stage: string) => boardOrders.filter((o) => orderStage(o.status) === stage);
  const readyOrders = boardOrders.filter((o) => isReadyColumn(o.status)).sort(byReadyTime);
  const productionOrders = BRAND.id === 'pontox' ? inStage('production').sort((a, b) => newestFirst(a.created_at, b.created_at)) : inStage('production');
  useNewOnTop(productionOrders[0]?.created_at, BRAND.id === 'pontox');
  const outGroups = readyGroups(readyOrders);
  useSteadyOrder(outGroups.flatMap((g) => g.orders.map((o) => o.id)), BRAND.id === 'pontox');
  const finishAll = async () => {
    const out = inStage('out');
    const ok = await confirm({ title: 'Finalizar entregas', message: `Marcar como entregues os pedidos que já saíram: ${out.map((o) => `#${o.order_number}`).join(', ')}?`, confirmText: 'Finalizar' });
    if (!ok) return;
    out.forEach((o) => updateDeliveryStatus(o.id, 'DELIVERED'));
    notify(out.length === 1 ? 'Entrega finalizada.' : `${out.length} entregas finalizadas.`, 'success');
  };

  return (
    <div className="page-layout !max-w-none !space-y-3 lg:!p-4">
      {editing && <Suspense fallback={null}><StaffOrderDialog edit={editing} onClose={() => setEditing(null)} /></Suspense>}

      <PageHeader
        eyebrow="Pedidos e entregas"
        title="Delivery"
        description="Acompanhe cada pedido, organize as saídas e mantenha o cliente informado."
        icon={Bike}
        actions={
          canCancel ? (
            <div className="flex flex-wrap items-center gap-2">
              <NewOrderButton />
              {BRAND.id === 'pontox' && <DriverLinkButton />}
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${!isDeliveryClosed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                <span className={`h-2 w-2 rounded-full ${!isDeliveryClosed ? 'bg-emerald-600 animate-pulse' : 'bg-rose-600'}`} />
                {!isDeliveryClosed ? 'Delivery aberto' : 'Delivery fechado'}
              </span>
              <button
                type="button"
                onClick={handleToggleDelivery}
                className={`min-h-[38px] px-3.5 rounded-md text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer ${
                  !isDeliveryClosed
                    ? 'bg-rose-50 text-rose-700 border border-rose-300 hover:bg-rose-100'
                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                }`}
                title={!isDeliveryClosed ? 'Encerra o cardápio digital para novos pedidos de delivery hoje' : 'Reabre o cardápio digital para aceitar novos pedidos'}
              >
                {!isDeliveryClosed ? (
                  <>
                    <PauseCircle className="h-4 w-4" />
                    Encerrar delivery
                  </>
                ) : (
                  <>
                    <PlayCircle className="h-4 w-4" />
                    Reabrir delivery
                  </>
                )}
              </button>
            </div>
          ) : undefined
        }
      />

      {/* Abas de navegação */}
      <SectionTabs
        label="Seções do delivery"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'orders' as const, label: 'Pedidos', icon: Bike },
          ...(canManage ? [{ id: 'payouts' as const, label: 'Pagamento dos motoboys', shortLabel: 'Motoboys', icon: DollarSign }] : []),
        ]}
      />

      {activeTab === 'payouts' ? (
        <DriverPayoutsView />
      ) : (
      <>
      {canCancel && <RefundNotices orders={toRefund} />}
      {/* Tipo do pedido e etapa em faixas limpas sem barra horizontal */}
      <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1 self-start rounded-xl bg-surface-muted p-1" role="group" aria-label="Tipo de pedido">
        {([['ALL', 'Todos'], ['DELIVERY', 'Entrega'], ['PICKUP', 'Retirada'], ['DINE_IN', 'Consumir no local']] as const).map(([key, label]) => {
          const active = deliveryOrders.filter((o) => isOrderActiveInCurrentSession(o) && (isInProduction(o.status) || o.status === 'AWAITING_PAYMENT'));
          const count = key === 'ALL' ? active.filter((o) => orderKind(o) !== 'DINE_IN').length : active.filter((o) => orderKind(o) === key).length;
          return <button key={key} type="button" aria-pressed={kindFilter === key} onClick={() => setKindFilter(key)} className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-lg px-3.5 text-sm font-medium transition-colors ${kindFilter === key ? 'bg-surface font-semibold text-ink shadow-sm' : 'text-ink-muted hover:text-ink'}`}>{label} <span className="font-mono">{count}</span></button>;
        })}
      </div>
      {/* Etapa: a contagem fica no próprio filtro */}
      <div className="flex flex-wrap items-center gap-2">
        {([
          ['ALL_ACTIVE', 'Quadro', countActive, BRAND.id === 'pontox' ? ChefHat : Flame],
          ...(countAwaiting > 0 ? [['AWAITING_PAYMENT', 'Aguardando pagamento', countAwaiting, Clock3] as const] : []),
          ['READY', 'Prontos', countReady, PackageCheck],
          ['OUT_FOR_DELIVERY', 'Em entrega', countDispatched, Bike],
          ['DELIVERED', 'Entregues', countDelivered, CheckCheck],
        ] as const).map(([key, label, count, Icon]) => (
          <button key={key} onClick={() => setFilter(key)} className={`filter-chip ${filter === key ? 'is-active' : ''}`} type="button" aria-pressed={filter === key}>
            <Icon className="w-4 h-4" aria-hidden="true" />
            <span>{label} <span className="font-mono">{count}</span></span>
          </button>
        ))}
      </div>
      </div>

      {filter === 'ALL_ACTIVE' ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <BoardColumn title="Em produção" icon={ChefHat} tone="production" count={productionOrders.length} empty={ordersLoaded ? 'Nenhum pedido em produção.' : 'Carregando os pedidos...'}>
            {productionOrders.map(renderCard)}
          </BoardColumn>
          <BoardColumn
            title="Prontos para entrega" icon={PackageCheck} tone="ready" count={readyOrders.length} empty="Os pedidos mandados pela produção aparecem aqui."
            action={canCancel && inStage('out').length > 0 && <button type="button" onClick={() => void finishAll()} className="min-h-[40px] rounded-md border border-white/70 px-3 text-sm font-semibold text-white hover:bg-white/15">Finalizar os que saíram</button>}
          >
            {BRAND.id === 'pontox' ? outGroups.map((g) => <React.Fragment key={g.title}><GroupTitle title={g.title} count={g.orders.length} />{g.orders.map(renderCard)}</React.Fragment>) : readyOrders.map(renderCard)}
          </BoardColumn>
        </div>
      ) : filteredOrders.length === 0 ? (
        <EmptyState title="Nenhum pedido nesta etapa" description="Os pedidos do cardápio digital aparecerão aqui para acompanhamento." icon={Bike} />
      ) : (
        <ul className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 2xl:grid-cols-3" aria-label="Pedidos">
          {filteredOrders.map(renderCard)}
        </ul>
      )}
      </>
      )}
    </div>
  );
};
