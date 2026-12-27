import { useCallback, useEffect, useMemo, useState } from 'react';
import { Contact, Download, Gift, MessageCircle, RefreshCw, Search, Trophy, UserCheck, UserPlus, Users, UserX, Wallet } from 'lucide-react';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { FilterChip } from '../../components/ui/FilterChip';
import { KpiCard } from '../../components/ui/KpiCard';
import { PageHeader } from '../../components/ui/PageHeader';
import { SectionTabs } from '../../components/ui/SectionTabs';
import { StatusTag } from '../../components/ui/StatusTag';
import { downloadCsv, fetchAll } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useAuthStore } from '../../stores/useAuthStore';
import { CustomerDialog, INPUT, LoyaltyView, Panel, dateOf, loadLoyalty, maskPhone, type Start, type Use } from '../loyalty/LoyaltyView';
import { CashbackView } from '../loyalty/CashbackView';
import { buildCards, normalizePhone, type LoyaltyConfig, type LoyaltyOrder } from '../loyalty/loyalty';
import { buildCustomers, filterCustomers, safeCell, topActive, type CustomerFilter, type CustomerGroup, type CustomerRecord, type CustomerRow, type CustomerSort } from './customers';

const PAGE = 50;
const CARD_DAYS = 400; // mesma janela do cartão no cardápio
const GROUPS: Record<CustomerGroup, { label: string; kind: 'ready' | 'preparing' | 'reserved' }> = {
  ACTIVE: { label: 'Ativo', kind: 'ready' },
  INACTIVE: { label: 'Inativo', kind: 'preparing' },
  POTENTIAL: { label: 'Em potencial', kind: 'reserved' },
};
const FILTERS: [CustomerFilter, string][] = [
  ['ALL', 'Todos'], ['ACTIVE', 'Ativos'], ['INACTIVE', 'Inativos'], ['POTENTIAL', 'Em potencial'],
  ['AWAY60', 'Sumidos 60 dias'], ['AWAY90', '90 dias'], ['AWAY180', '180 dias'],
];

interface Data { records: CustomerRecord[]; orders: LoyaltyOrder[]; uses: Use[]; config: LoyaltyConfig; starts?: Start[] }

async function loadCustomers(): Promise<Data> {
  const [records, loyalty] = await Promise.all([
    fetchAll<CustomerRecord>((a, b) => supabase.from('customers').select('id, phone, name, whatsapp, legacy_orders, legacy_last_order_on').order('id').range(a, b) as never),
    loadLoyalty(3650),
  ]);
  return { records, ...loyalty };
}

const pointsText = (r: CustomerRow, cfg: LoyaltyConfig) => (r.card ? `${r.card.inCycle}/${cfg.cycle}` : r.pointsPending ? 'A importar' : `0/${cfg.cycle}`);
const cashbackText = (r: CustomerRow) => (r.card ? formatBRL(r.card.cashbackBalance) : r.pointsPending ? 'A importar' : formatBRL(0));

/** Clientes do Sanduba do Del: base, ficha e, na segunda aba, a Fidelidade. */
export function CustomersView() {
  const [tab, setTab] = useState<'list' | 'loyalty' | 'cashback'>('list');
  return (
    <div className="page-layout">
      <PageHeader icon={Contact} title="Clientes" description="Quem compra, quem sumiu e os pontos de cada um." />
      <SectionTabs label="Seções de clientes" value={tab} onChange={setTab}
        items={[{ id: 'list', label: 'Clientes', icon: Users }, { id: 'loyalty', label: 'Fidelidade', icon: Gift }, { id: 'cashback', label: 'Cashback', icon: Wallet }]} />
      {tab === 'list' ? <CustomerList /> : tab === 'loyalty' ? <LoyaltyView /> : <CashbackView />}
    </div>
  );
}

