import { BRAND } from '../../lib/brand';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Clock, Plus, Printer, Receipt, Trash2, Users, X } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { TableSettlementModal } from '../cashier/TableSettlementModal';
import { formatBRL, formatDoneness, getTableStatusConfig } from '../../lib/formatters';
import { STATUS_STYLES, tableStatusKind, type StatusKind } from '../../lib/statusStyles';
import { openFor } from '../../components/ui/TableCard';
import { CancelOrdersButton } from '../tables/CancelOrdersButton';
import { useStockStore } from '../../stores/useStockStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useTableStore } from '../../stores/useTableStore';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { askReturnToStock } from '../../lib/askReturnToStock';
import { canCloseTabs } from '../../lib/tabPermissions';
import { useTabBalance } from '../../lib/tabBalance';
import type { OrderItem, RestaurantTable, Tab } from '../../types/domain';
import { isLocalTable, localTabPhone, tabCustomerName } from '../../lib/localTables';
import { billRequestSummary, firstName, isTabInClosing, orderAuthorLabel, receiptSummary, staffNameOf, useStaffNameMap } from '../../lib/staffNames';

interface TableDrawerProps {
  table: RestaurantTable;
  tab?: Tab;
  items: OrderItem[];
  readyCount?: number;
  now: number;
  onClose: () => void;
  onOrder: () => void;
  onPrint: () => void;
  onTransfer: () => void;
}

const ITEM_STAGE: Record<string, { label: string; kind: StatusKind } | undefined> = {
  RECEIVED: { label: 'Recebido', kind: 'occupied' },
  IN_PREPARATION: { label: BRAND.id === 'pontox' ? 'Em preparo' : 'Na brasa', kind: 'preparing' },
  READY: { label: 'Pronto', kind: 'ready' },
};

