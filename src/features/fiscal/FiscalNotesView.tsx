import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CircleSlash, Download, Eye, FileCheck2, FileClock, ListChecks, ReceiptText, RefreshCw, Search, Settings, Wallet, X } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { KpiCard } from '../../components/ui/KpiCard';
import { PageHeader } from '../../components/ui/PageHeader';
import { PeriodPicker, SectionTabs, defaultPeriod, type Period } from '../../components/ui/PeriodPicker';
import { StatusTag } from '../../components/ui/StatusTag';
import { METHOD_LABELS, downloadCsv } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { loadFiscalState } from '../settings/FiscalNoteSettingsView';
import { FISCAL_CSV_HEADER, filterFiscalSales, fiscalCsvRows, fiscalTotals, loadFiscalSales, paymentText, reviewBatch, type FiscalChannel, type FiscalSale, type FiscalSituation } from './fiscalSales';

const PAGE = 50;
const SELECT = 'h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base sm:text-sm text-ink';
const CHECK = 'h-5 w-5 cursor-pointer accent-brand-600 disabled:cursor-not-allowed disabled:opacity-40';
const dateOf = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Tipo só quando acrescenta algo ao número ("Mesa 05" já diz que é mesa). */
const typeOf = (s: FiscalSale) => (s.code.startsWith(s.type) ? null : s.type);

function NoteTag({ sale }: { sale: FiscalSale }) {
  if (sale.cancelled) return <StatusTag kind="reserved">Pedido cancelado</StatusTag>;
  return <StatusTag kind={sale.issues.length ? 'preparing' : 'occupied'}>{sale.issues.length ? 'Com pendência' : 'Não emitida'}</StatusTag>;
}

