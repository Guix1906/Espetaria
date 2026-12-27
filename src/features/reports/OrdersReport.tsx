import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Ban, ClipboardList, Download, Eye, MessageCircle, ReceiptText, RefreshCw, Search, Wallet } from 'lucide-react';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { StatusTag } from '../../components/ui/StatusTag';
import type { Period } from '../../components/ui/PeriodPicker';
import { METHOD_LABELS, downloadCsv } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import type { StatusKind } from '../../lib/statusStyles';
import { noteLabel } from '../fiscal/fiscalNotes';
import { INPUT, Panel, maskPhone } from '../loyalty/LoyaltyView';
import { ORDER_CSV_HEADER, ORIGINS, STATES, WAYS, filterOrders, isSale, loadOrderReport, methodsText, orderCsvRows, orderTotals, sortOrders, type OrderFilters, type OrderOrigin, type OrderRow, type OrderSort, type OrderState, type OrderWay } from './orderReport';

const PAGE = 50;
const REFRESH_MS = 30_000;
const EMPTY: OrderFilters = { method: '', way: '', state: '', origin: '', search: '' };
const STATE_KIND: Record<OrderState, StatusKind> = { DONE: 'ready', OPEN: 'preparing', WAITING: 'reserved', EXPIRED: 'alert', CANCELLED: 'alert' };
const dateOf = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const phoneOf = (p: string) => maskPhone(p.replace(/\D/g, ''));
const noteOf = (r: OrderRow) => (!r.note && !isSale(r) ? '—' : noteLabel(r.note));
const COLUMNS: { id: OrderSort | 'payment'; label: string; right?: boolean }[] = [
  { id: 'number', label: 'Nº pedido' }, { id: 'state', label: 'Status' }, { id: 'customer', label: 'Cliente' }, { id: 'origin', label: 'Origem' }, { id: 'at', label: 'Data' },
  { id: 'way', label: 'Forma de entrega' }, { id: 'payment', label: 'Pagamento' }, { id: 'value', label: 'Valor', right: true }, { id: 'note', label: 'Nota fiscal' },
];

