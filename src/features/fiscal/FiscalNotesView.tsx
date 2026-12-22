import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Eye, FileCheck2, FileClock, ListChecks, Printer, ReceiptText, RefreshCw, Search, Settings, Wallet, X } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { KpiCard } from '../../components/ui/KpiCard';
import { PageHeader } from '../../components/ui/PageHeader';
import { PeriodPicker, SectionTabs, defaultPeriod, type Period } from '../../components/ui/PeriodPicker';
import { StatusTag } from '../../components/ui/StatusTag';
import { METHOD_LABELS, downloadCsv } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import { useAuthStore } from '../../stores/useAuthStore';
import { cancelNote, currentNotes, hasRealNote, isPending, issueBatch, issueNote, loadFiscalConfig, loadFiscalNotes, noteFile, noteLabel, refreshNote, type BatchResult, type FiscalConfig, type FiscalNote } from './fiscalNotes';
import { FISCAL_CSV_HEADER, filterFiscalSales, fiscalCsvRows, fiscalTotals, isIssuable, loadFiscalSales, paymentText, reviewBatch, type FiscalChannel, type FiscalSale, type FiscalSituation } from './fiscalSales';

const PAGE = 50;
const SELECT = 'h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base sm:text-sm text-ink';
const CHECK = 'h-5 w-5 cursor-pointer accent-brand-600 disabled:cursor-not-allowed disabled:opacity-40';
const dateOf = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Tipo só quando acrescenta algo ao número ("Mesa 05" já diz que é mesa). */
const typeOf = (s: FiscalSale) => (s.code.startsWith(s.type) ? null : s.type);

function NoteTag({ sale }: { sale: FiscalSale }) {
  const { note } = sale;
  // Pedido cancelado com nota valendo precisa de atenção: a nota continua na SEFAZ
  if (sale.cancelled) return hasRealNote(note) ? <StatusTag kind="alert">{noteLabel(note)}: pedido cancelado</StatusTag> : <StatusTag kind="reserved">Pedido cancelado</StatusTag>;
  if (note) return <StatusTag kind={isPending(note) ? 'preparing' : note.status === 'issued' ? 'ready' : note.status === 'error' ? 'alert' : 'reserved'}>{noteLabel(note)}</StatusTag>;
  return <StatusTag kind={sale.issues.length ? 'preparing' : 'occupied'}>{sale.issues.length ? 'Com pendência' : 'Não emitida'}</StatusTag>;
}

