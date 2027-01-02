import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ban, CheckCircle2, Clock3, Download, Receipt, RefreshCw, Search } from 'lucide-react';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiCard } from '../../components/ui/KpiCard';
import { PaymentIcon } from '../../components/ui/PaymentIcon';
import type { Period } from '../../components/ui/PeriodPicker';
import { StatusTag } from '../../components/ui/StatusTag';
import { downloadCsv } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import type { StatusKind } from '../../lib/statusStyles';
import { INPUT } from '../loyalty/LoyaltyView';
import {
  OPERATIONS_CSV_HEADER, OPERATION_STATUS, filterOperations, groupByDay, loadOperations, methodLabel, operationTotals, operationsCsvRows, paymentText,
  type Operation, type OperationFilters, type OperationStatus,
} from './operations';

const PAGE = 100;
const REFRESH_MS = 30_000;
const EMPTY: OperationFilters = { method: '', status: '', search: '' };
const KIND: Record<OperationStatus, StatusKind> = { PAID: 'ready', PENDING: 'preparing', WAITING: 'preparing', EXPIRED: 'reserved', CANCELLED: 'alert', REFUND_DUE: 'alert', KEPT: 'reserved', REFUNDED: 'reserved' };
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dayTitle = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase());
const counts = (o: Operation) => o.status === 'PAID';
const plural = (n: number) => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'operação' : 'operações'}`;

/** Todas as operações do período, uma por pagamento. `onlineOnly` = só o que passou pelo Mercado Pago. */
export function OperationsPanel({ period, onlineOnly = false }: { period: Period; onlineOnly?: boolean }) {
  const [result, setResult] = useState<{ key: string; rows: Operation[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<OperationFilters>(EMPTY);
  const [limit, setLimit] = useState(PAGE);
  const request = useRef(0);
  const key = `${period.from}|${period.to}`;

  const reload = useCallback(async () => {
    const id = ++request.current;
    try {
      const rows = await loadOperations(period.from, period.to);
      if (id === request.current) { setResult({ key: `${period.from}|${period.to}`, rows }); setError(null); }
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'Não foi possível carregar as operações.');
    }
  }, [period.from, period.to]);
  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, REFRESH_MS);
    return () => { request.current += 1; window.clearInterval(timer); };
  }, [reload]);

  const rows = useMemo(() => (result?.key === key ? result.rows.filter((o) => !onlineOnly || o.online) : null), [result, key, onlineOnly]);
  const totals = useMemo(() => operationTotals(rows ?? []), [rows]);
  const shown = useMemo(() => filterOperations(rows ?? [], filters).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [rows, filters]);
  // O total do dia considera tudo que passou no filtro, não só as linhas já abertas na tela
  const dayTotals = useMemo(() => new Map(groupByDay(shown).map((d) => [d.day, d])), [shown]);
  const days = useMemo(() => groupByDay(shown.slice(0, limit)), [shown, limit]);
  const methods = useMemo(() => [...new Set((rows ?? []).map((o) => o.method))].sort((a, b) => methodLabel(a).localeCompare(methodLabel(b), 'pt-BR')), [rows]);
  const set = (patch: Partial<OperationFilters>) => { setFilters((f) => ({ ...f, ...patch })); setLimit(PAGE); };
  const filtering = JSON.stringify(filters) !== JSON.stringify(EMPTY);

  const alert = error && (
    <div role="alert" className="notice border-rose-200 bg-rose-50 text-rose-800"><p className="flex-1">Não foi possível atualizar as operações: {error}</p>
      <button type="button" className="btn-secondary min-h-[44px]" onClick={() => void reload()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Tentar de novo</button></div>
  );
  if (!rows) return alert || <div className="surface-card p-6"><BrandLoader size={76} label="Carregando as operações..." /></div>;

  return (
    <div className="space-y-5">
      {alert}
      {totals.refundDue.length > 0 && (
        <div role="alert" className="notice border-rose-200 bg-rose-50 text-rose-800">
          <p><strong>Devolver no Mercado Pago:</strong> {totals.refundDue.map((o) => `${o.number} ${o.customer ?? ''} (${formatBRL(o.amount)})`).join(', ')}. O pedido foi cancelado, mas o cliente pagou.</p>
        </div>
      )}
      <section aria-label="Resumo das operações" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard label={onlineOnly ? 'Pago online' : 'Total recebido'} value={formatBRL(totals.paid)} icon={CheckCircle2} tone="success" size="lg"
          hint={totals.paidCount ? <>{plural(totals.paidCount)}{onlineOnly && totals.net != null && <> · líquido <span className="font-mono">{formatBRL(totals.net)}</span></>}</> : 'Nada recebido no período'} />
        <KpiCard label={onlineOnly ? 'Aguardando pagamento' : 'A receber'} value={formatBRL(totals.open)} icon={Clock3} hint={totals.openCount ? plural(totals.openCount) : 'Nada pendente'} />
        <KpiCard label="Cancelado ou não pago" value={formatBRL(totals.lost)} icon={Ban} hint={totals.lostCount ? `${plural(totals.lostCount)} fora do total` : 'Nenhuma operação'} />
      </section>

      {totals.byMethod.length > 0 && (
        <section aria-label="Recebido por forma de pagamento" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {totals.byMethod.map((m) => {
            const on = filters.method === m.method;
            return (
              <button key={m.method} type="button" aria-pressed={on} onClick={() => set({ method: on ? '' : m.method })} className={`flex min-h-[60px] items-center gap-3 rounded-xl border px-3 py-2 text-left ${on ? 'border-ink bg-surface-muted' : 'border-line bg-surface hover:bg-surface-soft'}`}>
                <PaymentIcon method={m.method} />
                <span className="min-w-0 flex-1"><span className="block text-sm text-ink-secondary">{methodLabel(m.method)} · {m.count}</span><span className="block font-mono text-lg font-bold leading-tight text-ink">{formatBRL(m.total)}</span></span>
              </button>
            );
          })}
        </section>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
        <select aria-label="Forma de pagamento" className={INPUT} value={filters.method} onChange={(e) => set({ method: e.target.value })}>
          <option value="">Todas as formas</option>{methods.map((m) => <option key={m} value={m}>{methodLabel(m)}</option>)}
        </select>
        <select aria-label="Situação" className={INPUT} value={filters.status} onChange={(e) => set({ status: e.target.value as '' | OperationStatus })}>
          <option value="">Todas as situações</option>{Object.entries(OPERATION_STATUS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label className="relative col-span-2 lg:col-span-1"><span className="sr-only">Buscar operação</span>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input type="search" className={`${INPUT} !pl-9`} placeholder="Nº do pedido, cliente, telefone ou mesa" value={filters.search} onChange={(e) => set({ search: e.target.value })} />
        </label>
      </div>

      <section className="surface-card overflow-hidden" aria-label="Operações">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <p className="text-sm text-ink-secondary" role="status">{plural(shown.length)}{filtering && <> · recebido <strong className="font-mono text-ink">{formatBRL(operationTotals(shown).paid)}</strong> <button type="button" className="ml-1 font-semibold text-brand-700 underline underline-offset-2" onClick={() => { setFilters(EMPTY); setLimit(PAGE); }}>Limpar filtros</button></>}</p>
          <button type="button" className="btn-secondary min-h-[44px]" disabled={!shown.length} onClick={() => downloadCsv(`${onlineOnly ? 'pagamento-online' : 'operacoes'}_${period.from}_${period.to}.csv`, OPERATIONS_CSV_HEADER, operationsCsvRows(shown))}><Download className="h-4 w-4" aria-hidden="true" />Exportar planilha</button>
        </div>
        {shown.length === 0 ? <div className="p-4"><EmptyState icon={Receipt} title="Nenhuma operação encontrada" description={rows.length ? 'Mude os filtros ou a busca.' : onlineOnly ? 'Os pagamentos feitos pelo cliente no cardápio (PIX ou cartão) aparecem aqui sozinhos.' : 'Cada pagamento de mesa, entrega ou retirada aparece aqui sozinho.'} /></div> : days.map((group) => (
          <section key={group.day} aria-label={dayTitle(group.day)}>
            <h2 className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line bg-surface-muted px-4 py-2 text-sm font-semibold text-ink">
              <span>{dayTitle(group.day)}</span>
              <span className="font-normal text-ink-secondary">Recebido <strong className="font-mono text-ink">{formatBRL(dayTotals.get(group.day)?.paid ?? 0)}</strong> em {plural(dayTotals.get(group.day)?.count ?? 0)}</span>
            </h2>
            <ul className="divide-y divide-line">
              {group.rows.map((o) => (
                <li key={o.key} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-sm lg:grid-cols-[52px_110px_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1fr)_110px]">
                  <span className="font-mono text-ink-muted">{timeOf(o.at)}</span>
                  <span className="truncate font-mono font-semibold text-ink" title={o.number}>{o.number}</span>
                  <span className={`text-right font-mono text-base font-semibold lg:order-last ${counts(o) ? 'text-emerald-800' : o.status === 'PENDING' || o.status === 'WAITING' ? 'text-ink' : 'text-ink-muted line-through'}`}>{formatBRL(o.amount)}</span>
                  <span className="col-span-3 min-w-0 lg:col-span-1">
                    <span className="block truncate font-medium text-ink">{o.customer ?? o.place}</span>
                    <span className="block truncate text-[13px] text-ink-muted">{[o.customer && o.place, o.staff && `recebido por ${o.staff}`].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="col-span-3 flex min-w-0 items-center gap-2.5 lg:col-span-1">
                    <PaymentIcon method={o.method} brand={o.brand} />
                    <span className="min-w-0"><span className="block text-ink">{paymentText(o)}</span>
                      {o.providerId && <span className="block truncate text-xs text-ink-muted">Mercado Pago nº {o.providerId}{o.net != null && ` · líquido ${formatBRL(o.net)}`}</span>}</span>
                  </span>
                  <span className="col-span-3 min-w-0 lg:col-span-1"><StatusTag kind={KIND[o.status]}>{OPERATION_STATUS[o.status]}</StatusTag>
                    {o.detail && !counts(o) && <span className="mt-0.5 block truncate text-xs text-ink-muted" title={o.detail}>{o.detail}</span>}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {shown.length > limit && <div className="border-t border-line p-3 text-center"><button type="button" className="btn-secondary min-h-[44px]" onClick={() => setLimit((n) => n + PAGE)}>Mostrar mais ({shown.length - limit})</button></div>}
      </section>
      <p className="text-xs text-ink-muted">{onlineOnly
        ? 'PIX e cartão pagos pelo cliente no cardápio, confirmados pelo Mercado Pago. O número serve para achar o pagamento lá.'
        : 'Uma linha por pagamento: mesa paga em duas formas aparece duas vezes. Só "Pago" entra no total. Na maquininha, a bandeira é a que o caixa escolheu ao receber.'}</p>
    </div>
  );
}