function CustomerList() {
  const role = useAuthStore((s) => s.currentProfile.role);
  const canExport = role === 'MASTER' || role === 'GERENTE';
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CustomerFilter>('ALL');
  const [sort, setSort] = useState<CustomerSort>('RECENT');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [cardOpen, setCardOpen] = useState(false);

  const reload = useCallback(async () => {
    setError(null);
    if (!isSupabaseConfigured) { setData((await import('./demoCustomers')).demoCustomers()); return; }
    try { setData(await loadCustomers()); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível carregar os clientes.'); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const rows = useMemo(() => {
    if (!data) return [];
    const since = new Date(Date.now() - CARD_DAYS * 86_400_000).toISOString();
    return buildCustomers(data.records, data.orders, buildCards(data.orders.filter((o) => o.at >= since), data.uses, data.config, new Date(), data.starts), new Date(), !!data.starts?.length);
  }, [data]);
  const shown = useMemo(() => filterCustomers(rows, filter, search, sort), [rows, filter, search, sort]);
  const top = useMemo(() => topActive(rows), [rows]);
  const count = (g: CustomerGroup) => rows.filter((r) => r.group === g).length;

  if (!data) {
    return error
      ? <EmptyState icon={Contact} title="Não foi possível carregar os clientes" description={error} action={<Button onClick={() => void reload()}>Tentar de novo</Button>} />
      : <BrandLoader label="Carregando os clientes..." />;
  }
  const cfg = data.config;
  const open = rows.find((r) => r.key === openKey) ?? null;
  const pick = (f: CustomerFilter) => { setFilter(f); setLimit(PAGE); };
  const exportCsv = () => downloadCsv(`clientes_${new Date().toLocaleDateString('sv-SE')}.csv`,
    ['Nome', 'Telefone', 'WhatsApp', 'Situação', 'Pedidos', 'Pedidos no sistema antigo', 'Pedidos no sistema novo', 'Última compra', 'Dias sem comprar', 'Pontos', 'Faltam para o próximo prêmio', 'Cashback'],
    shown.map((r) => [safeCell(r.name), r.phone, r.whatsapp, GROUPS[r.group].label, r.orders, r.legacyOrders, r.newOrders, r.lastAt ? dateOf(r.lastAt) : '', r.days ?? '',
      r.card ? r.card.inCycle : pointsText(r, cfg), r.card?.next?.missing ?? '', cashbackText(r)]));

  return (
    <div className="space-y-5">
      {error && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Total de clientes" value={rows.length.toLocaleString('pt-BR')} icon={Users} />
        <KpiCard label="Ativos" value={count('ACTIVE').toLocaleString('pt-BR')} hint="Compraram nos últimos 30 dias" icon={UserCheck} />
        <KpiCard label="Inativos" value={count('INACTIVE').toLocaleString('pt-BR')} hint="Mais de 30 dias sem comprar" icon={UserX} />
        <KpiCard label="Em potencial" value={count('POTENTIAL').toLocaleString('pt-BR')} hint="Cadastrados, sem compra" icon={UserPlus} />
      </div>

      {top.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-line bg-surface" aria-labelledby="top-customers-title">
          <div className="border-b border-line px-4 py-3">
            <h2 id="top-customers-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink"><Trophy className="h-4 w-4 text-brand-700" aria-hidden="true" />{top.length === 1 ? 'Quem mais compra' : `Os ${top.length} que mais compram`}</h2>
            <p className="mt-0.5 text-sm text-ink-muted">Clientes ativos, pelo total de pedidos. Toque para abrir a ficha.</p>
          </div>
          <ol className="gap-x-6 px-1 py-1 lg:grid lg:grid-flow-col lg:grid-cols-2 lg:grid-rows-5">
            {top.map((r, i) => (
              <li key={r.key} className="min-w-0">
                <button type="button" onClick={() => setOpenKey(r.key)} className="flex min-h-[52px] w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm hover:bg-surface-muted">
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-sm font-semibold ${i < 3 ? 'bg-brand-700 text-white' : 'bg-surface-muted text-ink-secondary'}`}>{i + 1}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{r.name || 'Sem nome'}</span><span className="block text-[13px] text-ink-muted">Última compra em {dateOf(r.lastAt!)}</span></span>
                  <span className="shrink-0 text-right"><span className="font-mono text-base font-semibold text-ink">{r.orders.toLocaleString('pt-BR')}</span><span className="ml-1 text-[13px] text-ink-muted">{r.orders === 1 ? 'pedido' : 'pedidos'}</span></span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(([id, label]) => <FilterChip key={id} active={filter === id} onClick={() => pick(id)}>{label}</FilterChip>)}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-64">
          <span className="sr-only">Buscar cliente</span>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input className={`${INPUT} pl-9`} placeholder="Nome ou telefone" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
        </label>
        <select aria-label="Ordenar por" className={INPUT.replace('w-full', 'min-w-0 flex-1 sm:flex-none')} value={sort} onChange={(e) => setSort(e.target.value as CustomerSort)}>
          <option value="RECENT">Compra mais recente</option>
          <option value="ORDERS">Mais compram</option>
          <option value="NAME">Nome</option>
        </select>
        <Button variant="ghost" onClick={() => void reload()} aria-label="Atualizar" title="Atualizar"><RefreshCw className="h-4 w-4" /></Button>
        {canExport && <Button variant="secondary" disabled={!shown.length} onClick={exportCsv}><Download className="mr-1 inline h-4 w-4" />Exportar</Button>}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={Contact} title={rows.length ? 'Nenhum cliente neste filtro' : 'Nenhum cliente ainda'}
          description={rows.length ? 'Troque o filtro ou a busca.' : 'Os clientes aparecem aqui quando a base for importada ou quando chegar um pedido do delivery.'} />
      ) : (
        <>
          <p className="text-sm text-ink-muted" role="status">{shown.length.toLocaleString('pt-BR')} {shown.length === 1 ? 'cliente' : 'clientes'}</p>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {shown.slice(0, limit).map((r) => (
              <li key={r.key}>
                <button type="button" onClick={() => setOpenKey(r.key)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 p-3 text-left text-sm hover:bg-surface-muted lg:grid-cols-[minmax(0,1fr)_104px_56px_92px_80px_80px] xl:grid-cols-[minmax(0,1fr)_130px_90px_120px_110px_110px]">
                  <span className="min-w-0"><span className="block truncate font-semibold text-ink">{r.name || 'Sem nome'}</span><span className="block whitespace-nowrap text-ink-muted">{r.phone ? maskPhone(r.phone) : 'Sem telefone'}</span></span>
                  <span><StatusTag kind={GROUPS[r.group].kind}>{GROUPS[r.group].label}</StatusTag></span>
                  <Cell label="Pedidos" value={String(r.orders)} />
                  <Cell label="Última compra" value={r.lastAt ? `${dateOf(r.lastAt)}` : 'Nunca'} />
                  <Cell label="Pontos" value={pointsText(r, cfg)} />
                  <Cell label="Cashback" value={cashbackText(r)} />
                </button>
              </li>
            ))}
          </ul>
          {shown.length > limit && <div className="flex justify-center"><Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)}>Mostrar mais {Math.min(PAGE, shown.length - limit)}</Button></div>}
        </>
      )}

      {open && !cardOpen && <CustomerFile row={open} cfg={cfg} orders={data.orders} onUseLoyalty={() => setCardOpen(true)} onClose={() => setOpenKey(null)} />}
      {open?.card && cardOpen && (
        <CustomerDialog card={open.card} cfg={cfg} uses={data.uses.filter((u) => u.phone === open.phone)} canVoid={canExport} onClose={() => setCardOpen(false)} onChanged={reload} />
      )}
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return <span className="min-w-0"><span className="block text-xs text-ink-muted">{label}</span><span className="block truncate font-mono text-ink">{value}</span></span>;
}

function CustomerFile({ row, cfg, orders, onUseLoyalty, onClose }: { row: CustomerRow; cfg: LoyaltyConfig; orders: LoyaltyOrder[]; onUseLoyalty: () => void; onClose: () => void }) {
  const mine = row.phone ? orders.filter((o) => normalizePhone(o.phone) === row.phone).sort((a, b) => b.at.localeCompare(a.at)) : [];
  const { card } = row;
  return (
    <Dialog label={`Ficha de ${row.name || 'cliente'}`} onClose={onClose}>
      <Panel title={row.name || 'Sem nome'} subtitle={row.phone ? maskPhone(row.phone) : 'Sem telefone'} onClose={onClose}
        footer={<>
          {row.whatsapp.length >= 10 && <a className="btn-secondary min-h-[44px] rounded-md px-4 text-[15px]" href={`https://wa.me/55${row.whatsapp}`} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" aria-hidden="true" />WhatsApp</a>}
          <Button variant="ghost" onClick={onClose}>Fechar</Button>
        </>}>
        <section className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
          <div><p className="mb-1 text-xs text-ink-muted">Situação</p><StatusTag kind={GROUPS[row.group].kind}>{GROUPS[row.group].label}</StatusTag></div>
          <Cell label="Última compra" value={row.lastAt ? dateOf(row.lastAt) : 'Nunca'} />
          <Cell label="Dias sem comprar" value={row.days === null ? '—' : String(row.days)} />
          <Cell label="Total de pedidos" value={String(row.orders)} />
          <Cell label="No sistema antigo" value={String(row.legacyOrders)} />
          <Cell label="No sistema novo" value={String(row.newOrders)} />
        </section>

        <section>
          <h3 className="mb-2 text-[15px] font-semibold text-ink">Fidelidade</h3>
          {row.pointsPending && <p className="mb-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900">Os pontos e o cashback do sistema antigo ainda não foram importados.</p>}
          {card ? (
            <>
              <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
                <Cell label="Pontos" value={`${card.inCycle}/${cfg.cycle}`} />
                <Cell label="Cashback" value={formatBRL(card.cashbackBalance)} />
                <Cell label="Prêmios para usar" value={String(card.available.length)} />
              </div>
              {card.next && <p className="mt-2 text-sm text-ink-muted">Faltam {card.next.missing} para {card.next.label.toLowerCase()}.</p>}
              <Button variant="secondary" className="mt-3" onClick={onUseLoyalty}>Cartão, prêmios e cashback</Button>
            </>
          ) : <p className="text-sm text-ink-muted">Ainda sem compra que conte ponto no sistema novo.</p>}
        </section>

        <section>
          <h3 className="mb-2 text-[15px] font-semibold text-ink">Pedidos no sistema novo</h3>
          {mine.length === 0 ? <p className="text-sm text-ink-muted">Nenhum pedido ainda.</p> : (
            <ul className="divide-y divide-line text-sm">
              {mine.slice(0, 20).map((o) => (
                <li key={o.at} className="flex items-center justify-between gap-3 py-2">
                  <span>{dateOf(o.at)} · {o.type === 'PICKUP' ? 'Retirada' : 'Entrega'}{o.status === 'CANCELLED' ? ' · cancelado' : o.status === 'AWAITING_PAYMENT' ? ' · aguardando pagamento' : ''}</span>
                  <span className="font-mono">{formatBRL(o.subtotal)}</span>
                </li>
              ))}
            </ul>
          )}
          {mine.length > 20 && <p className="mt-2 text-sm text-ink-muted">Mostrando os 20 mais recentes de {mine.length}.</p>}
        </section>
      </Panel>
    </Dialog>
  );
}
