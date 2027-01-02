import { Check, ChevronDown, ChevronLeft, MapPin } from 'lucide-react';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { lazyNamed } from '../../../lib/lazyWithReload';
import { saveDestination, useCourier } from '../../courier/courierApi';
import { isDineInOrder, isPickupOrder } from '../../../lib/deliveryStatus';
import { DEFAULT_DELIVERY_ETA, DEFAULT_PICKUP_ETA, parseEta } from '../../../lib/eta';
import { formatBRL, formatDoneness } from '../../../lib/formatters';
import { useSettingsStore } from '../../../stores/useSettingsStore';
import type { DeliveryOrder } from '../../../types/domain';
import { useLoyaltyCard } from '../../loyalty/LoyaltyNotice';
import { DeliveryPixPanel, openRestaurantWhatsApp } from '../DeliveryTrackingModal';
import { OrderPixBlock, PAY_LABEL, addMin, buildSteps, hhmm, statusTitle } from '../OrderStatusView';
import { REFUND_TEXT, useCancellation } from '../onlineRefund';
import { itemParts } from './art';
import { CancelPaidOrder } from './CancelPaidOrder';
import { SCENES, type SceneKey } from './scenes';
import './sanduba.css';

const CourierTracking = lazyNamed(() => import('../../courier/CourierTracking'), 'CourierTracking');
const HousePicker = lazyNamed(() => import('../../courier/HousePicker'), 'HousePicker');

const DELIVERY_SCENES: SceneKey[] = ['received', 'confirmed', 'preparing', 'ready', 'onWay', 'done'];
const PICKUP_SCENES: SceneKey[] = ['received', 'confirmed', 'preparing', 'ready', 'done'];

/** Nomes curtos: as seis etapas cabem lado a lado em 320 px. */
const SHORT_STEP: Record<string, string> = { 'Pedido recebido': 'Recebido', 'Confirmado pela loja': 'Aceito', 'Em preparo': 'Preparo', 'Saiu para entrega': 'Saiu' };

/** Desenho da etapa atual, na mesma ordem de buildSteps. */
export function sceneFor(order: DeliveryOrder): SceneKey {
  const { current } = buildSteps(order, true);
  return (isPickupOrder(order) ? PICKUP_SCENES : DELIVERY_SCENES)[current] ?? 'received';
}

/**
 * Acompanhamento do Sanduba, compacto (pedido do dono, 27/12): desenho menor, horário no título, endereço e total sempre à vista.
 * Etapas e horários sempre visíveis, na horizontal; só os itens e o cartão fidelidade abrem ao tocar.
 */
