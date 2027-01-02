import { useState } from 'react';
import { formatBRL } from '../../../lib/formatters';
import type { DeliveryOrder } from '../../../types/domain';
import { hhmm } from '../OrderStatusView';
import { cancelAsCustomer, type Cancellation } from '../onlineRefund';
import { Close, Sheet } from './SandubaSheets';

/** "Cancelar pedido" do cliente, só em pedido pago pelo site, ainda em preparo e em até 1 hora do pagamento (pedido do dono, 01/01). */
export function CancelPaidOrder({ order, info, onCancelled }: { order: DeliveryOrder; info: Cancellation; onCancelled: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!info.until) return null;
  const pix = order.payment_method === 'PIX';
  const confirm = async () => {
    setBusy(true); setProblem(null);
    const failed = await cancelAsCustomer(order.id);
    setBusy(false);
    if (failed) { setProblem(failed); return; }
    setAsking(false);
    onCancelled();
  };
  return (
    <>
      <div className="sd-pad"><button type="button" className="sd-drop" onClick={() => { setProblem(null); setAsking(true); }}>Cancelar pedido<small>até {hhmm(info.until)}, com o dinheiro de volta</small></button></div>
      {asking && (
        <Sheet label="Cancelar o pedido" onClose={() => { if (!busy) setAsking(false); }}>
          <div className="sd-now sd-ask">
            <h1>Cancelar o pedido?</h1>
            <p>O pedido {order.order_number} sai do preparo e {formatBRL(info.amount)} {pix ? 'voltam para a conta que fez o PIX' : 'voltam para o cartão e aparecem na fatura'}. Não dá para desfazer.</p>
            {problem && <p role="alert" className="sd-short">{problem}</p>}
            <div className="mt-5 grid gap-3">
              <button type="button" className="sd-gold" disabled={busy} onClick={() => setAsking(false)}>Manter meu pedido</button>
              <button type="button" className="sd-ghost" disabled={busy} onClick={() => void confirm()}>{busy ? 'Cancelando...' : 'Cancelar e receber de volta'}</button>
            </div>
          </div>
          {!busy && <Close onClose={() => setAsking(false)} />}
        </Sheet>
      )}
    </>
  );
}
