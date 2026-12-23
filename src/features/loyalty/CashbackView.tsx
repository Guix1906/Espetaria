import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleDollarSign, Download, RefreshCw, Search, Undo2, Users, Wallet } from 'lucide-react';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FilterChip } from '../../components/ui/FilterChip';
import { KpiCard } from '../../components/ui/KpiCard';
import { downloadCsv } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import { isSupabaseConfigured } from '../../lib/supabase';
import { useAuthStore } from '../../stores/useAuthStore';
import { safeCell } from '../customers/customers';
import { buildCashback, filterCashback, type CashbackFilter, type CashbackRow, type CashbackSort } from './cashback';
import { INPUT, dateOf, loadLoyalty, maskPhone } from './LoyaltyView';

const PAGE = 50;
const HEADERS = ['Cliente', 'Créditos acumulados', 'Créditos resgatados', 'Saldo disponível', 'Total de pedidos', 'Pedidos com resgate'];
type Data = Pick<Awaited<ReturnType<typeof loadLoyalty>>, 'config' | 'orders' | 'uses' | 'cash'>;

/** Aba Cashback da tela Clientes (Sanduba do Del): crédito, resgate e saldo de cada pessoa. */
export function CashbackView() {
  const role = useAuthStore((s) => s.currentProfile.role);
  const canExport = role === 'MASTER' || role === 'GERENTE';
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CashbackFilter>('ALL');
  const [sort, setSort] = useState<CashbackSort>('balance');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const reload = useCallback(async () => {
    setError(null);
    if (!isSupabaseConfigured) { setData((await import('../customers/demoCustomers')).demoCustomers()); return; }
    try { setData(await loadLoyalty()); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível carregar o cashback.'); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const rows = useMemo(() => (data ? buildCashback(data.cash, data.orders, data.uses, data.config.cashback_days) : []), [data]);
  const shown = useMemo(() => filterCashback(rows, filter, search, sort), [rows, filter, search, sort]);

  if (!data) {
    return error
      ? <EmptyState icon={Wallet} title="Não foi possível carregar o cashback" description={error} action={<Button onClick={() => void reload()}>Tentar de novo</Button>} />
      : <BrandLoader label="Carregando o cashback..." />;
  }
  const total = (key: 'earned' | 'redeemed' | 'balance') => formatBRL(rows.reduce((s, r) => s + r[key], 0));
  const pick = (f: CashbackFilter) => { setFilter(f); setLimit(PAGE); };
  const exportCsv = () => downloadCsv(`cashback_${new Date().toLocaleDateString('sv-SE')}.csv`, [HEADERS[0]!, 'Telefone', ...HEADERS.slice(1), 'Saldo vence em'],
    shown.map((r) => [safeCell(r.name), r.phone, r.earned, r.redeemed, r.balance, r.orders, r.redeemedOrders, r.expiresAt ? dateOf(r.expiresAt) : '']));

  return (
    <div className="space-y-5">
      {error && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Clientes com cashback" value={rows.length.toLocaleString('pt-BR')} icon={Users} />
        <KpiCard label="Créditos acumulados" value={total('earned')} icon={CircleDollarSign} />
        <KpiCard label="Créditos resgatados" value={total('redeemed')} icon={Undo2} />
        <KpiCard label="Saldo disponível" value={total('balance')} hint={`${rows.filter((r) => r.balance > 0).length} clientes podem usar`} icon={Wallet} />
      </div>
      {data.cash.length > 0 && <p className="text-sm text-ink-muted">Inclui o histórico do Anota AI de 24/09 a 23/12/2026. O que não foi usado a tempo venceu, por isso o saldo é menor que a diferença.</p>}

      <div className="flex flex-wrap items-center gap-2">
        <FilterChip active={filter === 'ALL'} onClick={() => pick('ALL')}>Todos</FilterChip>
        <FilterChip active={filter === 'BALANCE'} onClick={() => pick('BALANCE')}>Com saldo</FilterChip>
        <FilterChip active={filter === 'REDEEMED'} onClick={() => pick('REDEEMED')}>Já resgataram</FilterChip>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-64">
          <span className="sr-only">Buscar cliente</span>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input className={`${INPUT} pl-9`} placeholder="Nome ou telefone" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
        </label>
        <select aria-label="Ordenar por" className={INPUT.replace('w-full', 'min-w-0 flex-1 sm:flex-none')} value={sort} onChange={(e) => setSort(e.target.value as CashbackSort)}>
          <option value="balance">Maior saldo</option>
          <option value="earned">Mais acumularam</option>
          <option value="redeemed">Mais resgataram</option>
          <option value="orders">Mais pedidos</option>
          <option value="name">Nome</option>
        </select>
        <Button variant="ghost" onClick={() => void reload()} aria-label="Atualizar" title="Atualizar"><RefreshCw className="h-4 w-4" /></Button>
        {canExport && <Button variant="secondary" disabled={!shown.length} onClick={exportCsv}><Download className="mr-1 inline h-4 w-4" />Exportar</Button>}
      </div>

      {shown.length === 0 ? <EmptyState icon={Wallet} title="Nenhum cliente nesta lista" description="Troque o filtro ou a busca." /> : (
        <>
          <p className="text-sm text-ink-muted" role="status">{shown.length.toLocaleString('pt-BR')} {shown.length === 1 ? 'cliente' : 'clientes'}</p>
          <div className="hidden overflow-x-auto rounded-lg border border-line bg-surface lg:block">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-line text-ink-muted">{HEADERS.map((h, i) => <th key={h} className={`p-3 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
              <tbody>
                {shown.slice(0, limit).map((r) => (
                  <tr key={r.phone} className="border-b border-line last:border-0">
                    <td className="p-3"><Who row={r} /></td>
                    <td className="p-3 text-right font-mono">{formatBRL(r.earned)}</td>
                    <td className="p-3 text-right font-mono">{formatBRL(r.redeemed)}</td>
                    <td className="p-3 text-right"><Balance row={r} /></td>
                    <td className="p-3 text-right font-mono">{r.orders}</td>
                    <td className="p-3 text-right font-mono">{r.redeemedOrders}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface lg:hidden">
            {shown.slice(0, limit).map((r) => (
              <li key={r.phone} className="space-y-2 p-3 text-sm">
                <div className="flex items-start justify-between gap-3"><Who row={r} /><span className="shrink-0 text-right"><span className="block text-xs text-ink-muted">Saldo disponível</span><Balance row={r} /></span></div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                  <Item label="Acumulados" value={formatBRL(r.earned)} />
                  <Item label="Resgatados" value={formatBRL(r.redeemed)} />
                  <Item label="Pedidos" value={String(r.orders)} />
                  <Item label="Com resgate" value={String(r.redeemedOrders)} />
                </dl>
              </li>
            ))}
          </ul>
          {shown.length > limit && <div className="flex justify-center"><Button variant="secondary" onClick={() => setLimit((v) => v + PAGE)}>Mostrar mais {Math.min(PAGE, shown.length - limit)}</Button></div>}
        </>
      )}
    </div>
  );
}

function Who({ row }: { row: CashbackRow }) {
  return <span className="block min-w-0"><span className="block truncate font-semibold text-ink">{row.name || 'Sem nome'}</span><span className="block whitespace-nowrap text-ink-muted">{maskPhone(row.phone)}</span></span>;
}

function Balance({ row }: { row: CashbackRow }) {
  return <><span className={`block font-mono ${row.balance > 0 ? 'font-bold text-emerald-700' : 'text-ink-muted'}`}>{formatBRL(row.balance)}</span>{row.expiresAt && <span className="block whitespace-nowrap text-xs text-ink-muted">vence {dateOf(row.expiresAt)}</span>}</>;
}

function Item({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-2"><dt className="text-ink-muted">{label}</dt><dd className="font-mono text-ink">{value}</dd></div>;
}
