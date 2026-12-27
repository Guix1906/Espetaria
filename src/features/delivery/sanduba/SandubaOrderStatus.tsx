import { Check, ChevronLeft, MapPin } from 'lucide-react';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { lazyNamed } from '../../../lib/lazyWithReload';
import { saveDestination, useCourier } from '../../courier/courierApi';
import { isDineInOrder, isPickupOrder } from '../../../lib/deliveryStatus';
import { DEFAULT_DELIVERY_ETA, DEFAULT_PICKUP_ETA, parseEta } from '../../../lib/eta';
import { formatBRL, formatDoneness } from '../../../lib/formatters';
import { useSettingsStore } from '../../../stores/useSettingsStore';
import type { DeliveryOrder } from '../../../types/domain';
import { useLoyaltyCard } from '../../loyalty/LoyaltyNotice';
import { openRestaurantWhatsApp } from '../DeliveryTrackingModal';
import { OrderPixBlock, PAY_LABEL, addMin, buildSteps, hhmm, statusTitle } from '../OrderStatusView';
import { itemParts } from './art';
import { SCENES, type SceneKey } from './scenes';
import './sanduba.css';

const CourierTracking = lazyNamed(() => import('../../courier/CourierTracking'), 'CourierTracking');
const HousePicker = lazyNamed(() => import('../../courier/HousePicker'), 'HousePicker');

const DELIVERY_SCENES: SceneKey[] = ['received', 'confirmed', 'preparing', 'ready', 'onWay', 'done'];
const PICKUP_SCENES: SceneKey[] = ['received', 'confirmed', 'preparing', 'ready', 'done'];

/** Desenho da etapa atual, na mesma ordem de buildSteps. */
export function sceneFor(order: DeliveryOrder): SceneKey {
  const { current } = buildSteps(order, true);
  return (isPickupOrder(order) ? PICKUP_SCENES : DELIVERY_SCENES)[current] ?? 'received';
}

