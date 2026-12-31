import { useEffect, useMemo, useRef, useState } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { ringBell, stopBell, unlockBell, useBellSwitch } from '../../lib/deskBell';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { MIN_RING_MS, readSeen, REPEAT_MS, ringingOrders, saveSeen } from './chimeOrders';

/**
 * Pedido novo de entrega ou retirada (Sanduba, 30/12, pedido do dono): o sininho toca e repete até alguém tocar na tela.
 * Olha a lista de pedidos, e não a chegada: vale para o tempo real, para a conferência de 5 s e para o que entrou com a tela fechada.
 */
export function NewOrderChime() {
  const orders = useDeliveryStore((s) => s.deliveryOrders);
  const loaded = useDeliveryStore((s) => s.ordersLoaded);
  const on = useBellSwitch((s) => s.on);
  const { notify } = useFeedback();
  const [seen, setSeen] = useState(readSeen);
  const ringing = useMemo(() => (loaded && seen ? ringingOrders(orders, seen) : []), [orders, loaded, seen]);
  const ids = ringing.map((o) => o.id).sort().join(',');
  const current = useRef(ringing); current.current = ringing;
  const told = useRef(new Set<string>());

  useEffect(() => {
    if (!loaded || seen) return;
    const start = new Set(ringingOrders(orders, new Set()).map((o) => o.id));
    saveSeen(start); setSeen(start);
  }, [loaded, seen, orders]);

  // O navegador guarda o som até o primeiro toque na tela
  useEffect(() => { window.addEventListener('pointerdown', unlockBell); return () => window.removeEventListener('pointerdown', unlockBell); }, []);

  useEffect(() => {
    if (!ids) return;
    const fresh = current.current.filter((o) => !told.current.has(o.id));
    fresh.forEach((o) => told.current.add(o.id));
    if (fresh.length) notify(fresh.length === 1 ? `Pedido novo #${fresh[0]!.order_number}: ${fresh[0]!.customer_name}, ${fresh[0]!.order_type === 'PICKUP' ? 'retirada' : 'entrega'}.` : `${fresh.length} pedidos novos de delivery.`, 'info');
    const since = Date.now();
    const answer = () => {
      if (Date.now() - since < MIN_RING_MS) return;
      setSeen((old) => { const next = new Set([...(old ?? []), ...ids.split(',')]); saveSeen(next); return next; });
    };
    window.addEventListener('pointerdown', answer, true);
    window.addEventListener('keydown', answer, true);
    return () => { window.removeEventListener('pointerdown', answer, true); window.removeEventListener('keydown', answer, true); };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ids || !on) return;
    ringBell();
    const timer = window.setInterval(ringBell, REPEAT_MS);
    return () => { window.clearInterval(timer); stopBell(); };
  }, [ids, on]);

  return null;
}
