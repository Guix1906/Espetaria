import { BRAND } from '../../lib/brand';
import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useLivePolling } from '../../lib/useLivePolling';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { DeliveryOrder } from '../../types/domain';
import { OrderStatusView } from './OrderStatusView';
import { SandubaOrderStatus } from './sanduba/SandubaOrderStatus';

const REFRESH_MS = 5_000;

/** Converte a resposta pública (sem telefone nem dados internos) no formato do pedido. */
function toOrder(data: Record<string, unknown>): DeliveryOrder {
  const d = data as Partial<DeliveryOrder> & { items?: Partial<DeliveryOrder['items'][number]>[] };
  return {
    id: String(d.id),
    order_number: Number(d.order_number),
    shift_id: '',
    order_type: d.order_type ?? 'DELIVERY',
    customer_name: d.customer_name ?? '',
    phone: '',
    address_street: d.address_street ?? '',
    address_number: d.address_number ?? '',
    address_neighborhood: d.address_neighborhood ?? '',
    address_complement: d.address_complement ?? null,
    address_reference: d.address_reference ?? null,
    delivery_fee: Number(d.delivery_fee ?? 0),
    subtotal: Number(d.subtotal ?? 0),
    cashback_used: Number(d.cashback_used ?? 0),
    total: Number(d.total ?? 0),
    payment_method: d.payment_method ?? 'PIX',
    cash_change_for: d.cash_change_for != null ? Number(d.cash_change_for) : null,
    status: d.status ?? 'CONFIRMED',
    notes: null,
    driver_name: d.driver_name ?? null,
    created_at: d.created_at ?? new Date().toISOString(),
    confirmed_at: null,
    ready_at: d.ready_at ?? null,
    dispatched_at: d.dispatched_at ?? null,
    delivered_at: d.delivered_at ?? null,
    paid_at: d.paid_at ?? null,
    cancel_reason: d.cancel_reason ?? null,
    pix_qr_code: d.pix_qr_code ?? null,
    pix_expires_at: d.pix_expires_at ?? null,
    items: (d.items ?? []).map((i, index) => ({
      id: String(i.id ?? index),
      delivery_order_id: String(d.id),
      product_id: '',
      product_name: i.product_name ?? '',
      unit_price: Number(i.unit_price ?? 0),
      quantity: Number(i.quantity ?? 0),
      doneness: i.doneness ?? null,
      notes: i.notes ?? null,
      sector: 'KITCHEN',
    })),
  };
}

/**
 * Página pública de acompanhamento (#/pedido/<id>), aberta pelo link da mensagem
 * de WhatsApp. Funciona em qualquer aparelho, sem login e sem ter feito o pedido nele.
 */