/** Todos os pedidos do período, de qualquer canal. Atualiza sozinho enquanto a tela está aberta. */
export function OrdersReport({ period, onOpenFiscal }: { period: Period; onOpenFiscal?: () => void }) {
  const [result, setResult] = useState<{ key: string; rows: OrderRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<OrderFilters>(EMPTY);
  const [sort, setSort] = useState<{ by: OrderSort; desc: boolean }>({ by: 'at', desc: true });
  const [limit, setLimit] = useState(PAGE);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const request = useRef(0);
  const key = `${period.from}|${period.to}`;

  const reload = useCallback(async () => {
    const id = ++request.current;
    try {
      const rows = await loadOrderReport(period.from, period.to);
      if (id === request.current) { setResult({ key: `${period.from}|${period.to}`, rows }); setError(null); }
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'Não foi possível carregar os pedidos.');
    }
  }, [period.from, period.to]);
  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, REFRESH_MS);
    return () => { request.current += 1; window.clearInterval(timer); };
  }, [reload]);

  const rows = result?.key === key ? result.rows : null;
  const totals = useMemo(() => orderTotals(rows ?? []), [rows]);
  const shown = useMemo(() => sortOrders(filterOrders(rows ?? [], filters), sort.by, sort.desc), [rows, filters, sort]);
  const methods = useMemo(() => [...new Set((rows ?? []).flatMap((r) => r.methods))].sort(), [rows]);
  const open = rows?.find((r) => r.key === openKey) ?? null;
  const set = (patch: Partial<OrderFilters>) => { setFilters((f) => ({ ...f, ...patch })); setLimit(PAGE); };
  const filtering = JSON.stringify(filters) !== JSON.stringify(EMPTY);
  const shownTotal = orderTotals(shown).value;
  const sortBy = (by: OrderSort) => setSort((s) => (s.by === by ? { by, desc: !s.desc } : { by, desc: by === 'number' || by === 'at' || by === 'value' }));

  const alert = error && (
    <div role="alert" className="notice border-rose-200 bg-rose-50 text-rose-800"><p className="flex-1">Não foi possível atualizar os pedidos: {error}</p>
      <button type="button" className="btn-secondary min-h-[44px]" onClick={() => void reload()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Tentar de novo</button></div>
  );
  if (!rows) return alert || <div className="surface-card p-6"><BrandLoader size={76} label="Carregando os pedidos..." /></div>;

  return (
    <div className="space-y-5">
      {alert}
      <section aria-label="Resumo dos pedidos" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard label="Total de pedidos" value={totals.count.toLocaleString('pt-BR')} icon={ClipboardList} hint={totals.open ? `${totals.open} em andamento` : 'De todos os canais'} />
        <KpiCard label="Pedidos cancelados" value={totals.cancelled.toLocaleString('pt-BR')} icon={Ban} hint={totals.expired ? `Mais ${totals.expired} com pagamento online expirado` : 'Não entram nas vendas'} />
        <KpiCard label="Total das vendas" value={formatBRL(totals.value)} icon={Wallet} tone="success" hint="Sem cancelados nem pagamento online pendente" />
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <Split title="Vendas por forma de entrega" rows={totals.byWay.map((g) => ({ ...g, label: WAYS[g.key], on: filters.way === g.key, pick: () => set({ way: filters.way === g.key ? '' : g.key }) }))} />
        <Split title="Vendas por origem" rows={totals.byOrigin.map((g) => ({ ...g, label: ORIGINS[g.key], on: filters.origin === g.key, pick: () => set({ origin: filters.origin === g.key ? '' : g.key }) }))} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.6fr)]">
        <select aria-label="Pagamento" className={INPUT} value={filters.method} onChange={(e) => set({ method: e.target.value })}>
          <option value="">Pagamento</option>{methods.map((m) => <option key={m} value={m}>{METHOD_LABELS[m] ?? m}</option>)}
        </select>
        <select aria-label="Forma de entrega" className={INPUT} value={filters.way} onChange={(e) => set({ way: e.target.value as '' | OrderWay })}>
          <option value="">Entrega</option>{Object.entries(WAYS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label="Status" className={INPUT} value={filters.state} onChange={(e) => set({ state: e.target.value as '' | OrderState })}>
          <option value="">Status</option>{Object.entries(STATES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label="Origem" className={INPUT} value={filters.origin} onChange={(e) => set({ origin: e.target.value as '' | OrderOrigin })}>
          <option value="">Origem</option>{Object.entries(ORIGINS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label className="relative col-span-2 lg:col-span-1"><span className="sr-only">Buscar pedido</span>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input type="search" className={`${INPUT} !pl-9`} placeholder="Nº, cliente, telefone ou item" value={filters.search} onChange={(e) => set({ search: e.target.value })} />
        </label>
      </div>

      <section className="surface-card overflow-hidden" aria-label="Pedidos">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <p className="text-sm text-ink-secondary" role="status">{shown.length.toLocaleString('pt-BR')} {shown.length === 1 ? 'pedido' : 'pedidos'}{filtering && <> · vendas <strong className="font-mono text-ink">{formatBRL(shownTotal)}</strong> <button type="button" className="ml-1 font-semibold text-brand-700 underline underline-offset-2" onClick={() => { setFilters(EMPTY); setLimit(PAGE); }}>Limpar filtros</button></>}</p>
          <div className="flex flex-wrap gap-2">
            {onOpenFiscal && <button type="button" className="btn-secondary min-h-[44px]" onClick={onOpenFiscal}><ReceiptText className="h-4 w-4" aria-hidden="true" />Emitir notas em lote</button>}
            <button type="button" className="btn-secondary min-h-[44px]" disabled={!shown.length} onClick={() => downloadCsv(`pedidos_${period.from}_${period.to}.csv`, ORDER_CSV_HEADER, orderCsvRows(shown))}><Download className="h-4 w-4" aria-hidden="true" />Exportar</button>
          </div>
        </div>
        {shown.length === 0 ? <div className="p-4"><EmptyState icon={ClipboardList} title="Nenhum pedido encontrado" description={rows.length ? 'Mude os filtros ou a busca.' : 'Os pedidos aparecem aqui sozinhos, assim que forem lançados.'} /></div> : (
          <>
            <div className="hidden overflow-x-auto xl:block">
              <table className="data-table !min-w-[980px]">
                <thead><tr>
                  {COLUMNS.map((c, i) => (
                    <th key={c.id} aria-sort={sort.by === c.id ? (sort.desc ? 'descending' : 'ascending') : undefined} className={`${i === 0 ? 'pl-4' : ''} ${c.right ? 'text-right' : ''} ${c.id === 'note' ? 'pl-6' : ''}`}>
                      {c.id === 'payment' ? c.label : <button type="button" className="inline-flex min-h-[32px] items-center gap-1 font-semibold hover:text-ink" onClick={() => sortBy(c.id as OrderSort)}>{c.label}{sort.by === c.id && (sort.desc ? <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />)}</button>}
                    </th>
                  ))}
                  <th className="pr-4" aria-label="Ver pedido" />
                </tr></thead>
                <tbody>
                  {shown.slice(0, limit).map((r) => (
                    <tr key={r.key}>
                      <td className="pl-4 font-mono font-semibold text-ink">#{r.number}</td>
                      <td className="pr-3"><StatusTag kind={STATE_KIND[r.state]}>{STATES[r.state]}</StatusTag></td>
                      <td className="max-w-[160px] truncate pr-3">{r.customer ?? '—'}</td>
                      <td className="pr-3">{ORIGINS[r.origin]}{r.staff && r.origin === 'GARCOM' && <span className="block max-w-[150px] truncate text-xs text-ink-muted">{r.staff}</span>}</td>
                      <td className="whitespace-nowrap pr-3 tabular-nums">{dateOf(r.at)}<span className="block text-xs text-ink-muted">{timeOf(r.at)}</span></td>
                      <td className="pr-3">{WAYS[r.way]}{r.place && <span className="block text-xs text-ink-muted">{r.place}</span>}</td>
                      <td className="pr-3">{methodsText(r) || '—'}</td>
                      <td className={`whitespace-nowrap text-right font-mono font-semibold ${isSale(r) ? 'text-ink' : 'text-ink-muted line-through'}`}>{formatBRL(r.value)}</td>
                      <td className="whitespace-nowrap pl-6 text-ink-secondary">{noteOf(r)}</td>
                      <td className="pr-4 text-right"><button type="button" className="icon-button h-11 w-11" aria-label={`Ver pedido ${r.number}`} onClick={() => setOpenKey(r.key)}><Eye className="h-4 w-4" aria-hidden="true" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line xl:hidden">
              {shown.slice(0, limit).map((r) => (
                <li key={r.key}><button type="button" className="w-full px-4 py-3 text-left text-sm hover:bg-surface-muted" onClick={() => setOpenKey(r.key)}>
                  <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate font-semibold text-ink"><span className="font-mono">#{r.number}</span>{(r.customer || r.place) && ` · ${r.customer ?? r.place}`}</span><span className={`shrink-0 font-mono font-semibold ${isSale(r) ? 'text-ink' : 'text-ink-muted line-through'}`}>{formatBRL(r.value)}</span></span>
                  <span className="mt-0.5 block text-ink-secondary">{WAYS[r.way]} · {ORIGINS[r.origin]}</span>
                  <span className="mt-0.5 block text-[13px] text-ink-muted">{dateOf(r.at)} às {timeOf(r.at)}{r.methods.length > 0 && ` · ${methodsText(r)}`}</span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-2"><StatusTag kind={STATE_KIND[r.state]}>{STATES[r.state]}</StatusTag>{isSale(r) && <span className="text-[13px] text-ink-muted">Nota: {noteLabel(r.note).toLowerCase()}</span>}</span>
                </button></li>
              ))}
            </ul>
            {shown.length > limit && <div className="p-3 text-center"><button type="button" className="btn-secondary min-h-[44px]" onClick={() => setLimit((n) => n + PAGE)}>Mostrar mais ({shown.length - limit})</button></div>}
          </>
        )}
      </section>
      {open && <OrderDetail row={open} onClose={() => setOpenKey(null)} />}
    </div>
  );
}

function Split({ title, rows }: { title: string; rows: { key: string; label: string; count: number; total: number; on: boolean; pick: () => void }[] }) {
  return (
    <section className="surface-card p-2" aria-label={title}>
      <h2 className="px-2 pb-1 pt-2 text-[15px] font-semibold text-ink">{title}</h2>
      <ul>{rows.map((r) => (
        <li key={r.key}><button type="button" aria-pressed={r.on} onClick={r.pick} className={`flex min-h-[44px] w-full items-center gap-3 rounded-md px-2 text-left text-sm ${r.on ? 'bg-surface-muted font-semibold' : 'hover:bg-surface-muted'}`}>
          <span className="min-w-0 flex-1 text-ink">{r.label}</span><span className="text-ink-muted">{r.count} {r.count === 1 ? 'pedido' : 'pedidos'}</span><span className="w-28 text-right font-mono font-semibold text-ink">{formatBRL(r.total)}</span>
        </button></li>
      ))}</ul>
    </section>
  );
}

function OrderDetail({ row: r, onClose }: { row: OrderRow; onClose: () => void }) {
  const digits = r.phone?.replace(/\D/g, '') ?? '';
  const info: [string, string | null][] = [
    ['Origem', `${ORIGINS[r.origin]}${r.staff ? ` · ${r.staff}` : ''}`], ['Forma de entrega', `${WAYS[r.way]}${r.place ? ` · ${r.place}` : ''}`], ['Pagamento', methodsText(r) || 'Ainda não pago'], ['Nota fiscal', noteOf(r)],
    ['Cliente', r.customer], ['Telefone', r.phone ? phoneOf(r.phone) : null], ['Endereço', r.address], ['Observação', r.notes], ['Motivo', r.cancelReason],
  ];
  return (
    <Dialog label={`Pedido ${r.number}`} onClose={onClose}>
      <Panel title={`Pedido #${r.number}`} subtitle={`${dateOf(r.at)} às ${timeOf(r.at)}`} onClose={onClose} footer={<>
        {digits.length >= 10 && <a className="btn-secondary min-h-[44px] rounded-md px-4 text-[15px]" href={`https://wa.me/55${digits.replace(/^55(?=\d{10,11}$)/, '')}`} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" aria-hidden="true" />WhatsApp</a>}
        <button type="button" className="btn-ghost min-h-[44px]" onClick={onClose}>Fechar</button></>}>
        <StatusTag kind={STATE_KIND[r.state]}>{STATES[r.state]}</StatusTag>
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">{info.filter(([, v]) => v).map(([label, v]) => <div key={label}><dt className="text-xs text-ink-muted">{label}</dt><dd className="break-words text-ink">{v}</dd></div>)}</dl>
        <section><h3 className="mb-1 text-[15px] font-semibold text-ink">Itens</h3>
          <ul className="divide-y divide-line text-sm">{r.items.map((i, n) => (
            <li key={n} className={`flex justify-between gap-3 py-2 ${i.cancelled ? 'text-ink-muted line-through' : ''}`}><span className="min-w-0">{i.quantity}x {i.name}{i.notes && <span className="block text-[13px] text-ink-muted">{i.notes}</span>}</span><span className="shrink-0 font-mono">{formatBRL(i.unitPrice * i.quantity)}</span></li>
          ))}</ul>
          {r.deliveryFee > 0 && <p className="flex justify-between border-t border-line py-2 text-sm text-ink-secondary"><span>Taxa de entrega</span><span className="font-mono">{formatBRL(r.deliveryFee)}</span></p>}
          <p className="flex justify-between border-t border-line pt-2 font-semibold text-ink"><span>Valor do pedido</span><span className="font-mono">{formatBRL(r.value)}</span></p>
        </section>
      </Panel>
    </Dialog>
  );
}
