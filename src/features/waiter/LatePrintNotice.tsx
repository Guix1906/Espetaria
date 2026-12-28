import { BRAND } from '../../lib/brand';
import { useShallow } from 'zustand/react/shallow';
import { tableShortLabel } from '../../lib/localTables';
import { useLatePrints } from '../../lib/latePrints';
import { useTableStore } from '../../stores/useTableStore';

/** "O pedido está no sistema, mas o papel não saiu": o garçom avisa a produção de viva voz. */
export function LatePrintNotice() {
  const orderIds = useLatePrints((s) => s.orderIds);
  const labels = useTableStore(useShallow((s) => {
    const names = orderIds.map((id) => {
      const order = s.orders.find((o) => o.id === id && o.status !== 'CANCELLED');
      const tab = order && s.tabs.find((t) => t.id === order.tab_id && t.status === 'OPEN');
      const table = tab && s.tables.find((t) => t.id === tab.table_id);
      return table ? tableShortLabel(table, tab.customer_name) : null;
    });
    return [...new Set(names.filter((name): name is string => !!name))];
  }));
  if (!labels.length) return null;
  return (
    <p role="alert" className="mx-3 mt-3 rounded-md bg-rose-50 px-3 py-2 text-base text-rose-800 sm:mx-4">
      <strong className="font-semibold">Não saiu na impressora: {labels.join(', ')}.</strong> O pedido está no sistema. Avise {BRAND.id === 'pontox' ? 'a cozinha' : 'a churrasqueira ou a cozinha'} e não lance de novo.
    </p>
  );
}