export function PublicOrderTrackingPage({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<DeliveryOrder | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading');
  const restaurant = useSettingsStore((s) => s.settings.name);

  useEffect(() => {
    document.title = 'Seu pedido';
    void useSettingsStore.getState().loadRemoteSettings();
    if (!isSupabaseConfigured) {
      // Demonstração local: procura nos pedidos deste aparelho
      const local = useDeliveryStore.getState().deliveryOrders.find((o) => o.id === orderId);
      setOrder(local ?? null);
      setState(local ? 'ready' : 'not_found');
      return;
    }
    void load();
  }, [orderId]);

  const load = async () => {
    const { data, error } = await supabase.rpc('get_delivery_tracking', { p_order_id: orderId });
    if (error) {
      // UUID inválido também cai aqui: trata como pedido não encontrado
      // Falha passageira com o pedido já na tela: mantém o que já foi mostrado
      setState((prev) => (error.code === '22P02' ? 'not_found' : prev === 'ready' ? 'ready' : 'error'));
    } else if (!data) {
      setState('not_found');
    } else {
      setOrder(toOrder(data as Record<string, unknown>));
      setState('ready');
    }
  };

  // Atualiza sozinho até o pedido terminar (entregue ou cancelado)
  const finished = order?.status === 'DELIVERED' || order?.status === 'CANCELLED';
  useLivePolling(load, REFRESH_MS, isSupabaseConfigured && state !== 'not_found' && !finished);

  if (BRAND.id === 'pontox' && state !== 'not_found' && order) return (
    <div className="menu-dark sdel"><SandubaOrderStatus order={order} onBack={() => window.location.assign('/cardapio')} backLabel="Ver cardápio" /></div>
  );

  return (
    <div className={`menu-dark min-h-screen bg-surface font-sans text-ink ${BRAND.id === 'pontox' ? 'sdel' : ''}`}>
      {/* Mesma identidade do cardápio digital: brasa acesa atrás da logo */}
      {!BRAND.wideLogo ? (
        <header className="relative overflow-hidden border-b border-line">
          <div aria-hidden="true" className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 130%,rgba(255,170,70,.5) 0%,rgba(232,96,40,.38) 24%,rgba(196,38,31,.24) 48%,rgba(23,18,15,0) 80%)' }} />
          <div className="relative mx-auto flex max-w-xl items-center gap-3 px-5 py-2.5">
            <img src={BRAND.logo} alt="" width={48} height={48} className="h-12 w-12 rounded-full border border-[#e8b64a] object-cover" />
            <div className="min-w-0">
              <p className="truncate font-['Oswald',sans-serif] text-[16px] font-semibold uppercase leading-tight tracking-[.5px]">{restaurant}</p>
              <p className="text-[13px] text-[#e8b64a]">Acompanhar pedido</p>
            </div>
          </div>
        </header>
      ) : <header>
        <div aria-hidden="true" className="h-[120px]" style={{ background: 'radial-gradient(circle at 50% 100%,rgba(255,170,70,.55) 0%,rgba(232,96,40,.45) 18%,rgba(196,38,31,.28) 38%,rgba(120,30,20,.12) 58%,rgba(23,18,15,0) 78%)', WebkitMaskImage: 'linear-gradient(180deg,#000 60%,transparent 100%)', maskImage: 'linear-gradient(180deg,#000 60%,transparent 100%)' }} />
        <div className="relative -mt-[76px] flex flex-col items-center px-5">
          <img src={BRAND.wideLogo} alt={restaurant} width={512} height={512} className="h-auto w-[152px] max-w-full object-contain" />
          <p className="mt-1.5 flex items-center gap-2.5 text-[12px] uppercase tracking-[3px] text-[#e8b64a]"><span aria-hidden="true" className="h-px w-7 bg-[#e8b64a]/50" />Acompanhar pedido<span aria-hidden="true" className="h-px w-7 bg-[#e8b64a]/50" /></p>
        </div>
      </header>}
      <main className="mx-auto max-w-xl px-5 pt-4">
        {state === 'loading' && <p className="p-8 text-center text-ink-muted" role="status">Carregando seu pedido...</p>}
        {state === 'error' && <p role="alert" className="rounded-md bg-rose-50 p-3 text-[14px] text-rose-600">Não foi possível carregar o pedido agora. Verifique sua internet e tente de novo.</p>}
        {state === 'not_found' && (
          <div className="space-y-3 rounded-md border border-line bg-surface-soft p-6 text-center">
            <h1 className="text-[20px] font-semibold">Pedido não encontrado</h1>
            <p className="text-[15px] text-ink-muted">Confira se o link está completo ou fale com a gente pelo WhatsApp.</p>
            <a href="/cardapio" className="inline-flex h-12 items-center rounded-md bg-brand-500 px-5 text-[16px] font-semibold text-white">Ver cardápio</a>
          </div>
        )}
        {state !== 'not_found' && order && (
          <OrderStatusView order={order} action={<a href="/cardapio" className="flex h-12 items-center justify-center rounded-md border border-line-strong bg-surface px-2 text-[15px] font-semibold text-brand-700 hover:bg-canvas">Ver cardápio</a>} />
        )}
      </main>
    </div>
  );
}
