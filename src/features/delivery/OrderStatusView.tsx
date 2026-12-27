import type { ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { BRAND } from '../../lib/brand';
import { isDineInOrder, isPickupOrder } from '../../lib/deliveryStatus';
import { formatBRL, formatDoneness } from '../../lib/formatters';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { DEFAULT_DELIVERY_ETA, DEFAULT_PICKUP_ETA, parseEta } from '../../lib/eta';
import type { DeliveryOrder } from '../../types/domain';
import { AwaitingPaymentPanel, DeliveryPixPanel, openRestaurantWhatsApp } from './DeliveryTrackingModal';

export const hhmm = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null);
export const addMin = (iso: string, min: number) => new Date(new Date(iso).getTime() + min * 60_000).toISOString();

export const PAY_LABEL: Record<string, string> = { PIX: 'PIX', CARTAO_ENTREGA: 'Cartão na entrega', CARTAO_ONLINE: 'Cartão online', CREDITO: 'Cartão de crédito', DEBITO: 'Cartão de débito', DINHEIRO: 'Dinheiro' };

interface Step { title: string; desc: string; at: string | null | undefined }

/** Sanduba: na entrega o cliente também vê "Pronto" (pedido do dono, 21/12). Na Sabor da Carne segue "Em preparo" até sair. */
const SHOW_READY = BRAND.id === 'pontox';

export function buildSteps(order: DeliveryOrder, showReady = SHOW_READY): { steps: Step[]; current: number } {
  const pickup = isPickupOrder(order);
  const o = order as DeliveryOrder & { preparing_at?: string | null };
  const steps: Step[] = [
    { title: 'Pedido recebido', desc: 'Recebemos o seu pedido.', at: order.created_at },
    { title: 'Confirmado pela loja', desc: 'A loja aceitou o seu pedido.', at: order.confirmed_at ?? o.preparing_at },
    { title: 'Em preparo', desc: 'Seu pedido está sendo preparado.', at: o.preparing_at },
    ...(!pickup && showReady ? [{ title: 'Pronto', desc: 'Seu pedido está pronto e já vai sair para entrega.', at: order.ready_at }] : []),
    pickup
      ? { title: 'Pronto', desc: isDineInOrder(order) ? 'Seu pedido está pronto no balcão.' : 'Pode vir retirar no balcão.', at: order.ready_at }
      : { title: 'Saiu para entrega', desc: order.driver_name ? `Entregador: ${order.driver_name}.` : 'O entregador está a caminho.', at: order.dispatched_at },
    { title: pickup ? (isDineInOrder(order) ? 'Concluído' : 'Retirado') : 'Entregue', desc: 'Bom apetite!', at: order.delivered_at },
  ];
  const map: Record<string, number> = pickup
    ? { AWAITING_PAYMENT: 0, CONFIRMED: 1, PREPARING: 2, READY: 3, DELIVERED: 4 }
    : showReady
    ? { AWAITING_PAYMENT: 0, CONFIRMED: 1, PREPARING: 2, READY: 3, OUT_FOR_DELIVERY: 4, DELIVERED: 5 }
    : { AWAITING_PAYMENT: 0, CONFIRMED: 1, PREPARING: 2, READY: 2, OUT_FOR_DELIVERY: 3, DELIVERED: 4 };
  return { steps, current: map[order.status] ?? 0 };
}

export function statusTitle(order: DeliveryOrder, showReady = SHOW_READY) {
  const pickup = isPickupOrder(order);
  switch (order.status) {
    case 'AWAITING_PAYMENT': return 'Aguardando o pagamento';
    case 'CONFIRMED': return 'Recebido';
    case 'PREPARING': return 'Em preparo';
    case 'READY': return pickup || showReady ? 'Pronto' : 'Em preparo';
    case 'OUT_FOR_DELIVERY': return 'Saiu para entrega';
    case 'DELIVERED': return pickup ? (isDineInOrder(order) ? 'Concluído' : 'Retirado') : 'Entregue';
    case 'CANCELLED': return 'Pedido cancelado';
    default: return 'Pedido recebido';
  }
}