/** Acompanhamento do Sanduba: desenho animado da etapa, horário grande, linha do tempo e resumo. */
export function SandubaOrderStatus({ order, onBack, backLabel }: { order: DeliveryOrder; onBack: () => void; backLabel: string }) {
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
  const onTheWay = order.status === 'OUT_FOR_DELIVERY' ? courier : null;
  const showMap = !!onTheWay?.position && !mapFailed;
  // Etapa nova: volta ao alto, onde está o desenho
  useEffect(() => { window.scrollTo(0, 0); }, [order.status]);

  const summary = (
    <>
      <section className="sd-card">
        <h2>{pickup ? (isDineInOrder(order) ? 'Consumir no local' : 'Retirar na loja') : 'Entregar em'}</h2>
        <p className="text-[18px]">{pickup ? settings.address || 'No balcão da loja' : <>{order.address_street}, {order.address_number}<br />{order.address_neighborhood}{order.address_complement && <><br />{order.address_complement}</>}{order.address_reference && <><br />Referência: {order.address_reference}</>}{order.notes && <><br />Recado: {order.notes}</>}</>}</p>
      </section>
      <section className="sd-card">
        <h2>Seu pedido</h2>
        <ul className="sd-sum">
          {order.items.map((item) => {
            const { title, detail } = itemParts(item.product_name);
            const more = [detail, item.doneness && formatDoneness(item.doneness), item.notes && `“${item.notes}”`].filter(Boolean).join(' · ');
            return <li key={item.id}><span>{item.quantity}x {title}{more && <small>{more}</small>}</span><span>{formatBRL(item.unit_price * item.quantity)}</span></li>;
          })}
          {!pickup && <li><span>Entrega</span><span>{formatBRL(order.delivery_fee)}</span></li>}
          {!!order.cashback_used && <li><span>Cashback</span><span>−{formatBRL(order.cashback_used)}</span></li>}
          <li className="sd-tot"><span>Total</span><span>{formatBRL(order.total)}</span></li>
          <li><span>Pagamento</span><span>{PAY_LABEL[order.payment_method] ?? order.payment_method}{order.paid_at ? ' · pago' : ''}</span></li>
        </ul>
      </section>
    </>
  );
  const buttons = (
    <>
      <div className="sd-pad pt-5"><button type="button" onClick={onBack} className="sd-ghost">{backLabel}</button></div>
      <div className="sd-foot mt-5"><button type="button" onClick={() => openRestaurantWhatsApp(order)} className="sd-ghost">Falar com a loja no WhatsApp</button></div>
    </>
  );

  if (awaiting || cancelled) return (
    <div className="sd-page sd-narrow">
      <div className="sd-top"><button type="button" onClick={onBack} aria-label="Voltar" className="sd-round"><ChevronLeft className="sd-ic" /></button><h1>Pedido {order.order_number}</h1></div>
      <div className="sd-now" role="status">
        <h1>{awaiting ? payTitle : 'Pedido cancelado'}</h1>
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
          <CourierTracking courier={onTheWay!} street={order.address_street} onBack={onBack} backLabel={backLabel} orderNumber={order.order_number} onFail={() => setMapFailed(true)} />
        </Suspense>
      ) : <>
      <div className="sd-scene" style={{ background: SCENES[scene].background }}>
        <button type="button" onClick={onBack} aria-label={backLabel} className="sd-round sd-close"><ChevronLeft className="sd-ic" /></button>
        <span className="sd-num">Pedido {order.order_number}</span>
        <div key={scene} className="sd-art" dangerouslySetInnerHTML={art} />
      </div>
      <div className="sd-prog" aria-hidden="true">{steps.map((s, i) => <i key={s.title} className={i < current || done ? 'is-done' : i === current ? 'is-now' : undefined} />)}</div>
      <div className="sd-now" role="status"><h1 key={order.status}>{statusTitle(order, true)}</h1><p>{onTheWay?.state === 'WAITING' ? `${onTheWay.driver || 'O entregador'} está terminando outra entrega. A sua é a próxima dele, e o mapa aparece aqui.` : onTheWay?.state === 'DONE' ? `${onTheWay.driver || 'O entregador'} avisou que entregou. Se não recebeu, fale com a loja.` : steps[current]?.desc}</p></div>
      <div className="sd-eta">
        {done
          ? <><span>{pickup ? 'Concluído às' : 'Entregue às'}</span><strong>{hhmm(order.delivered_at) ?? 'agora'}</strong></>
          : pickup && order.status === 'READY'
          ? <><span>Pronto desde</span><strong>{hhmm(order.ready_at) ?? 'agora'}</strong></>
          : <><span>{pickup ? 'Fica pronto entre' : 'Chega entre'}</span><strong>{hhmm(addMin(order.created_at, eta[0]))} e {hhmm(addMin(order.created_at, eta[1]))}</strong></>}
      </div>
      </>}
      {card && card.purchases > 0 && (
        <section className="sd-card">
          <h2>Seu cartão fidelidade</h2>
          <p>{card.inCycle > 0 ? <><b>Você tem {card.inCycle} de {card.cycle} pedidos.</b>{!card.nextIsLast && ` Faltam ${card.missing} para completar o cartão.`}</> : <b>Você completou o cartão de {card.cycle} pedidos!</b>} {card.progress}</p>
          {card.cycle <= 30 && <div className="sd-stamps" aria-hidden="true">{Array.from({ length: card.cycle }, (_, i) => <i key={i} className={i < card.inCycle ? `is-on ${i === card.inCycle - 1 ? 'is-last' : ''}` : undefined} />)}</div>}
        </section>
      )}
      <ol aria-label="Andamento do pedido" className="sd-steps">
        {steps.map((s, i) => {
          const complete = i < current || done;
          return <li key={s.title} aria-current={i === current && !done ? 'step' : undefined} className={complete ? 'is-done' : i === current ? 'is-now' : undefined}><i aria-hidden="true">{complete && <Check className="h-5 w-5" strokeWidth={3} />}</i><span>{s.title}</span><span>{i <= current ? hhmm(s.at) : ''}</span></li>;
        })}
      </ol>
      {order.payment_method === 'PIX' && !order.paid_at && !done && <div className="sd-pad"><OrderPixBlock order={order} /></div>}
      {canMark && (
        <div className="sd-pad">
          <button type="button" onClick={() => setPicking(true)} className={`sd-pin ${courier?.dest ? 'is-on' : ''}`}>
            <span aria-hidden="true">{courier?.dest ? <Check className="sd-ic" /> : <MapPin className="sd-ic" />}</span>
            <span>{courier?.dest ? 'Casa marcada no mapa' : 'Marcar minha casa no mapa'}<small>{courier?.dest ? 'Toque para mudar' : 'Para ver a distância certa quando a moto sair.'}</small></span>
          </button>
        </div>
      )}
      {picking && <Suspense fallback={null}><HousePicker initial={courier?.dest ?? null} street={order.address_street} onClose={() => setPicking(false)} onConfirm={async (home) => { const problem = await saveDestination(order.id, home, 2); if (problem) return problem; await reload(); setPicking(false); return null; }} /></Suspense>}
      {summary}
      {buttons}
    </div>
  );
}