export function SandubaOrderStatus({ order: live, onBack, backLabel }: { order: DeliveryOrder; onBack: () => void; backLabel: string }) {
  // Acabou de cancelar: mostra na hora, sem esperar a próxima consulta. Guarda QUAL pedido: o próximo do mesmo cliente não é este
  const [cancelledId, setCancelledId] = useState<string | null>(null);
  const order = useMemo<DeliveryOrder>(() => (cancelledId === live.id ? { ...live, status: 'CANCELLED', cancel_reason: 'Cancelado por você' } : live), [live, cancelledId]);
  const { info: cancellation } = useCancellation(order);
  const settings = useSettingsStore((s) => s.settings);
  const pickup = isPickupOrder(order);
  const { steps, current } = buildSteps(order, true);
  const cancelled = order.status === 'CANCELLED';
  const done = order.status === 'DELIVERED';
  const awaiting = order.status === 'AWAITING_PAYMENT';
  const eta = parseEta(pickup ? settings.pickup_eta : settings.delivery_eta, pickup ? DEFAULT_PICKUP_ETA : DEFAULT_DELIVERY_ETA);
  // Ao finalizar a compra o cliente já vê em que pedido está ("6 de 20")
  const card = useLoyaltyCard(awaiting || cancelled ? '' : order.phone, true);
  const scene = sceneFor(order);
  const art = useMemo(() => ({ __html: SCENES[scene].art() }), [scene]);
  const payTitle = order.payment_method === 'CARTAO_ONLINE' ? 'Pague com cartão' : 'Pague o PIX';
  // Moto no mapa: só na entrega e só enquanto este pedido está a caminho
  const canMark = !pickup && !cancelled && !done;
  const { courier, reload } = useCourier(order.id, canMark, order.status === 'OUT_FOR_DELIVERY');
  const [mapFailed, setMapFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  // Saiu para entrega: o mapa entra no lugar do desenho na hora, mesmo antes de o motoboy ligar a posição (pedido do dono, 27/12)
  const showMap = !pickup && order.status === 'OUT_FOR_DELIVERY' && !mapFailed;
  const etaRange = `${hhmm(addMin(order.created_at, eta[0]))} e ${hhmm(addMin(order.created_at, eta[1]))}`;
  // Etapa nova: volta ao alto, onde está o desenho
  useEffect(() => { window.scrollTo(0, 0); }, [order.status]);

  const units = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const summary = (
    <section className="sd-card sd-brief">
      <div className="sd-where">
        <h2>{pickup ? (isDineInOrder(order) ? 'Consumir no local' : 'Retirar na loja') : 'Entregar em'}</h2>
        <p>{pickup ? settings.address || 'No balcão da loja' : [`${order.address_street}, ${order.address_number}`, order.address_neighborhood, order.address_complement, order.address_reference].filter(Boolean).join(' · ')}</p>
        {!pickup && order.notes && <p>Recado: {order.notes}</p>}
      </div>
      <details>
        <summary><span>{units} {units === 1 ? 'item' : 'itens'}<small>{PAY_LABEL[order.payment_method] ?? order.payment_method}{order.paid_at ? ', pago' : ''}</small></span><b>{formatBRL(order.total)}</b><ChevronDown className="sd-ic" aria-hidden="true" /></summary>
        <ul className="sd-sum">
          {order.items.map((item) => {
            const { title, detail } = itemParts(item.product_name);
            const more = [detail, item.doneness && formatDoneness(item.doneness), item.notes && `“${item.notes}”`].filter(Boolean).join(' · ');
            return <li key={item.id}><span>{item.quantity}x {title}{more && <small>{more}</small>}</span><span>{formatBRL(item.unit_price * item.quantity)}</span></li>;
          })}
          {!pickup && <li><span>Entrega</span><span>{formatBRL(order.delivery_fee)}</span></li>}
          {!!order.cashback_used && <li><span>Cashback</span><span>−{formatBRL(order.cashback_used)}</span></li>}
        </ul>
      </details>
    </section>
  );
  const timeline = (
    <ol aria-label="Andamento do pedido" className="sd-track">
      {steps.map((s, i) => {
        const complete = i < current || done, now = i === current && !done;
        return <li key={s.title} aria-current={now ? 'step' : undefined} className={complete ? 'is-done' : now ? 'is-now' : undefined}><i aria-hidden="true">{complete && <Check strokeWidth={3.5} />}</i><span>{SHORT_STEP[s.title] ?? s.title}</span><time>{i <= current ? hhmm(s.at) : ''}</time></li>;
      })}
    </ol>
  );
  const buttons = (
    <div className="sd-foot sd-two mt-4">
      <button type="button" onClick={onBack} className="sd-ghost">{backLabel}</button>
      <button type="button" onClick={() => openRestaurantWhatsApp(order)} className="sd-ghost">Falar com a loja</button>
    </div>
  );

  if (awaiting || cancelled) return (
    <div className="sd-page sd-narrow">
      <div className="sd-top"><button type="button" onClick={onBack} aria-label="Voltar" className="sd-round"><ChevronLeft className="sd-ic" /></button><h1>Pedido {order.order_number}</h1></div>
      <div className="sd-now" role="status">
        <h1>{awaiting ? payTitle : 'Pedido cancelado'}</h1>
        {cancellation?.refund && cancelled && <p className="sd-back">{REFUND_TEXT[cancellation.refund](formatBRL(cancellation.amount), order.payment_method === 'PIX')}</p>}
        <p>{awaiting ? 'Falta só isto. Seu pedido vai para o preparo assim que o pagamento for confirmado.' : order.cancel_reason ? `Motivo: ${order.cancel_reason}` : 'Se tiver dúvida, fale com a loja pelo WhatsApp.'}</p>
      </div>
      {awaiting && <><div className="sd-pad pt-5"><OrderPixBlock order={order} /></div><p className="sd-wait"><i aria-hidden="true" />Aguardando a confirmação do pagamento</p></>}
      {summary}
      {buttons}
    </div>
  );

  return (
    <div className="sd-page sd-narrow">
      {showMap ? (
        <Suspense fallback={<div className="cm-stage-wait" />}>
          <CourierTracking courier={courier} eta={etaRange} street={order.address_street} onBack={onBack} backLabel={backLabel} orderNumber={order.order_number} onFail={() => setMapFailed(true)}>{timeline}</CourierTracking>
        </Suspense>
      ) : <>
      <div className="sd-scene" style={{ background: SCENES[scene].background }}>
        <button type="button" onClick={onBack} aria-label={backLabel} className="sd-round sd-close"><ChevronLeft className="sd-ic" /></button>
        <span className="sd-num">Pedido {order.order_number}</span>
        <div key={scene} className="sd-art" dangerouslySetInnerHTML={art} />
      </div>
      {timeline}
      <div className="sd-now is-brief" role="status">
        <h1 key={order.status}>{statusTitle(order, true)}</h1>
        <p className="sd-when">{done
          ? `${pickup ? 'Concluído' : 'Entregue'} às ${hhmm(order.delivered_at) ?? 'agora'}`
          : pickup && order.status === 'READY' ? `Pronto desde ${hhmm(order.ready_at) ?? 'agora'}` : `${pickup ? 'Fica pronto' : 'Chega'} entre ${etaRange}`}</p>
        {((pickup && order.status === 'READY') || order.status === 'OUT_FOR_DELIVERY' || done) && <p>{steps[current]?.desc}</p>}
      </div>
      </>}
      {order.payment_method === 'PIX' && !order.paid_at && !done && <div className="sd-pad pt-3"><DeliveryPixPanel order={order} compact /></div>}
      {canMark && (
        <div className="sd-pad">
          <button type="button" onClick={() => setPicking(true)} className={`sd-pin is-brief ${courier?.marked ? 'is-on' : ''}`}>
            <span aria-hidden="true">{courier?.marked ? <Check className="sd-ic" /> : <MapPin className="sd-ic" />}</span>
            <span>{courier?.marked ? 'Casa marcada no mapa' : 'Marcar minha casa no mapa'}</span>
          </button>
        </div>
      )}
      {picking && <Suspense fallback={null}><HousePicker initial={courier?.dest ?? null} street={order.address_street} onClose={() => setPicking(false)} onConfirm={async (home) => { const problem = await saveDestination(order.id, home, 2); if (problem) return problem; await reload(); setPicking(false); return null; }} /></Suspense>}
      {summary}
      {card && card.purchases > 0 && (
        <section className="sd-card sd-brief">
          <details>
            <summary><span>Cartão fidelidade</span><b>{card.inCycle > 0 ? `${card.inCycle} de ${card.cycle}` : 'Completo!'}</b><ChevronDown className="sd-ic" aria-hidden="true" /></summary>
            <p className="mt-2">{card.inCycle > 0 ? <><b>Você tem {card.inCycle} de {card.cycle} pedidos.</b>{!card.nextIsLast && ` Faltam ${card.missing} para completar o cartão.`}</> : <b>Você completou o cartão de {card.cycle} pedidos!</b>} {card.progress}</p>
            {card.cycle <= 30 && <div className="sd-stamps" aria-hidden="true">{Array.from({ length: card.cycle }, (_, i) => <i key={i} className={i < card.inCycle ? `is-on ${i === card.inCycle - 1 ? 'is-last' : ''}` : undefined} />)}</div>}
          </details>
        </section>
      )}
      {cancellation?.until && <CancelPaidOrder order={order} info={cancellation} onCancelled={() => setCancelledId(order.id)} />}
      {buttons}
    </div>
  );
}
