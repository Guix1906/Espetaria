import { Bike, MapPin, Pencil, Phone, Printer, ShoppingBag, Trash2, X } from 'lucide-react';
import { Suspense, useState } from 'react';
import { Dialog } from '../../components/ui/Dialog';
import { StatusTag } from '../../components/ui/StatusTag';
import { deliveryPaymentLabel, isPickupOrder, localOrderLabel } from '../../lib/deliveryStatus';
import { formatBRL, formatDoneness } from '../../lib/formatters';
import type { DeliveryOrder } from '../../types/domain';
import { useCancelDeliveryOrder } from '../delivery/useCancelDeliveryOrder';
import { lazyNamed } from '../../lib/lazyWithReload';
import { isEditableOrder, maskPhoneInput } from './staffOrder';
import { useReprintDelivery } from './useReprintDelivery';

const StaffOrderDialog = lazyNamed(() => import('./StaffOrderDialog'), 'StaffOrderDialog');

/** Visão geral do Sanduba (28/12, pedido do dono): tocar no pedido de entrega ou retirada mostra tudo e deixa cancelar, reimprimir e editar dali (29/12). */
export function DeliveryOrderDialog({ order, onClose, onDelivery }: { order: DeliveryOrder; onClose: () => void; onDelivery?: () => void }) {
  const { canCancel, isCancellable, cancel } = useCancelDeliveryOrder();
  const { reprint, busy } = useReprintDelivery();
  const [editing, setEditing] = useState(false);
  const pickup = isPickupOrder(order);
  // Se o pedido sair da produção com a edição aberta, ela continua na tela e o banco explica ao salvar
  // Salvou: fecha tudo (01/01, pedido do dono). Desistiu: volta para o pedido
  if (editing) return <Suspense fallback={null}><StaffOrderDialog edit={order} onSent={onClose} onClose={() => setEditing(false)} /></Suspense>;
  const Icon = pickup ? ShoppingBag : Bike;
  return (
    <Dialog label={`Pedido ${order.order_number}`} onClose={onClose} placement="sheet">
      <div className="dialog-panel flex max-h-[92dvh] w-full max-w-lg flex-col bg-surface">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 pb-3 pt-4 sm:px-6">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-base font-semibold text-ink-muted"><Icon className="h-4 w-4" aria-hidden="true" />{pickup ? localOrderLabel(order) : 'Entrega'}</p>
            <h2 className="!text-[26px] !font-bold leading-tight text-ink">Pedido #{order.order_number}</h2>
            <p className="truncate text-base text-ink-secondary">{order.customer_name}</p>
          </div>
          <button type="button" onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-line-strong text-ink active:bg-surface-muted" aria-label="Fechar"><X className="h-6 w-6" aria-hidden="true" /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-4 sm:px-6">
          <ul className="divide-y divide-line" aria-label="Itens do pedido">
            {order.items.map((i) => (
              <li key={i.id} className="flex items-baseline gap-3 py-2.5">
                <span className="w-9 shrink-0 font-mono text-lg font-bold text-ink">{i.quantity}×</span>
                <span className="min-w-0 flex-1"><span className="block text-base font-semibold text-ink">{i.product_name}</span>
                  {(i.doneness || i.notes) && <span className="block text-sm text-ink-secondary">{[i.doneness && formatDoneness(i.doneness), i.notes].filter(Boolean).join(' · ')}</span>}</span>
                <span className="shrink-0 font-mono text-base tabular-nums text-ink">{formatBRL(i.unit_price * i.quantity)}</span>
              </li>
            ))}
          </ul>
          <div className="space-y-2 border-t border-line py-3 text-base text-ink-secondary">
            {!pickup && <p className="flex items-start gap-2"><MapPin className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" /><span>{[`${order.address_street}, ${order.address_number}`, order.address_neighborhood, order.address_complement, order.address_reference && `Referência: ${order.address_reference}`].filter(Boolean).join(' · ')}</span></p>}
            {order.phone && <p className="flex items-center gap-2"><Phone className="h-4 w-4 shrink-0" aria-hidden="true" />{maskPhoneInput(order.phone)}</p>}
            {order.notes && <p>Recado: {order.notes}</p>}
          </div>
        </div>
        <footer className="space-y-2 border-t-2 border-ink px-4 pt-3 sm:px-6" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
          <p className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 text-base text-ink-secondary">{deliveryPaymentLabel(order.payment_method, order.order_type)}<StatusTag kind={order.paid_at ? 'ready' : 'reserved'}>{order.paid_at ? 'Pago' : 'A receber'}</StatusTag></span>
            <strong className="font-mono text-2xl font-bold tabular-nums text-ink">{formatBRL(order.total)}</strong></p>
          {canCancel && order.status !== 'AWAITING_PAYMENT' && (
            <div className="grid grid-cols-2 gap-2">
              {isEditableOrder(order) && <button type="button" onClick={() => setEditing(true)} className="btn-secondary min-h-[48px] px-2 text-base"><Pencil className="h-4 w-4" aria-hidden="true" />Editar pedido</button>}
              <button type="button" disabled={busy} onClick={() => void reprint(order)} className={`btn-secondary min-h-[48px] px-2 text-base ${isEditableOrder(order) ? '' : 'col-span-2'}`}><Printer className="h-4 w-4" aria-hidden="true" />{busy ? 'Enviando...' : 'Reimprimir'}</button>
            </div>
          )}
          {canCancel && isCancellable(order) && <button type="button" onClick={() => void cancel(order).then((ok) => { if (ok) onClose(); })} className="btn-danger-soft min-h-[48px] w-full text-base"><Trash2 className="h-4 w-4" aria-hidden="true" />Cancelar pedido</button>}
          {onDelivery && <button type="button" onClick={onDelivery} className="btn-ghost min-h-[44px] w-full text-base">Ver na aba Delivery</button>}
        </footer>
      </div>
    </Dialog>
  );
}