/** Vendas do período para nota fiscal, com seleção e conferência em lote. */
export function FiscalNotesView({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const [period, setPeriod] = useState<Period>(() => defaultPeriod('30d'));
  const [result, setResult] = useState<{ key: string; sales: FiscalSale[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<FiscalChannel>('DELIVERY');
  const [type, setType] = useState('');
  const [method, setMethod] = useState('');
  const [situation, setSituation] = useState<FiscalSituation>('ALL');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [viewing, setViewing] = useState<FiscalSale | null>(null);
  const [reviewing, setReviewing] = useState(false);

  const periodKey = `${period.from}|${period.to}`;
  const request = useRef(0);
  const reload = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const sales = await loadFiscalSales(period.from, period.to);
      if (id === request.current) setResult({ key: `${period.from}|${period.to}`, sales });
    } catch (failure: unknown) {
      if (id === request.current) setError(failure instanceof Error ? failure.message : 'Não foi possível carregar as vendas.');
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [period.from, period.to]);
  useEffect(() => { void reload(); return () => { request.current += 1; }; }, [reload]);

  // Trocou a lista: a seleção antiga não pode ir escondida no lote
  const resetList = () => { setSelected(new Set()); setLimit(PAGE); };

  // Vendas de outro período nunca aparecem como se fossem deste
  const sales = result?.key === periodKey ? result.sales : null;
  const ofChannel = useMemo(() => (sales ?? []).filter((s) => s.channel === channel), [sales, channel]);
  const shown = useMemo(() => filterFiscalSales(sales ?? [], { channel, type, method, situation, search }), [sales, channel, type, method, situation, search]);
  const totals = useMemo(() => fiscalTotals(ofChannel), [ofChannel]);
  const types = useMemo(() => [...new Set(ofChannel.map((s) => s.type))].sort(), [ofChannel]);
  const methods = useMemo(() => [...new Set(ofChannel.flatMap((s) => s.payments.map((p) => p.method)))].sort(), [ofChannel]);
  const selectable = shown.filter((s) => !s.cancelled);
  const chosen = selectable.filter((s) => selected.has(s.key));
  const allChosen = selectable.length > 0 && chosen.length === selectable.length;
  const visible = shown.slice(0, limit);

  const toggle = (key: string) => setSelected((cur) => { const next = new Set(cur); if (!next.delete(key)) next.add(key); return next; });
  const toggleAll = () => setSelected(allChosen ? new Set() : new Set(selectable.map((s) => s.key)));
  const exportCsv = (rows: FiscalSale[]) => downloadCsv(`vendas-nota-fiscal_${period.from}_${period.to}.csv`, FISCAL_CSV_HEADER, fiscalCsvRows(rows));

  const checkAll = (
    <input type="checkbox" className={CHECK} aria-label={`Marcar todas as ${selectable.length} vendas da lista`} checked={allChosen} disabled={!selectable.length}
      ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !allChosen; }} onChange={toggleAll} />
  );

  return (
    <div className="page-layout">
      <PageHeader icon={ReceiptText} title="Notas fiscais" description="Todas as vendas do período, prontas para conferir e selecionar em lote."
        actions={(
          <>
            <PeriodPicker value={period} onChange={(p) => { setPeriod(p); resetList(); }} presets={['today', '7d', '30d', 'month', 'last']} />
            <button type="button" className="btn-secondary min-h-[44px]" disabled={!shown.length} onClick={() => exportCsv(shown)}>
              <Download className="h-4 w-4" aria-hidden="true" />Exportar planilha
            </button>
          </>
        )} />

      <div className="notice flex-wrap border-amber-200 bg-amber-50 text-amber-900">
        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1">A emissão de notas ainda não está ligada à SEFAZ. Aqui você já confere as vendas e exporta para o contador. Notas emitidas em outro sistema não aparecem nesta lista.</p>
        {onOpenSettings && <button type="button" className="btn-secondary min-h-[44px]" onClick={onOpenSettings}><Settings className="h-4 w-4" aria-hidden="true" />Configurar nota fiscal</button>}
      </div>

      <SectionTabs label="Tipo de venda" value={channel} onChange={(id) => { setChannel(id); setType(''); setMethod(''); resetList(); }}
        items={[{ id: 'DELIVERY', label: 'Delivery e retirada' }, { id: 'SALAO', label: 'Mesas e comandas' }]} />

      {error && (
        <div role="alert" className="notice border-rose-200 bg-rose-50 text-rose-800">
          <p className="flex-1">Não foi possível carregar as vendas: {error}</p>
          <button type="button" className="btn-secondary min-h-[44px]" onClick={() => void reload()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Tentar de novo</button>
        </div>
      )}

      {!sales ? (loading && <div className="surface-card p-6"><BrandLoader size={76} label="Carregando vendas do período..." /></div>) : (
        <>
          <section aria-label="Resumo do período" className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Valor das vendas" value={formatBRL(totals.value)} icon={Wallet} tone="success" hint={`${totals.count} ${totals.count === 1 ? 'venda' : 'vendas'}, sem as canceladas`} />
            <KpiCard label="Sem nota e sem pendência" value={totals.ready} icon={FileClock} tone="brand" hint="Dados da venda completos" />
            <KpiCard label="Com pendência" value={totals.withIssues} icon={AlertTriangle} tone={totals.withIssues ? 'warning' : 'neutral'} hint="Falta alguma informação" />
            <KpiCard label="Pedidos cancelados" value={totals.cancelled} icon={CircleSlash} hint="Não geram nota" />
          </section>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <select aria-label="Tipo da venda" className={SELECT} value={type} onChange={(e) => { setType(e.target.value); resetList(); }}>
              <option value="">Todos os tipos</option>
              {types.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select aria-label="Forma de pagamento" className={SELECT} value={method} onChange={(e) => { setMethod(e.target.value); resetList(); }}>
              <option value="">Todos os pagamentos</option>
              {methods.map((m) => <option key={m} value={m}>{METHOD_LABELS[m] ?? m}</option>)}
            </select>
            <select aria-label="Situação para a nota" className={SELECT} value={situation} onChange={(e) => { setSituation(e.target.value as FiscalSituation); resetList(); }}>
              <option value="ALL">Todas as situações</option>
              <option value="READY">Sem pendência</option>
              <option value="ISSUES">Com pendência</option>
              <option value="CANCELLED">Pedidos cancelados</option>
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
              <input type="search" aria-label="Buscar venda" placeholder="Buscar número, cliente ou item" className={`${SELECT} !pl-9`} value={search} onChange={(e) => { setSearch(e.target.value); resetList(); }} />
            </div>
          </div>

          {shown.length === 0 ? (
            <EmptyState icon={ReceiptText} title="Nenhuma venda encontrada" description={ofChannel.length ? 'Mude os filtros ou a busca para ver outras vendas.' : 'Não há vendas deste tipo no período escolhido.'} />
          ) : (
            <section className="surface-card overflow-hidden" aria-label="Vendas">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <p className="text-sm text-ink-secondary">{shown.length} {shown.length === 1 ? 'venda' : 'vendas'}{loading && ' · atualizando...'}</p>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium xl:hidden">{checkAll}Marcar todas</label>
              </div>

              {/* Computador */}
              <div className="hidden overflow-x-auto xl:block">
                <table className="data-table !min-w-[860px]">
                  <thead><tr>
                    <th className="w-12 pl-4">{checkAll}</th><th>Venda</th><th>Data e hora</th><th>Itens</th><th>Pagamento</th><th className="text-right">Valor</th><th className="pl-6">Nota fiscal</th><th className="pr-4" aria-label="Ver venda" />
                  </tr></thead>
                  <tbody>
                    {visible.map((s) => (
                      <tr key={s.key} className={selected.has(s.key) ? 'bg-brand-50' : undefined}>
                        <td className="pl-4"><input type="checkbox" className={CHECK} aria-label={`Marcar ${s.code} de ${dateOf(s.at)} às ${timeOf(s.at)}`} checked={!s.cancelled && selected.has(s.key)} disabled={s.cancelled} onChange={() => toggle(s.key)} /></td>
                        <td className="max-w-[200px] pr-3"><p className="font-semibold text-ink">{s.code}</p><p className="truncate text-xs text-ink-muted">{[typeOf(s), s.customer].filter(Boolean).join(' · ')}</p></td>
                        <td className="whitespace-nowrap pr-3 tabular-nums">{dateOf(s.at)}<span className="block text-xs text-ink-muted">{timeOf(s.at)}</span></td>
                        <td className="max-w-[260px] pr-3"><p className="line-clamp-2 text-ink-secondary">{s.items.map((i) => `${i.quantity}x ${i.name}`).join(', ') || '—'}</p></td>
                        <td className="pr-3">{paymentText(s)}</td>
                        <td className="whitespace-nowrap text-right font-semibold tabular-nums">{formatBRL(s.total)}</td>
                        <td className="pl-6" title={s.issues.join('. ') || undefined}><NoteTag sale={s} /></td>
                        <td className="pr-4 text-right"><button type="button" className="icon-button h-11 w-11" aria-label={`Ver ${s.code}`} onClick={() => setViewing(s)}><Eye className="h-4 w-4" aria-hidden="true" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Celular */}
              <ul className="divide-y divide-line xl:hidden">
                {visible.map((s) => (
                  <li key={s.key} className={`flex items-start gap-3 px-4 py-3 ${selected.has(s.key) ? 'bg-brand-50' : ''}`}>
                    <label className="flex h-11 w-7 shrink-0 items-center"><input type="checkbox" className={CHECK} aria-label={`Marcar ${s.code} de ${dateOf(s.at)} às ${timeOf(s.at)}`} checked={!s.cancelled && selected.has(s.key)} disabled={s.cancelled} onChange={() => toggle(s.key)} /></label>
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setViewing(s)}>
                      <span className="flex items-baseline justify-between gap-2"><span className="truncate font-semibold text-ink">{s.code}</span><span className="shrink-0 font-semibold tabular-nums">{formatBRL(s.total)}</span></span>
                      <span className="mt-0.5 block truncate text-sm text-ink-secondary">{[typeOf(s), s.customer].filter(Boolean).join(' · ')}</span>
                      <span className="mt-0.5 block text-xs text-ink-muted">{dateOf(s.at)} às {timeOf(s.at)} · {paymentText(s)}</span>
                      <span className="mt-1.5 block"><NoteTag sale={s} /></span>
                    </button>
                  </li>
                ))}
              </ul>

              {shown.length > limit && <div className="p-3 text-center"><button type="button" className="btn-secondary min-h-[44px]" onClick={() => setLimit((n) => n + PAGE)}>Mostrar mais ({shown.length - limit})</button></div>}
            </section>
          )}

          {shown.length > 0 && (
            <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-md border border-line-strong bg-surface p-3 shadow-card" role="region" aria-label="Lote selecionado">
              <p className="text-sm text-ink-secondary" aria-live="polite">
                {chosen.length ? <><strong className="text-ink">{chosen.length} {chosen.length === 1 ? 'venda marcada' : 'vendas marcadas'}</strong> · <span className="tabular-nums">{formatBRL(fiscalTotals(chosen).value)}</span></> : 'Marque as vendas para montar o lote'}
              </p>
              <button type="button" className="btn-primary min-h-[44px] w-full sm:w-auto" disabled={!chosen.length} onClick={() => setReviewing(true)}>
                <ListChecks className="h-4 w-4" aria-hidden="true" />Conferir lote de notas
              </button>
            </div>
          )}
        </>
      )}

      {viewing && <SaleDialog sale={viewing} onClose={() => setViewing(null)} />}
      {reviewing && <BatchDialog sales={chosen} onClose={() => setReviewing(false)} onExport={() => exportCsv(chosen)} onOpenSettings={onOpenSettings} />}
    </div>
  );
}

function DialogTitle({ title, subtitle, onClose }: { title: string; subtitle: string; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><h2 className="text-lg font-semibold text-ink">{title}</h2><p className="mt-0.5 text-sm text-ink-muted">{subtitle}</p></div>
      <button type="button" className="icon-button h-11 w-11 shrink-0" onClick={onClose} aria-label="Fechar"><X className="h-5 w-5" aria-hidden="true" /></button>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? 'text-base font-semibold text-ink' : 'text-ink-secondary'}`}><dt className="min-w-0">{label}</dt><dd className="shrink-0 tabular-nums">{value}</dd></div>;
}

function SaleDialog({ sale, onClose }: { sale: FiscalSale; onClose: () => void }) {
  return (
    <Dialog label={`Venda ${sale.code}`} onClose={onClose}>
      <div className="dialog-panel w-full max-w-md space-y-4 p-5">
        <DialogTitle title={sale.code} subtitle={[typeOf(sale), sale.customer, `${dateOf(sale.at)} às ${timeOf(sale.at)}`, sale.status].filter(Boolean).join(' · ')} onClose={onClose} />
        {sale.issues.length > 0 && <ul className="space-y-1 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{sale.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
        <dl className="space-y-2 text-sm">
          {sale.items.map((i, idx) => <Line key={idx} label={`${i.quantity}x ${i.name}`} value={formatBRL(i.unitPrice * i.quantity)} />)}
        </dl>
        <dl className="space-y-2 border-t border-line pt-3 text-sm">
          {sale.serviceFee > 0 && <Line label="Taxa de serviço" value={formatBRL(sale.serviceFee)} />}
          {sale.deliveryFee > 0 && <Line label="Taxa de entrega" value={formatBRL(sale.deliveryFee)} />}
          {sale.discount > 0 && <Line label="Desconto" value={`- ${formatBRL(sale.discount)}`} />}
          <Line label="Total" value={formatBRL(sale.total)} strong />
        </dl>
        <dl className="space-y-2 border-t border-line pt-3 text-sm">
          {sale.payments.map((p) => <Line key={p.method} label={METHOD_LABELS[p.method] ?? p.method} value={formatBRL(p.amount)} />)}
        </dl>
      </div>
    </Dialog>
  );
}

function BatchDialog({ sales, onClose, onExport, onOpenSettings }: { sales: FiscalSale[]; onClose: () => void; onExport: () => void; onOpenSettings?: () => void }) {
  const settings = useSettingsStore((s) => s.settings);
  const review = useMemo(() => reviewBatch(sales, loadFiscalState(settings).productCategoryMap), [sales, settings]);
  const missing = review.productsWithoutCategory;
  return (
    <Dialog label="Conferir lote de notas" onClose={onClose}>
      <div className="dialog-panel w-full max-w-lg space-y-4 p-5">
        <DialogTitle title="Conferir lote de notas" subtitle={`${review.count} ${review.count === 1 ? 'venda, uma nota' : `vendas, ${review.count} notas`}`} onClose={onClose} />
        <dl className="space-y-2 text-sm">
          {review.byMethod.map((m) => <Line key={m.method} label={METHOD_LABELS[m.method] ?? m.method} value={formatBRL(m.amount)} />)}
          <div className="border-t border-line pt-2"><Line label="Total do lote" value={formatBRL(review.value)} strong /></div>
        </dl>

        {review.withIssuesList.length === 0 && missing.length === 0 ? (
          <p className="flex items-center gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800"><FileCheck2 className="h-5 w-5 shrink-0" aria-hidden="true" />Nenhuma pendência encontrada nas vendas e nos produtos.</p>
        ) : (
          <div className="space-y-2">
            {review.withIssuesList.length > 0 && (
              <details className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                <summary className="cursor-pointer font-semibold">{review.withIssuesList.length} {review.withIssuesList.length === 1 ? 'venda com pendência' : 'vendas com pendência'}</summary>
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">{review.withIssuesList.map((s) => <li key={s.key}><strong>{s.code}</strong> ({dateOf(s.at)} {timeOf(s.at)}): {s.issues.join(', ')}</li>)}</ul>
              </details>
            )}
            {missing.length > 0 && (
              <details className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                <summary className="cursor-pointer font-semibold">{missing.length} {missing.length === 1 ? 'produto sem categoria tributária' : 'produtos sem categoria tributária'}</summary>
                <p className="mt-2 max-h-40 overflow-y-auto">{missing.join(', ')}</p>
                {onOpenSettings && <button type="button" className="mt-2 min-h-[44px] font-semibold underline underline-offset-2" onClick={onOpenSettings}>Abrir configuração fiscal</button>}
              </details>
            )}
          </div>
        )}

        <p className="text-sm text-ink-secondary">A emissão será liberada quando o emissor fiscal estiver ligado à SEFAZ. Nenhuma nota é gerada agora.</p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary min-h-[44px]" disabled>Emitir notas em lote</button>
          <button type="button" className="btn-primary min-h-[44px]" onClick={onExport}><Download className="h-4 w-4" aria-hidden="true" />Exportar lote</button>
        </div>
      </div>
    </Dialog>
  );
}
