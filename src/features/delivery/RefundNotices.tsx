import { useEffect, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { formatBRL } from '../../lib/formatters';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { DeliveryOrder } from '../../types/domain';
import { cancelledTooLate, type RefundStatus } from './onlineRefund';

type Line = { order_number: number; customer_name: string; total: number };
export interface RefundRow { order_id: string; status: RefundStatus; amount: number; done_at: string | null; order: { order_number: number; customer_name: string } | null }
const LIST = (lines: Line[]) => lines.map((o) => `#${o.order_number} ${o.customer_name} (${formatBRL(o.total)})`).join(', ');
const hour = (at: string) => new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
/** Devolvido fica à vista por 2 horas; depois, só no Financeiro. */
const SHOW_MS = 2 * 3_600_000;

/** Separa o que o sistema está devolvendo do que precisa de gente. Passou de 1 hora não aparece: a regra da loja é não devolver. */
export function splitRefunds(orders: DeliveryOrder[], status: Record<string, RefundStatus>, now = Date.now()): { going: DeliveryOrder[]; manual: DeliveryOrder[] } {
  const due = orders.filter((o) => !cancelledTooLate(o) && status[o.id] !== 'DONE');
  // Acabou de ser cancelado e esta tela ainda não leu a fila: não manda devolver à mão, senão poderia sair duas vezes
  const going = (o: DeliveryOrder) => status[o.id] === 'PENDING' || (!status[o.id] && !!o.cancelled_at && now - Date.parse(o.cancelled_at) < 60_000);
  return { going: due.filter(going), manual: due.filter((o) => !going(o)) };
}

/** As três faixas da aba Delivery (sem consulta, testada). */
export function RefundBanners({ orders, rows, now = Date.now() }: { orders: DeliveryOrder[]; rows: RefundRow[]; now?: number }) {
  const { going, manual } = splitRefunds(orders, Object.fromEntries(rows.map((r) => [r.order_id, r.status])), now);
  const done = rows.filter((r) => r.status === 'DONE' && r.done_at && r.order && now - Date.parse(r.done_at) < SHOW_MS);
  return (
    <>
      {manual.length > 0 && <ManualRefundAlert orders={manual} />}
      {going.length > 0 && <div role="status" className="notice border-amber-300 bg-amber-50 text-amber-900"><p><strong>O dinheiro está voltando sozinho:</strong> {LIST(going)}. Não devolva à mão.</p></div>}
      {done.length > 0 && <div role="status" className="notice border-emerald-300 bg-emerald-50 text-emerald-900"><p><strong>Devolvido ao cliente:</strong> {done.map((r) => `#${r.order!.order_number} ${r.order!.customer_name} (${formatBRL(Number(r.amount))}) às ${hour(r.done_at!)}`).join(', ')}.</p></div>}
    </>
  );
}

const ManualRefundAlert = ({ orders }: { orders: DeliveryOrder[] }) => (
  <div role="alert" className="notice border-rose-200 bg-rose-50 text-rose-800">
    <p><strong>Devolver pagamento no Mercado Pago:</strong> {LIST(orders)}. O pedido foi cancelado, mas o cliente pagou.</p>
  </div>
);

/** Dinheiro a devolver e já devolvido. `orders`: cancelados que ainda constam como pagos pelo Mercado Pago. */
export function RefundNotices({ orders }: { orders: DeliveryOrder[] }) {
  const sanduba = BRAND.id === 'pontox';
  // Muda quando alguém cancela ou quando o pagamento é baixado: aí vale perguntar na hora
  const ids = orders.map((o) => o.id).sort().join(',');
  const [rows, setRows] = useState<RefundRow[] | null>(null);
  useEffect(() => {
    if (!sanduba) return undefined;
    if (!isSupabaseConfigured) { setRows([]); return undefined; }
    let alive = true;
    const load = async () => {
      const { data, error } = await supabase.from('online_refunds').select('order_id, status, amount, done_at, order:delivery_orders(order_number, customer_name)').gte('created_at', new Date(Date.now() - 24 * 3_600_000).toISOString());
      if (alive && !error) setRows(data as unknown as RefundRow[]);
    };
    void load();
    const timer = window.setInterval(() => void load(), ids ? 10_000 : 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [ids, sanduba]);

  if (!sanduba) return orders.length ? <ManualRefundAlert orders={orders} /> : null;
  // Antes de saber, não manda ninguém devolver à mão: poderia devolver duas vezes
  return rows && <RefundBanners orders={orders} rows={rows} />;
}