/** Gaveta da mesa: entra pela direita e mostra a comanda inteira com um toque no cartão. */
export function TableDrawer({ table, tab, items, readyCount = 0, now, onClose, onOrder, onPrint, onTransfer }: TableDrawerProps) {
  const [closing, setClosing] = useState(false);
  const [paying, setPaying] = useState(false);
  const products = useStockStore((s) => s.products);
  const imageOf = useMemo(() => new Map(products.map((p) => [p.id, p.image_url])), [products]);
  const padNumber = String(table.number).padStart(2, '0');
  const status = getTableStatusConfig(table.status);
  const kind = tableStatusKind(table.status);
  const opened = openFor(tab?.opened_at, now);
  const visible = items.filter((i) => i.status !== 'CANCELLED').sort((a, b) => a.created_at.localeCompare(b.created_at));
  const quantity = visible.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = tab?.subtotal ?? visible.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  const local = isLocalTable(table);
  const customerName = tabCustomerName(table, tab?.customer_name);
  // Consumo local: o título é o nome do cliente; embaixo, WhatsApp e "Consumo local"
  const title = local ? customerName ?? 'Consumo local' : `Mesa ${padNumber}`;
  const customer = local ? [localTabPhone(tab?.notes), 'Consumo local'].filter(Boolean).join(' · ') : customerName;
  const currentProfile = useAuthStore((s) => s.currentProfile);
  const currentShift = useShiftStore((s) => s.currentShift);
  const { notify, requestText, requestChoice } = useFeedback();
  const canCancel = ['MASTER', 'GERENTE'].includes(currentProfile.role);
  const orders = useTableStore((s) => s.orders);
  const orderById = useMemo(() => new Map(orders.filter((o) => o.tab_id === tab?.id).map((o) => [o.id, o])), [orders, tab?.id]);
  const { names, me } = useStaffNameMap([...[...orderById.values()].map((o) => o.created_by), tab?.payment_received_by, tab?.bill_requested_by]);
  const billSummary = billRequestSummary(tab, names, me);
  const inClosing = isTabInClosing(tab);
  const { paid, due } = useTabBalance(tab);

  // Mesma regra da lista do garçom: motivo obrigatório, fica na auditoria e, se já estava na brasa, pergunta do estoque
  const cancelItem = async (item: OrderItem) => {
    if (!currentShift) { notify('Turno fechado: não é possível alterar a comanda.', 'error'); return; }
    const reason = await requestText({
      title: `Cancelar ${item.quantity}x ${item.product_name}`,
      label: 'Motivo do cancelamento',
      message: item.status === 'DELIVERED' ? 'O item sai da conta da mesa e fica registrado na auditoria.' : item.status === 'RECEIVED' ? 'O item ainda não entrou em preparo.' : 'Este item já está em produção: a churrasqueira/cozinha recebe um cupom de cancelamento.',
      initialValue: 'Cliente desistiu',
      confirmText: 'Cancelar item',
      danger: true,
    });
    if (!reason) return;
    let returnStock: boolean | undefined;
    if (item.status === 'IN_PREPARATION' && products.find((p) => p.id === item.product_id)?.tracks_stock) {
      const answer = await askReturnToStock(requestChoice, `${item.quantity}x ${item.product_name}`);
      if (answer === null) return;
      returnStock = answer;
    }
    try {
      useTableStore.getState().cancelOrderItemAtomic(item.id, reason, currentProfile.id, currentShift.id, returnStock);
      notify(item.status === 'DELIVERED' ? 'Item excluído da conta.' : 'Item cancelado. Cupom de cancelamento enviado à produção.', 'success');
    } catch (error: unknown) {
      notify(error instanceof Error ? error.message : 'Não foi possível cancelar o item.', 'error');
    }
  };

  // Fecha com o mesmo deslize, ao contrário
  const close = () => setClosing(true);
  // Liga a entrada só depois que a janela já está na tela; assim o deslize aparece de verdade
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setEntered(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, []);
  useEffect(() => {
    if (!closing) return;
    const id = window.setTimeout(onClose, 250);
    return () => window.clearTimeout(id);
  }, [closing, onClose]);
  const then = (action: () => void) => () => { action(); onClose(); };

  return (
    <Dialog label={title} onClose={close} placement="drawer">
      {/* Cobrar: o pagamento entra ao lado (à esquerda) da lista de itens, sem repetir a descrição */}
      {paying && !closing && (
        <TableSettlementModal table={table} isOpen variant="payment" onClose={() => setPaying(false)} onFinished={onClose} />
      )}
      <div className={`dialog-panel table-drawer flex flex-col ${entered && !closing ? 'table-drawer--in' : ''} ${paying ? 'table-drawer--paying' : ''}`} onClick={(e) => e.stopPropagation()}>
        <header className="border-b border-line px-4 pb-3 pt-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className={`text-2xl font-bold leading-tight text-ink ${local ? 'truncate' : 'font-mono tabular-nums'}`}>{title}</h2>
              {customer && <p className="truncate text-sm text-ink-secondary" title={customer}>{customer}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button type="button" onClick={onPrint} className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink" title="Imprimir pré-conta" aria-label="Imprimir pré-conta">
                <Printer className="h-5 w-5" />
              </button>
              <button type="button" onClick={then(onTransfer)} className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink" title={local ? 'Passar para uma mesa' : 'Transferir mesa'} aria-label={local ? 'Passar para uma mesa' : 'Transferir mesa'}>
                <ArrowLeftRight className="h-5 w-5" />
              </button>
              <button type="button" onClick={close} className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink" title="Fechar" aria-label="Fechar">
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-ink-muted">
            <span className={`status-badge ${STATUS_STYLES[kind]}`}>{inClosing ? `Em fechamento — ${firstName(staffNameOf(tab?.payment_received_by, names, me)) || 'garçom'}` : table.status === 'AGUARDANDO_CONTA' && tab?.bill_requested_by ? `Conta pedida — ${firstName(staffNameOf(tab.bill_requested_by, names, me)) || 'equipe'}` : status.label}</span>
            {readyCount > 0 && <span className={`status-badge ${STATUS_STYLES.ready}`}>{readyCount} pronto{readyCount > 1 ? 's' : ''}</span>}
            {opened && <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{opened}</span>}
            {!local && <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" aria-hidden="true" />{tab?.people_count || 1}</span>}
          </div>
        </header>

        <div className="px-4 pt-3">
          <button type="button" onClick={then(onOrder)} className="btn-secondary min-h-[44px] w-full">
            <Plus className="h-4 w-4" aria-hidden="true" />Adicionar itens
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-ink-muted">Nenhum item lançado ainda.</p>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface">
              {visible.map((item) => {
                const image = imageOf.get(item.product_id);
                const stage = ITEM_STAGE[item.status];
                const author = orderAuthorLabel(orderById.get(item.order_id), names, me);
                const detail = [item.doneness ? formatDoneness(item.doneness) : null, item.notes, author ? `por ${author}` : null].filter(Boolean).join(' · ');
                return (
                  <li key={item.id} className="flex gap-3 px-3 py-2.5">
                    {image ? (
                      <img src={image} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-md object-cover" />
                    ) : (
                      <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-surface-muted text-base font-semibold text-ink-muted">
                        {item.product_name.charAt(0).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold leading-snug text-ink">{item.product_name}</p>
                        {stage && <span className={`status-badge shrink-0 ${STATUS_STYLES[stage.kind]}`}>{stage.label}</span>}
                      </div>
                      {detail && <p className="mt-0.5 text-xs leading-snug text-ink-muted">{detail}</p>}
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="font-mono text-[13px] tabular-nums text-ink-muted">{item.quantity} × {formatBRL(item.unit_price)}</span>
                        <span className="flex items-center gap-1">
                          <span className="font-mono text-sm font-semibold tabular-nums text-ink">{formatBRL(item.unit_price * item.quantity)}</span>
                          {canCancel && (
                            <button type="button" onClick={() => void cancelItem(item)} className="-my-1.5 -mr-1.5 flex h-9 w-9 items-center justify-center rounded-md text-ink-muted hover:bg-rose-50 hover:text-rose-700" title="Cancelar item" aria-label={`Cancelar ${item.quantity}x ${item.product_name}`}>
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="border-t border-line bg-surface-soft px-4 pb-4 pt-3">
          {billSummary && <p className="mb-2 text-sm font-medium text-ink-secondary">{billSummary}</p>}
          {inClosing && tab && (
            <div role="status" className="mb-3 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-900">
              <p className="font-semibold">Em fechamento</p>
              <p>{receiptSummary(tab, names, me)}</p>
              {tab.payment_received_notes && <p className="text-brand-800">Obs.: {tab.payment_received_notes}</p>}
            </div>
          )}
          <dl className="space-y-1 text-sm text-ink-secondary">
            <div className="flex justify-between"><dt>{quantity} {quantity === 1 ? 'item' : 'itens'}</dt><dd className="font-mono tabular-nums">{formatBRL(subtotal)}</dd></div>
            {!!tab?.service_fee && <div className="flex justify-between"><dt>Taxa de serviço</dt><dd className="font-mono tabular-nums">{formatBRL(tab.service_fee)}</dd></div>}
            {!!tab?.discount && <div className="flex justify-between"><dt>Desconto</dt><dd className="font-mono tabular-nums">−{formatBRL(tab.discount)}</dd></div>}
          </dl>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-lg font-semibold text-ink">Total</span>
            <span className="font-mono text-3xl font-bold tabular-nums text-ink">{formatBRL(tab?.total ?? subtotal)}</span>
          </div>
          {paid > 0 && (
            <dl className="mt-1 space-y-0.5 text-base">
              <div className="flex justify-between text-emerald-800"><dt>Já pago</dt><dd className="font-mono tabular-nums">{formatBRL(paid)}</dd></div>
              <div className="flex justify-between font-semibold text-ink"><dt>Falta pagar</dt><dd className="font-mono tabular-nums">{formatBRL(due)}</dd></div>
            </dl>
          )}
          {!paying && canCloseTabs(currentProfile.role) && (
            <button type="button" onClick={() => setPaying(true)} className="btn-primary mt-3 min-h-[52px] w-full text-base">
              <Receipt className="h-5 w-5" aria-hidden="true" />Cobrar ou receber parte
            </button>
          )}
          {!paying && BRAND.id === 'pontox' && tab && <div className="mt-2"><CancelOrdersButton table={table} tab={tab} onDone={(freed) => { if (freed) onClose(); }} /></div>}
        </footer>
      </div>
    </Dialog>
  );
}
