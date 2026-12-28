import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Dialog } from '../../components/ui/Dialog';
import { formatBRL } from '../../lib/formatters';
import { isLocalTable, localTabPhone, tabCustomerName } from '../../lib/localTables';
import { perPersonShare } from '../../lib/tabBalance';
import type { OrderItem, RestaurantTable, Tab } from '../../types/domain';
import { billLines } from './tableItems';

interface TableBillProps {
  table: RestaurantTable;
  tab: Tab;
  items: OrderItem[];
  payments: { id: string; label: string; amount: number }[];
  paid: number;
  due: number;
  /** O X leva de volta à lista de mesas ou só fecha a conta. */
  closeLabel: string;
  onClose: () => void;
  /** Avisos da equipe (em fechamento), abaixo da conta. */
  notice?: ReactNode;
  actions: ReactNode;
  children?: ReactNode;
}

/**
 * Conta da mesa no Sanduba (28/12, pedido do dono): feita para virar a tela para o cliente.
 * Só o que ele confere (itens, valores e o total grande); preparo, impressão e troca ficam fora daqui.
 */
export function TableBill({ table, tab, items, payments, paid, due, closeLabel, onClose, notice, actions, children }: TableBillProps) {
  const lines = billLines(items);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const local = isLocalTable(table);
  const name = tabCustomerName(table, tab.customer_name);
  const people = tab.people_count || 1;
  const title = local ? name ?? 'Consumo local' : `Mesa ${String(table.number).padStart(2, '0')}`;
  const opened = new Date(tab.opened_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const subtitle = [local ? localTabPhone(tab.notes) : name, !local && people > 1 ? `${people} pessoas` : null, `aberta às ${opened}`].filter(Boolean).join(' · ');
  const extras = tab.service_fee > 0 || tab.discount > 0;

  return (
    <Dialog label={`Conta de ${title}`} onClose={onClose} placement="sheet">
      <div className="dialog-panel flex max-h-[92dvh] w-full max-w-xl flex-col bg-surface">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 pb-3 pt-4 sm:px-6">
          <div className="min-w-0">
            <p className="text-base font-semibold text-ink-muted">Conta</p>
            <h2 className={`!text-[28px] !font-bold leading-tight text-ink ${local ? 'truncate' : 'whitespace-nowrap'}`}>{title}</h2>
            <p className="truncate text-base text-ink-secondary">{subtitle}</p>
          </div>
          <button type="button" onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-line-strong text-ink active:bg-surface-muted" aria-label={closeLabel} title={closeLabel}>
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6">
          {lines.length === 0 ? (
            <p className="py-10 text-center text-lg text-ink-muted">Nenhum item lançado ainda.</p>
          ) : (
            <ul className="divide-y divide-line" aria-label="Itens da conta">
              {lines.map((line) => (
                <li key={line.key} className="flex items-baseline gap-3 py-3">
                  <span className="w-9 shrink-0 font-mono text-xl font-bold text-ink">{line.quantity}×</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold leading-snug text-ink">{line.name}</span>
                    {line.quantity > 1 && <span className="block text-base text-ink-muted">{formatBRL(line.unitPrice)} cada</span>}
                  </span>
                  <span className="shrink-0 font-mono text-xl font-semibold tabular-nums text-ink">{formatBRL(line.total)}</span>
                </li>
              ))}
            </ul>
          )}
          {(extras || paid > 0) && (
            <dl className="space-y-1.5 border-t border-line py-3 text-lg text-ink-secondary">
              {extras && <Row label="Subtotal" value={formatBRL(tab.subtotal)} />}
              {tab.service_fee > 0 && <Row label="Taxa de serviço" value={formatBRL(tab.service_fee)} />}
              {tab.discount > 0 && <Row label="Desconto" value={`−${formatBRL(tab.discount)}`} />}
              {paid > 0 && <Row label="Total da conta" value={formatBRL(tab.total)} strong />}
              {payments.map((p) => <Row key={p.id} label={`Pago: ${p.label}`} value={`−${formatBRL(p.amount)}`} paid />)}
            </dl>
          )}
          {notice && <div className="pb-3">{notice}</div>}
        </div>

        <footer className="border-t-2 border-ink bg-surface px-4 pt-3 sm:px-6" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
          <div className="flex items-end justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-xl font-bold leading-tight text-ink">{paid > 0 ? (due > 0 ? 'Falta pagar' : 'Conta paga') : 'Total'}</span>
              <span className="block text-base text-ink-muted">{count} {count === 1 ? 'item' : 'itens'}</span>
            </span>
            <strong className="shrink-0 whitespace-nowrap font-mono text-[34px] font-bold leading-none tabular-nums text-ink min-[375px]:text-[38px]">{formatBRL(paid > 0 ? due : tab.total)}</strong>
          </div>
          {people > 1 && tab.total > 0 && due > 0 && (
            <p className="mt-2 flex items-baseline justify-between gap-2 text-lg text-ink-secondary">
              <span>Dividindo por {people}</span><span className="font-mono font-semibold tabular-nums text-ink">{formatBRL(perPersonShare(tab.total, people, tab.total))} cada</span>
            </p>
          )}
          <div className="mt-3 space-y-2">{actions}</div>
        </footer>
        {children}
      </div>
    </Dialog>
  );
}

function Row({ label, value, strong, paid }: { label: string; value: string; strong?: boolean; paid?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'font-semibold text-ink' : paid ? 'text-emerald-800' : ''}`}>
      <dt className="min-w-0">{label}</dt><dd className="shrink-0 font-mono tabular-nums">{value}</dd>
    </div>
  );
}
