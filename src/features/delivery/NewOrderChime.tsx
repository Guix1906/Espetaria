import { useEffect, useMemo, useState } from 'react';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { ringBell, unlockBell, useBellSwitch } from '../../lib/deskBell';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { readSeen, ringingOrders, saveSeen } from './chimeOrders';

/**
 * Pedido novo de entrega ou retirada (Sanduba, 30/12, pedido do dono): o sininho toca UMA vez por pedido, sem repetir.
 * Olha a lista de pedidos, e não a chegada: vale para o tempo real, para a conferência de 5 s e para o que entrou com a tela fechada.
 */
export function NewOrderChime() {
  const orders = useDeliveryStore((s) => s.deliveryOrders);
  const loaded = useDeliveryStore((s) => s.ordersLoaded);
  const { notify } = useFeedback();
  const [seen, setSeen] = useState(readSeen);
  const fresh = useMemo(() => (loaded && seen ? ringingOrders(orders, seen) : []), [orders, loaded, seen]);

  useEffect(() => {
    if (!loaded || seen) return;
    const start = new Set(ringingOrders(orders, new Set()).map((o) => o.id));
    saveSeen(start); setSeen(start);
  }, [loaded, seen, orders]);

  // O navegador guarda o som até o primeiro toque na tela
  useEffect(() => { window.addEventListener('pointerdown', unlockBell); return () => window.removeEventListener('pointerdown', unlockBell); }, []);

  useEffect(() => {
    if (!fresh.length || !seen) return;
    const first = fresh[0]!;
    notify(fresh.length === 1 ? `Pedido novo #${first.order_number}: ${first.customer_name}, ${first.order_type === 'PICKUP' ? 'retirada' : 'entrega'}.` : `${fresh.length} pedidos novos de delivery.`, 'info');
    if (useBellSwitch.getState().on) ringBell();
    const next = new Set([...seen, ...fresh.map((o) => o.id)]);
    saveSeen(next); setSeen(next);
  }, [fresh, seen, notify]);

  return null;
}