/** Vendas do período para nota fiscal, com seleção e conferência em lote. */
export function FiscalNotesView({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const [period, setPeriod] = useState<Period>(() => defaultPeriod('30d'));
  const [result, setResult] = useState<{ key: string; sales: FiscalSale[]; notes: FiscalNote[] } | null>(null);
  const [config, setConfig] = useState<Partial<FiscalConfig> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<FiscalChannel>('DELIVERY');
  const [type, setType] = useState('');
  const [method, setMethod] = useState('');
  const [situation, setSituation] = useState<FiscalSituation>('ALL');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [viewingKey, setViewingKey] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);

  const periodKey = `${period.from}|${period.to}`;
  const request = useRef(0);
  const reload = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const [sales, notes, saved] = await Promise.all([loadFiscalSales(period.from, period.to), loadFiscalNotes(period.from, period.to), loadFiscalConfig()]);
      if (id === request.current) { setResult({ key: `${period.from}|${period.to}`, sales, notes }); setConfig(saved); }
    } catch (failure: unknown) {
      if (id === request.current) setError(failure instanceof Error ? failure.message : 'Não foi possível carregar as vendas.');
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [period.from, period.to]);
  useEffect(() => { void reload(); return () => { request.current += 1; }; }, [reload]);

  const saveNote = useCallback((note: FiscalNote) => setResult((cur) => (cur ? { ...cur, notes: [...cur.notes.filter((n) => n.id !== note.id), note] } : cur)), []);

  // Nota a caminho da SEFAZ: confere sozinha, uma por vez, até ter resposta
  const waiting = result?.notes.find((n) => isPending(n) && n.status !== 'sending');
  useEffect(() => {
    if (!waiting || reviewing) return;
    const timer = setTimeout(() => {
      refreshNote(waiting.id).then(saveNote).catch(() => setResult((cur) => (cur ? { ...cur } : cur)));
    }, 5000);
    return () => clearTimeout(timer);
  }, [waiting, reviewing, result, saveNote]);

  // Trocou a lista: a seleção antiga não pode ir escondida no lote
  const resetList = () => { setSelected(new Set()); setLimit(PAGE); };

  // Vendas de outro período nunca aparecem como se fossem deste
  const sales = useMemo(() => {
    if (result?.key !== periodKey) return null;
    const notes = currentNotes(result.notes);
    return result.sales.map((s) => ({ ...s, note: notes.get(s.key) }));
  }, [result, periodKey]);
  const viewing = sales?.find((s) => s.key === viewingKey) ?? null;
  const production = config?.mode === 'PRODUCTION';
  const ofChannel = useMemo(() => (sales ?? []).filter((s) => s.channel === channel), [sales, channel]);
  const shown = useMemo(() => filterFiscalSales(sales ?? [], { channel, type, method, situation, search }), [sales, channel, type, method, situation, search]);
  const totals = useMemo(() => fiscalTotals(ofChannel), [ofChannel]);
  const types = useMemo(() => [...new Set(ofChannel.map((s) => s.type))].sort(), [ofChannel]);
  const methods = useMemo(() => [...new Set(ofChannel.flatMap((s) => s.payments.map((p) => p.method)))].sort(), [ofChannel]);
  const selectable = shown.filter(isIssuable);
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
      <PageHeader icon={ReceiptText} title="Notas fiscais" description="Todas as vendas do período, para emitir uma nota ou várias em lote."
        actions={(
          <>
            <PeriodPicker value={period} onChange={(p) => { setPeriod(p); resetList(); }} presets={['today', '7d', '30d', 'month', 'last']} />
            <button type="button" className="btn-secondary min-h-[44px]" disabled={!shown.length} onClick={() => exportCsv(shown)}>
              <Download className="h-4 w-4" aria-hidden="true" />Exportar planilha
            </button>
          </>
        )} />

      <div className={`notice flex-wrap ${production ? 'border-line bg-surface text-ink-secondary' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1">{!production && <strong>Modo de teste: as notas não têm valor fiscal. </strong>}Notas emitidas em outro sistema não aparecem aqui. Não emita de novo uma venda que já tem nota lá.</p>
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
            <KpiCard label="Notas emitidas" value={totals.issued} icon={FileCheck2} hint="Valendo, sem contar as de teste" />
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
              <option value="ISSUED">Com nota emitida</option>
              <option value="REJECTED">Nota recusada</option>
              <option value="CANCELLED">Pedidos cancelados</option>
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
              <input type="search" aria-label="Buscar venda" placeholder="Buscar nº, cliente ou item" className={`${SELECT} !pl-9`} value={search} onChange={(e) => { setSearch(e.target.value); resetList(); }} />
            </div>
          </div>

          {shown.length === 0 ? (
            <EmptyState icon={ReceiptText} title="Nenhuma venda encontrada" description={totals.count === 0 && totals.cancelled > 0 && situation === 'ALL' ? 'Só há pedidos cancelados no período. Para ver, escolha "Pedidos cancelados" em situação.' : ofChannel.length ? 'Mude os filtros ou a busca para ver outras vendas.' : 'Não há vendas deste tipo no período escolhido.'} />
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
                        <td className="pl-4"><input type="checkbox" className={CHECK} aria-label={`Marcar ${s.code} de ${dateOf(s.at)} às ${timeOf(s.at)}`} checked={isIssuable(s) && selected.has(s.key)} disabled={!isIssuable(s)} onChange={() => toggle(s.key)} /></td>
                        <td className="max-w-[200px] pr-3"><p className="font-semibold text-ink">{s.code}</p><p className="truncate text-xs text-ink-muted">{[typeOf(s), s.customer].filter(Boolean).join(' · ')}</p></td>
                        <td className="whitespace-nowrap pr-3 tabular-nums">{dateOf(s.at)}<span className="block text-xs text-ink-muted">{timeOf(s.at)}</span></td>
                        <td className="max-w-[260px] pr-3"><p className="line-clamp-2 text-ink-secondary">{s.items.map((i) => `${i.quantity}x ${i.name}`).join(', ') || '—'}</p></td>
                        <td className="pr-3">{paymentText(s)}</td>
                        <td className="whitespace-nowrap text-right font-semibold tabular-nums">{formatBRL(s.total)}</td>
                        <td className="pl-6" title={s.note?.error || s.issues.join('. ') || undefined}><NoteTag sale={s} /></td>
                        <td className="pr-4 text-right"><button type="button" className="icon-button h-11 w-11" aria-label={`Ver ${s.code}`} onClick={() => setViewingKey(s.key)}><Eye className="h-4 w-4" aria-hidden="true" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Celular */}
              <ul className="divide-y divide-line xl:hidden">
                {visible.map((s) => (
                  <li key={s.key} className={`flex items-start gap-3 px-4 py-3 ${selected.has(s.key) ? 'bg-brand-50' : ''}`}>
                    <label className="flex h-11 w-7 shrink-0 items-center"><input type="checkbox" className={CHECK} aria-label={`Marcar ${s.code} de ${dateOf(s.at)} às ${timeOf(s.at)}`} checked={isIssuable(s) && selected.has(s.key)} disabled={!isIssuable(s)} onChange={() => toggle(s.key)} /></label>
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setViewingKey(s.key)}>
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

      {viewing && <SaleDialog key={viewing.key} sale={viewing} production={production} onNote={saveNote} onClose={() => setViewingKey(null)} />}
      {reviewing && <BatchDialog sales={chosen} config={config} production={production} onNote={saveNote} onClose={() => { setReviewing(false); setSelected(new Set()); }} onExport={() => exportCsv(chosen)} onOpenSettings={onOpenSettings} />}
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

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Não foi possível concluir. Tente de novo.');

function SaleDialog({ sale, production, onNote, onClose }: { sale: FiscalSale; production: boolean; onNote: (n: FiscalNote) => void; onClose: () => void }) {
  const role = useAuthStore((s) => s.currentProfile?.role);
  const { note } = sale;
  const [cpf, setCpf] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await action(); } catch (err) { setError(messageOf(err)); } finally { setBusy(false); }
  };
  const openFile = (kind: 'pdf' | 'xml') => {
    // A aba abre já no clique: depois da espera o navegador bloquearia
    const tab = kind === 'pdf' ? window.open('', '_blank') : null;
    void run(async () => {
      try {
        const url = URL.createObjectURL(await noteFile(note!.id, kind));
        if (tab) tab.location.href = url;
        else { const a = document.createElement('a'); a.href = url; a.download = `nota-${note!.number ?? note!.id}.${kind}`; a.click(); }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (err) { tab?.close(); throw err; }
    });
  };
  const issued = note?.status === 'issued' && !note.cancel_requested_at;

  return (
    <Dialog label={`Venda ${sale.code}`} onClose={onClose}>
      <div className="dialog-panel max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto p-5">
        <DialogTitle title={sale.code} subtitle={[typeOf(sale), sale.customer, `${dateOf(sale.at)} às ${timeOf(sale.at)}`, sale.status].filter(Boolean).join(' · ')} onClose={onClose} />
        {!hasRealNote(note) && sale.issues.length > 0 && <ul className="space-y-1 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{sale.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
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

        <div className="space-y-3 border-t border-line pt-3">
          <div className="flex items-center justify-between gap-3"><h3 className="font-semibold text-ink">Nota fiscal</h3><NoteTag sale={sale} /></div>
          {note?.error && <p className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{note.error}</p>}
          {note?.access_key && <p className="break-all text-xs text-ink-muted">Chave: {note.access_key}</p>}
          {error && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

          {isIssuable(sale) && (
            <>
              <label className="block text-sm font-medium text-ink-secondary">CPF do cliente {sale.type === 'Entrega' ? '(necessário para entrega)' : '(opcional)'}
                <input className={`${SELECT} mt-1`} inputMode="numeric" maxLength={14} placeholder="000.000.000-00" value={cpf} onChange={(e) => setCpf(e.target.value.replace(/[^\d.-]/g, ''))} />
              </label>
              <button type="button" className="btn-primary min-h-[44px] w-full" disabled={busy || sale.issues.length > 0} onClick={() => void run(async () => onNote(await issueNote(sale, cpf)))}>
                <ReceiptText className="h-4 w-4" aria-hidden="true" />{busy ? 'Emitindo...' : production ? 'Emitir nota' : 'Emitir nota de teste'}
              </button>
              <p className="text-xs text-ink-muted">A nota sai com a data e a hora de agora, não com as da venda.</p>
            </>
          )}
          {issued && !cancelling && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-secondary min-h-[44px]" disabled={busy} onClick={() => openFile('pdf')}><Printer className="h-4 w-4" aria-hidden="true" />Imprimir</button>
              <button type="button" className="btn-secondary min-h-[44px]" disabled={busy} onClick={() => openFile('xml')}><Download className="h-4 w-4" aria-hidden="true" />Baixar XML</button>
              {(role === 'MASTER' || role === 'GERENTE') && <button type="button" className="btn-secondary col-span-2 min-h-[44px] !text-rose-700" disabled={busy} onClick={() => setCancelling(true)}>Cancelar nota</button>}
            </div>
          )}
          {issued && cancelling && (
            <div className="space-y-2">
              <label className="block text-sm font-medium text-ink-secondary">Motivo do cancelamento (mínimo de 15 letras)
                <textarea className={`${SELECT} mt-1 !h-20 py-2`} maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <p className="text-xs text-ink-muted">Só é aceito até 24 horas depois da emissão e não pode ser desfeito.</p>
              <div className="flex gap-2">
                <button type="button" className="btn-secondary min-h-[44px] flex-1" disabled={busy} onClick={() => setCancelling(false)}>Voltar</button>
                <button type="button" className="btn-danger min-h-[44px] flex-1" disabled={busy || reason.trim().length < 15} onClick={() => void run(async () => { onNote(await cancelNote(note!, reason)); setCancelling(false); })}>{busy ? 'Cancelando...' : 'Cancelar nota'}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function BatchDialog({ sales, config, production, onNote, onClose, onExport, onOpenSettings }: { sales: FiscalSale[]; config: Partial<FiscalConfig> | null; production: boolean; onNote: (n: FiscalNote) => void; onClose: () => void; onExport: () => void; onOpenSettings?: () => void }) {
  // O lote é o que foi conferido ao abrir: a lista de fora muda enquanto as notas saem
  const [batch] = useState(sales);
  const review = useMemo(() => reviewBatch(batch, config?.productCategoryMap ?? {}), [batch, config]);
  const missing = review.productsWithoutCategory;
  const ready = batch.filter((s) => !s.issues.length);
  const [done, setDone] = useState<number | null>(null);
  const [result, setResult] = useState<BatchResult | null>(null);
  const stop = useRef(false);
  useEffect(() => { stop.current = false; return () => { stop.current = true; }; }, []);
  const running = done !== null && !result;
  const start = async () => {
    setDone(0);
    setResult(await issueBatch(ready, { onNote, onProgress: setDone, shouldStop: () => stop.current }));
  };
  const close = () => { if (!running) onClose(); };

  return (
    <Dialog label="Emitir notas em lote" onClose={close}>
      <div className="dialog-panel max-h-[92dvh] w-full max-w-lg space-y-4 overflow-y-auto p-5">
        <DialogTitle title="Emitir notas em lote" subtitle={`${review.count} ${review.count === 1 ? 'venda marcada' : 'vendas marcadas'}, uma nota para cada venda`} onClose={close} />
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
                <summary className="cursor-pointer font-semibold">{review.withIssuesList.length} {review.withIssuesList.length === 1 ? 'venda com pendência fica' : 'vendas com pendência ficam'} de fora</summary>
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

        {done === null && <p className="text-sm text-ink-secondary">{production ? 'As notas valem de verdade e saem' : 'Modo de teste: sem valor fiscal. As notas saem'} com a data e a hora de agora. Entrega sem CPF depende da sua configuração fiscal.</p>}
        {done !== null && (
          <div className="space-y-2" aria-live="polite">
            <p className="text-sm font-semibold text-ink">{running ? `Emitindo ${Math.min(done + 1, ready.length)} de ${ready.length}. Não feche esta tela.` : result?.stopped ? `Parado em ${done} de ${ready.length}.` : 'Lote concluído.'}</p>
            <div className="h-2 overflow-hidden rounded-full bg-surface-muted"><div className="h-full bg-brand-500 transition-all" style={{ width: `${ready.length ? (done / ready.length) * 100 : 0}%` }} /></div>
          </div>
        )}
        {result && (
          <div className="space-y-2 text-sm">
            <p className="text-ink-secondary">{result.issued} {result.issued === 1 ? 'emitida' : 'emitidas'}{result.pending > 0 && ` · ${result.pending} aguardando a SEFAZ (a lista atualiza sozinha)`}{result.failed.length > 0 && ` · ${result.failed.length} não ${result.failed.length === 1 ? 'emitida' : 'emitidas'}`}</p>
            {result.failed.length > 0 && <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md bg-rose-50 p-3 text-rose-800">{result.failed.map((f, i) => <li key={i}><strong>{f.code}</strong>: {f.error}</li>)}</ul>}
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {!result && <button type="button" className="btn-secondary min-h-[44px]" disabled={running} onClick={onExport}><Download className="h-4 w-4" aria-hidden="true" />Exportar lote</button>}
          {result ? <button type="button" className="btn-primary min-h-[44px]" onClick={onClose}>Fechar</button>
            : running ? <button type="button" className="btn-secondary min-h-[44px]" onClick={() => { stop.current = true; }}>Parar</button>
              : <button type="button" className="btn-primary min-h-[44px]" disabled={!ready.length || missing.length > 0} onClick={() => void start()}><ReceiptText className="h-4 w-4" aria-hidden="true" />Emitir {ready.length} {ready.length === 1 ? 'nota' : 'notas'}{production ? '' : ' de teste'}</button>}
        </div>
      </div>
    </Dialog>
  );
}