/** Bloco PIX do pedido (QR + copiar), só enquanto não pago. */
export function OrderPixBlock({ order }: { order: DeliveryOrder }) {
  const finished = order.status === 'DELIVERED' || order.status === 'CANCELLED';
  if (order.paid_at || finished) return null;
  // Pagamento online: o pedido só anda depois de pago
  if (order.status === 'AWAITING_PAYMENT') return <AwaitingPaymentPanel order={order} />;
  if (order.payment_method !== 'PIX') return null;
  return (
    <div className="space-y-3">
      <DeliveryPixPanel order={order} />
      <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-[14px] leading-snug text-amber-900">Seu pedido segue para o preparo sem esperar confirmação. Não precisa enviar comprovante.</p>
    </div>
  );
}

/** Nomes curtos: as etapas ficam lado a lado e cabem em 320 px. */
const SHORT_STEP: Record<string, string> = { 'Pedido recebido': 'Recebido', 'Confirmado pela loja': 'Aceito', 'Em preparo': 'Preparo', 'Saiu para entrega': 'A caminho' };

/** Acompanhamento (Sabor da Carne) em uma tela só (pedido do dono, 27/12): situação, etapas em linha, PIX compacto e resumo. */
export function OrderStatusView({ order, showPix = true, action }: { order: DeliveryOrder; showPix?: boolean; /** Botão ao lado do WhatsApp (ver cardápio, novo pedido). */ action?: ReactNode }) {
  const restaurantAddress = useSettingsStore((s) => s.settings.address);
  const etaText = useSettingsStore((s) => (isPickupOrder(order) ? s.settings.pickup_eta : s.settings.delivery_eta));
  const pickup = isPickupOrder(order);
  // Previsão de Configurações (ex.: "40–55 min")
  const eta = parseEta(etaText, pickup ? DEFAULT_PICKUP_ETA : DEFAULT_DELIVERY_ETA);
  const { steps, current } = buildSteps(order);
  const cancelled = order.status === 'CANCELLED';
  const done = order.status === 'DELIVERED';
  // Por enquanto só o PIX automático segura o pedido; PIX comum segue direto para o preparo
  const awaitingPix = order.status === 'AWAITING_PAYMENT';
  const pixPending = showPix && !awaitingPix && order.payment_method === 'PIX' && !order.paid_at && !done && !cancelled;
  const units = order.items.reduce((sum, item) => sum + item.quantity, 0);
  return (
    <div className="space-y-3.5 text-ink">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className={`text-[25px] font-semibold leading-tight ${cancelled ? 'text-rose-600' : ''}`}>{statusTitle(order)}</h2>
          <p className="shrink-0 text-[14px] tabular-nums text-ink-muted">Pedido #{order.order_number}</p>
        </div>
        {!cancelled && !done && !awaitingPix && (
          <p className="mt-0.5 text-[15px] text-ink-secondary">
            {`${pickup ? 'Pronto' : 'Chega'} entre ${hhmm(addMin(order.created_at, eta[0]))} e ${hhmm(addMin(order.created_at, eta[1]))}`}
          </p>
        )}
        {cancelled && order.cancel_reason && <p className="mt-0.5 text-[15px] text-ink-muted">Motivo: {order.cancel_reason}</p>}
      </div>

      {/* PIX automático trava o pedido até pagar: fica no topo */}
      {showPix && awaitingPix && <OrderPixBlock order={order} />}

      {awaitingPix && (
        <div role="status" className="flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
          <span aria-hidden="true" className="relative mt-1.5 flex h-3 w-3 shrink-0"><span className="pm-step-halo absolute inset-0 rounded-full bg-amber-500" /><span className="relative h-3 w-3 rounded-full bg-amber-500" /></span>
          <span><span className="block text-[16px] font-semibold">Aguardando a confirmação do pagamento…</span><span className="mt-0.5 block text-[14px]">O pedido só vai para o preparo depois de pago. Assim que confirmar, você acompanha por aqui.</span></span>
        </div>
      )}

      {!cancelled && !awaitingPix && (
        <div>
          <ol aria-label="Andamento do pedido" className="flex">
            {steps.map((step, i) => {
              const isDone = i < current || (done && i === current);
              const isCurrent = i === current && !done;
              return (
                <li key={step.title} aria-current={isCurrent ? 'step' : undefined} className="relative min-w-0 flex-1 text-center">
                  {i > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-[9px] h-0.5 w-full ${isDone || isCurrent ? 'bg-emerald-600' : 'bg-line-strong'}`} />}
                  <span aria-hidden="true" className="relative z-10 mx-auto flex h-5 w-5">
                    {isCurrent && <span className="pm-step-halo absolute inset-0 rounded-full bg-brand-500" />}
                    <span className={`relative flex h-5 w-5 items-center justify-center rounded-full ${isDone ? 'bg-emerald-600 text-white' : isCurrent ? 'border-[6px] border-brand-500 bg-surface' : 'border-2 border-line-strong bg-surface'}`}>
                      {isDone && <Check className="h-3 w-3" strokeWidth={3} />}
                    </span>
                  </span>
                  <span className={`mt-1.5 block text-[12px] leading-tight min-[360px]:text-[13px] ${isCurrent ? 'font-semibold' : isDone ? '' : 'text-ink-muted'}`}>{SHORT_STEP[step.title] ?? step.title}</span>
                  {isDone && hhmm(step.at) && <span className="block text-[12px] tabular-nums text-ink-muted">{hhmm(step.at)}</span>}
                </li>
              );
            })}
          </ol>
          {/* Com PIX a pagar o espaço é do pagamento: a etapa já aparece no título (para leitor de tela, continua) */}
          <p role="status" className={pixPending && order.status !== 'OUT_FOR_DELIVERY' ? 'sr-only' : 'mt-2 text-[14px] text-ink-secondary'}>{steps[current]?.desc}</p>
        </div>
      )}

      {pixPending && <DeliveryPixPanel order={order} compact />}

      <section className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
        {/* Com PIX a pagar ou pedido grande, os itens abrem ao tocar: o total e o endereço ficam sempre à vista */}
        <details open={!pixPending && order.items.length <= 4} className="group">
          <summary className="flex min-h-[36px] cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-semibold [&::-webkit-details-marker]:hidden">
            {units} {units === 1 ? 'item' : 'itens'}<ChevronDown className="h-5 w-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <ul className="space-y-1.5 pb-2">
            {order.items.map((item) => {
              const extra = [item.doneness ? formatDoneness(item.doneness) : null, item.notes].filter(Boolean).join(' · ');
              return (
                <li key={item.id} className="flex justify-between gap-3 text-[14px] leading-snug">
                  <span className="min-w-0">{item.quantity}× {item.product_name}{extra && <span className="block text-[13px] text-ink-muted">{extra}</span>}</span>
                  <span className="shrink-0 tabular-nums">{formatBRL(item.unit_price * item.quantity)}</span>
                </li>
              );
            })}
          </ul>
        </details>
        <div className="border-t border-line pt-2 text-[13px] text-ink-muted">
          <div className="flex items-baseline justify-between gap-3 text-[16px] font-semibold text-ink"><span>Total</span><span className="tabular-nums">{formatBRL(order.total)}</span></div>
          <p>{[!pickup ? `Produtos ${formatBRL(order.subtotal)} + entrega ${formatBRL(order.delivery_fee)}` : null, `${PAY_LABEL[order.payment_method] ?? order.payment_method}${order.paid_at ? ', pago' : ''}`].filter(Boolean).join(' · ')}</p>
          <p className="mt-1">
            {pickup ? <>{isDineInOrder(order) ? 'Consumir no local' : 'Retirada no local'}{restaurantAddress ? ` · ${restaurantAddress}` : ''}</> : <>{order.address_street}, {order.address_number} · {order.address_neighborhood}{order.address_complement ? ` · ${order.address_complement}` : ''}</>}
          </p>
        </div>
      </section>

      {/* Rodapé fixo com safe-area: nunca fica atrás da barra do navegador */}
      <div className="sticky bottom-0 z-10 -mx-5 grid auto-cols-fr grid-flow-col gap-2.5 bg-surface px-5 pt-2" style={{ paddingBottom: 'calc(10px + env(safe-area-inset-bottom))' }}>
        {action}
        <button type="button" onClick={() => openRestaurantWhatsApp(order)} className="flex h-12 items-center justify-center rounded-md border border-line-strong bg-surface px-2 text-[15px] font-semibold text-ink hover:bg-canvas">Falar com a loja</button>
      </div>
    </div>
  );
}
