import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { FilterChip } from '../../components/ui/FilterChip';
import { PeriodPicker, SectionTabs, defaultPeriod, type Period } from '../../components/ui/PeriodPicker';
import { BRAND } from '../../lib/brand';
import { splitExtras } from '../../lib/extras';
import { Chart, CHART_COLORS, baseOptions, brlFull, donutOptions, hbarOptions } from '../../components/charts/Chart';
import { formatBRL } from '../../lib/formatters';
import { METHOD_LABELS, downloadCsv, drawerMovements, sumBy, summarizeWaiterReceipts, type FinanceDataset } from '../../lib/financeData';
import { useFinanceData } from '../finance/useFinanceData';
import { Empty } from '../finance/FinanceView';
import { OrdersReport } from './OrdersReport';
import { ShiftNowReport } from './ShiftNowReport';
import type { ActiveTab } from '../../components/layout/navigation';

type Section = 'orders' | 'now' | 'sales' | 'products' | 'waiters' | 'delivery' | 'hours' | 'losses' | 'shifts';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'sales', label: 'Vendas' }, { id: 'products', label: 'Produtos' }, { id: 'waiters', label: 'Garçons' },
  { id: 'delivery', label: 'Delivery' }, { id: 'hours', label: 'Horários' }, { id: 'losses', label: 'Cancelamentos e perdas' }, { id: 'shifts', label: 'Turnos' },
];
const SECTOR: Record<string, string> = { GRILL: 'Churrasqueira', KITCHEN: 'Cozinha', BAR: 'Bar', NONE: 'Outros' };
const STATUS: Record<string, string> = { CONFIRMED: 'Recebido', PREPARING: 'Na brasa', READY: 'Pronto', OUT_FOR_DELIVERY: 'Saiu para entrega', DELIVERED: 'Entregue', CANCELLED: 'Cancelado', PENDING: 'Pendente', AWAITING_PAYMENT: 'Aguardando pagamento' };
const fmt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');

export function ReportsView({ onOpenFiscal, onNavigateTab }: { onOpenFiscal?: () => void; onNavigateTab?: (tab: ActiveTab) => void }) {
  const isSanduba = BRAND.id === 'pontox';
  const [period, setPeriod] = useState<Period>(() => defaultPeriod('30d'));
  const [section, setSection] = useState<Section>(isSanduba ? 'orders' : 'sales');

  return (
    <div className="page-layout">
      <PageHeader title="Relatórios" description="O que vendeu, quanto, quando, por quem e onde. Tudo com exportação para planilha." />
      <SectionTabs label="Relatórios" items={isSanduba ? [{ id: 'orders' as const, label: 'Pedidos' }, ...SECTIONS] : [{ id: 'now' as const, label: 'Turno agora' }, ...SECTIONS]} value={section} onChange={setSection} />
      {section !== 'now' && <PeriodPicker value={period} onChange={setPeriod} presets={['today', '7d', '30d', 'month', 'last', '12m', 'year']} />}
      {section === 'now' ? <ShiftNowReport onNavigateTab={onNavigateTab} /> : section === 'orders' ? <OrdersReport period={period} onOpenFiscal={onOpenFiscal} /> : <FinanceSections period={period} section={section} />}
    </div>
  );
}

function FinanceSections({ period, section }: { period: Period; section: Section }) {
  const { data, loading, error } = useFinanceData(period);
  return (
    <>
      {error && <p role="alert" className="notice border-rose-200 bg-rose-50 text-rose-800">{error}</p>}
      {!data ? (loading ? <div className="surface-card p-6"><BrandLoader size={76} label="Carregando relatório..." /></div> : <div className="surface-card p-10 text-center text-sm text-ink-muted" role="status">Sem dados.</div>) : (
        <>
          {section === 'sales' && <Sales data={data} />}
          {section === 'products' && <Products data={data} />}
          {section === 'waiters' && <Waiters data={data} />}
          {section === 'delivery' && <Delivery data={data} />}
          {section === 'hours' && <Hours data={data} />}
          {section === 'losses' && <Losses data={data} />}
          {section === 'shifts' && <Shifts data={data} />}
        </>
      )}
    </>
  );
}

/* ---------- peças comuns: uma faixa de resumo, blocos sem caixa, detalhes recolhidos ---------- */

/** Até 3 números numa faixa só, com uma linha de detalhe embaixo. */
function Summary({ items, footer }: { items: { label: string; value: ReactNode; hint?: ReactNode }[]; footer?: ReactNode }) {
  return (
    <section aria-label="Resumo" className="surface-card">
      <div className={`grid grid-cols-1 divide-y divide-line sm:divide-x sm:divide-y-0 ${items.length === 3 ? 'sm:grid-cols-3' : items.length === 2 ? 'sm:grid-cols-2' : ''}`}>
        {items.map((it) => (
          <div key={it.label} className="p-4 sm:p-5">
            <p className="text-sm text-ink-muted">{it.label}</p>
            <p className="mt-1 font-mono text-2xl font-bold text-ink">{it.value}</p>
            {it.hint && <p className="mt-0.5 text-[13px] text-ink-muted">{it.hint}</p>}
          </div>
        ))}
      </div>
      {footer && <p className="border-t border-line px-4 py-3 text-sm text-ink-secondary sm:px-5">{footer}</p>}
    </section>
  );
}

/** Bloco com título e exportação, sem caixa em volta. */
function Block({ title, onExport, children }: { title: string; onExport?: () => void; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {onExport && <button type="button" className="btn-secondary min-h-[44px] px-3" onClick={onExport}><Download className="h-4 w-4" aria-hidden="true" />Exportar</button>}
      </div>
      {children}
    </section>
  );
}

/** Detalhe extra, recolhido até tocar. */
function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-t border-line pt-3">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-[15px] font-semibold text-brand-700 [&::-webkit-details-marker]:hidden">
        {title}<ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-3 space-y-6">{children}</div>
    </details>
  );
}

/** Rosca ApexCharts interativa para divisões (formas de pagamento, canais, setores). */
function SplitBar({ parts, unit = 'money', totalLabel = 'Total' }: { parts: { name: string; total: number }[]; unit?: 'money' | 'count'; totalLabel?: string }) {
  const list = [...parts].filter((p) => p.total > 0).sort((a, b) => b.total - a.total);
  if (!list.length) return <Empty />;
  const isMoney = unit === 'money';
  return (
    <div className="surface-card p-4">
      <Chart
        type="donut"
        height={280}
        series={list.map((p) => +p.total.toFixed(isMoney ? 2 : 0))}
        options={donutOptions(list.map((p) => p.name), totalLabel, isMoney)}
      />
    </div>
  );
}

function Table({ head, rows, align }: { head: string[]; rows: (string | number | JSX.Element)[][]; align?: ('l' | 'r')[] }) {
  if (rows.length === 0) return <Empty />;
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="data-table">
        <thead><tr>{head.map((h, i) => <th key={h} className={`${i === 0 ? 'pl-4' : ''} ${align?.[i] === 'r' ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={`${j === 0 ? 'pl-4' : ''} ${align?.[j] === 'r' ? 'text-right font-mono' : ''}`}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const hBar = (names: string[], values: number[], color: string, name: string, money = true) => (
  <Chart
    type="bar"
    height={Math.max(220, names.length * 36)}
    series={[{ name, data: values.map((v) => +v.toFixed(2)) }]}
    options={hbarOptions(names, [color], money)}
  />
);

/* ---------- seções ---------- */

function Sales({ data }: { data: FinanceDataset }) {
  const total = data.sales.reduce((s, x) => s + x.amount, 0);
  const salon = data.sales.filter((s) => s.channel === 'SALAO').reduce((s, x) => s + x.amount, 0);
  const delivery = data.sales.filter((s) => s.channel === 'DELIVERY').reduce((s, x) => s + x.amount, 0);
  const people = data.tabs.reduce((s, t) => s + t.people, 0);
  const tabsTotal = data.tabs.reduce((s, t) => s + t.total, 0);
  const serviceFee = data.tabs.reduce((s, t) => s + t.service_fee, 0);
  const discounts = data.tabs.reduce((s, t) => s + t.discount, 0);
  // Mesma regra do faturamento: só pedido com pagamento registrado (venda estornada sai do ticket)
  const deliveredOrders = data.deliveries.filter((d) => d.status !== 'CANCELLED' && d.paid);
  const deliveryTotal = deliveredOrders.reduce((s, d) => s + d.total, 0);
  const orders = data.tabs.length + deliveredOrders.length;
  const byDay = useMemo(() => {
    const map = new Map<string, { salon: number; delivery: number }>();
    const cursor = new Date(`${data.from}T12:00:00`); const end = new Date(`${data.to}T12:00:00`);
    while (cursor <= end) { map.set(cursor.toLocaleDateString('sv-SE'), { salon: 0, delivery: 0 }); cursor.setDate(cursor.getDate() + 1); }
    data.sales.forEach((s) => { const row = map.get(day(s.at)); if (row) row[s.channel === 'SALAO' ? 'salon' : 'delivery'] += s.amount; });
    return [...map.entries()];
  }, [data]);
  const byMethod = sumBy(data.sales, (s) => METHOD_LABELS[s.method] ?? s.method, (s) => s.amount);

  return (
    <div className="space-y-8">
      <Summary
        items={[
          { label: 'Faturamento', value: formatBRL(total), hint: <>Salão {formatBRL(salon)} · Delivery {formatBRL(delivery)}</> },
          { label: 'Pedidos', value: orders, hint: `${data.tabs.length} mesas · ${deliveredOrders.length} delivery` },
          { label: 'Ticket médio', value: formatBRL(orders ? (tabsTotal + deliveryTotal) / orders : 0), hint: 'Mesas e delivery juntos' },
        ]}
        footer={<>Por mesa <strong className="font-mono text-ink">{formatBRL(data.tabs.length ? tabsTotal / data.tabs.length : 0)}</strong><span className="mx-2 text-ink-muted" aria-hidden="true">·</span>Por pessoa <strong className="font-mono text-ink">{formatBRL(people ? tabsTotal / people : 0)}</strong><span className="mx-2 text-ink-muted" aria-hidden="true">·</span>Delivery <strong className="font-mono text-ink">{formatBRL(deliveredOrders.length ? deliveryTotal / deliveredOrders.length : 0)}</strong></>}
      />
      <Block title="Faturamento por dia (Salão × Delivery)" onExport={() => downloadCsv(`vendas-por-dia_${data.from}_${data.to}.csv`, ['Dia', 'Salão', 'Delivery', 'Total'], byDay.map(([d, v]) => [new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR'), v.salon, v.delivery, v.salon + v.delivery]))}>
        <div className="surface-card p-4">
          <Chart
            type="bar"
            height={310}
            series={[
              { name: 'Salão', data: byDay.map(([, v]) => +v.salon.toFixed(2)) },
              { name: 'Delivery', data: byDay.map(([, v]) => +v.delivery.toFixed(2)) },
            ]}
            options={baseOptions({
              colors: [CHART_COLORS.balance, CHART_COLORS.brand],
              chart: { type: 'bar', stacked: true },
              plotOptions: { bar: { columnWidth: byDay.length > 20 ? '78%' : '52%', borderRadius: 5, borderRadiusApplication: 'end' } },
              xaxis: { categories: byDay.map(([d]) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })), tickAmount: Math.min(byDay.length, 12) },
              tooltip: { shared: true, intersect: false },
            })}
          />
        </div>
      </Block>
      <div className="grid gap-6 lg:grid-cols-3">
        <Block title="Por forma de pagamento"><SplitBar parts={byMethod} totalLabel="Recebido" /></Block>
        <Block title="Salão × Delivery">
          <SplitBar parts={[{ name: 'Salão', total: salon }, { name: 'Delivery', total: delivery }]} totalLabel="Faturamento" />
        </Block>
        <Block title="Composição das mesas">
          <div className="surface-card p-4">
            <dl className="divide-y divide-line text-sm">
              {([['Total das mesas', tabsTotal], ['Taxa de serviço', serviceFee], ['Descontos concedidos', discounts], ['Delivery: taxas de entrega', deliveredOrders.reduce((s, d) => s + d.fee, 0)]] as const).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 py-2.5"><dt className="text-ink-secondary">{k}</dt><dd className="font-mono font-semibold text-ink">{formatBRL(v)}</dd></div>
              ))}
            </dl>
          </div>
        </Block>
      </div>
    </div>
  );
}

function Products({ data }: { data: FinanceDataset }) {
  const [sector, setSector] = useState('ALL');
  const valid = data.items.filter((i) => !i.cancelled && (sector === 'ALL' || i.sector === sector));
  const rows = useMemo(() => {
    const map = new Map<string, { qty: number; total: number; salon: number; delivery: number; salonMoney: number; deliveryMoney: number; sector: string }>();
    valid.forEach((i) => {
      // Com ou sem adicional é o mesmo produto no relatório
      const name = splitExtras(i.product_name).title;
      const r = map.get(name) ?? { qty: 0, total: 0, salon: 0, delivery: 0, salonMoney: 0, deliveryMoney: 0, sector: i.sector };
      r.qty += i.quantity;
      r.total += i.total;
      if (i.channel === 'SALAO') { r.salon += i.quantity; r.salonMoney += i.total; }
      else { r.delivery += i.quantity; r.deliveryMoney += i.total; }
      map.set(name, r);
    });
    return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [valid]);
  const grand = rows.reduce((s, [, r]) => s + r.total, 0);
  const bySector = sumBy(data.items.filter((i) => !i.cancelled), (i) => SECTOR[i.sector] ?? i.sector, (i) => i.total);
  const top = rows.slice(0, 10);
  const treeTop = rows.slice(0, 15);
  return (
    <div className="space-y-8">
      <div className="filter-bar">{['ALL', 'GRILL', 'KITCHEN', 'BAR'].map((s) => <FilterChip key={s} active={sector === s} onClick={() => setSector(s)}>{s === 'ALL' ? 'Todos' : SECTOR[s]}</FilterChip>)}</div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Block title="Top 10 mais vendidos (Salão × Delivery)">
            {top.length ? (
              <div className="surface-card p-4">
                <Chart
                  type="bar"
                  height={Math.max(260, top.length * 36)}
                  series={[
                    { name: 'Salão', data: top.map(([, r]) => +r.salonMoney.toFixed(2)) },
                    { name: 'Delivery', data: top.map(([, r]) => +r.deliveryMoney.toFixed(2)) },
                  ]}
                  options={hbarOptions(top.map(([n]) => n), [CHART_COLORS.balance, CHART_COLORS.brand], true, true)}
                />
              </div>
            ) : <Empty />}
          </Block>
        </div>
        <Block title="Faturamento por setor">
          <SplitBar parts={bySector} totalLabel="Setores" />
        </Block>
      </div>
      {treeTop.length > 0 && (
        <Block title="Mapa de participação do cardápio (Top 15)">
          <div className="surface-card p-4">
            <Chart
              type="treemap"
              height={320}
              series={[{ data: treeTop.map(([n, r]) => ({ x: `${n} (${r.qty}x)`, y: +r.total.toFixed(2) })) }]}
              options={{
                chart: { fontFamily: BRAND.id === 'pontox' ? 'Urbanist, sans-serif' : 'Jost, sans-serif', toolbar: { show: false }, background: 'transparent' },
                colors: CHART_COLORS.palette,
                plotOptions: { treemap: { distributed: true, enableShades: false } },
                dataLabels: { enabled: true, style: { fontSize: '12px', fontWeight: 700 }, formatter: (text: string, op: { value: number }) => `${text}\n${brlFull(op.value)}` },
                tooltip: { y: { formatter: (v: number) => brlFull(v) } },
              }}
            />
          </div>
        </Block>
      )}
      <Block title="Todos os produtos" onExport={() => downloadCsv(`produtos_${data.from}_${data.to}.csv`, ['Produto', 'Setor', 'Qtd. total', 'Qtd. salão', 'Qtd. delivery', 'Faturamento', '% do total'], rows.map(([n, r]) => [n, SECTOR[r.sector] ?? r.sector, r.qty, r.salon, r.delivery, r.total, grand ? +((r.total / grand) * 100).toFixed(1) : 0]))}>
        <Table head={['Produto', 'Qtd.', 'Salão', 'Delivery', 'Faturamento', '%']} align={['l', 'r', 'r', 'r', 'r', 'r']} rows={rows.map(([n, r]) => [n, r.qty, r.salon, r.delivery, formatBRL(r.total), grand ? `${((r.total / grand) * 100).toFixed(1)}%` : '—'])} />
      </Block>
    </div>
  );
}

function Waiters({ data }: { data: FinanceDataset }) {
  const isSanduba = BRAND.id === 'pontox';
  const rows = useMemo(() => {
    const map = new Map<string, { items: number; total: number; espetos: number; cancelled: number }>();
    data.items.filter((i) => i.channel === 'SALAO').forEach((i) => {
      const name = (i.waiter_id && data.staff[i.waiter_id]) || 'Não identificado';
      const r = map.get(name) ?? { items: 0, total: 0, espetos: 0, cancelled: 0 };
      if (i.cancelled) r.cancelled += i.quantity; else { r.items += i.quantity; r.total += i.total; if (isSanduba ? (i.sector === 'KITCHEN' || i.sector === 'GRILL') : i.sector === 'GRILL') r.espetos += i.quantity; }
      map.set(name, r);
    });
    return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [data, isSanduba]);
  const receipts = useMemo(() => summarizeWaiterReceipts(data.waiterReceipts ?? [], data.staff), [data]);
  const metricLabel = isSanduba ? 'Pratos (Cozinha)' : 'Espetos';
  return (
    <div className="space-y-8">
      <Block title="Vendas lançadas por garçom">
        {rows.length ? <div className="surface-card p-4">{hBar(rows.map(([n]) => n), rows.map(([, r]) => r.total), CHART_COLORS.brand, 'Vendido')}</div> : <Empty />}
      </Block>
      <Block title="Detalhe" onExport={() => downloadCsv(`garcons_${data.from}_${data.to}.csv`, ['Garçom', 'Itens', metricLabel, 'Vendido', 'Itens cancelados'], rows.map(([n, r]) => [n, r.items, r.espetos, r.total, r.cancelled]))}>
        <Table head={['Garçom', 'Itens', metricLabel, 'Vendido', 'Cancelados']} align={['l', 'r', 'r', 'r', 'r']} rows={rows.map(([n, r]) => [n, r.items, r.espetos, formatBRL(r.total), r.cancelled])} />
        <p className="mt-2 text-[13px] text-ink-muted">Valor dos itens lançados por cada um (sem taxa de serviço). A taxa de cada mesa está em Vendas → Composição.</p>
      </Block>
      <Block title="Recebido pelos garçons" onExport={receipts.length ? () => downloadCsv(`recebido_garcons_${data.from}_${data.to}.csv`, ['Garçom', 'Mesas', 'Recebido', 'Dinheiro', 'PIX', 'Débito', 'Crédito', 'Ainda em fechamento'], receipts.map(([n, r]) => [n, r.tables, r.total, r.byMethod.DINHEIRO ?? 0, r.byMethod.PIX ?? 0, r.byMethod.DEBITO ?? 0, r.byMethod.CREDITO ?? 0, r.open])) : undefined}>
        {receipts.length ? (
          <Table head={['Garçom', 'Mesas', 'Recebido', 'Dinheiro', 'PIX', 'Cartão']} align={['l', 'r', 'r', 'r', 'r', 'r']}
            rows={receipts.map(([n, r]) => [n, r.open ? `${r.tables} (${r.open} em fechamento)` : r.tables, formatBRL(r.total), formatBRL(r.byMethod.DINHEIRO ?? 0), formatBRL(r.byMethod.PIX ?? 0), formatBRL((r.byMethod.DEBITO ?? 0) + (r.byMethod.CREDITO ?? 0))])} />
        ) : <Empty />}
        <p className="mt-2 text-[13px] text-ink-muted">O que cada garçom marcou em "Recebi o pagamento" no celular. Quem encerra a mesa continua sendo o caixa.</p>
      </Block>
    </div>
  );
}

function Delivery({ data }: { data: FinanceDataset }) {
  const valid = data.deliveries.filter((d) => d.status !== 'CANCELLED');
  const hoods = useMemo(() => {
    const map = new Map<string, { orders: number; total: number; fees: number }>();
    valid.forEach((d) => { const r = map.get(d.neighborhood) ?? { orders: 0, total: 0, fees: 0 }; r.orders += 1; r.total += d.total; r.fees += d.fee; map.set(d.neighborhood, r); });
    return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [valid]);
  const status = sumBy(data.deliveries, (d) => STATUS[d.status] ?? d.status, () => 1);
  const unpaid = valid.filter((d) => !d.paid);
  const revenue = valid.reduce((s, d) => s + d.total, 0);
  const top = hoods.slice(0, 10);
  return (
    <div className="space-y-8">
      <Summary
        items={[
          { label: 'Pedidos', value: valid.length, hint: `${data.deliveries.length - valid.length} cancelados` },
          { label: 'Faturamento', value: formatBRL(revenue), hint: `Taxas de entrega ${formatBRL(valid.reduce((s, d) => s + d.fee, 0))}` },
          { label: 'Ticket médio', value: formatBRL(valid.length ? revenue / valid.length : 0), hint: hoods[0] ? `Mais pedidos: ${hoods[0][0]}` : undefined },
        ]}
        footer={<>A receber <strong className="font-mono text-ink">{formatBRL(unpaid.reduce((s, d) => s + d.total, 0))}</strong> ({unpaid.length} sem baixa)<span className="mx-2 text-ink-muted" aria-hidden="true">·</span>{hoods.length} {hoods.length === 1 ? 'bairro atendido' : 'bairros atendidos'}</>}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Block title="Faturamento por bairro">
            {top.length ? <div className="surface-card p-4">{hBar(top.map(([n]) => n), top.map(([, r]) => r.total), CHART_COLORS.brand, 'Faturamento')}</div> : <Empty />}
          </Block>
        </div>
        <Block title="Situação dos pedidos"><SplitBar parts={status} unit="count" totalLabel="Pedidos" /></Block>
      </div>
      <More title="Ver tabela completa de bairros">
        <Block title="Bairros" onExport={() => downloadCsv(`delivery-bairros_${data.from}_${data.to}.csv`, ['Bairro', 'Pedidos', 'Faturamento', 'Taxas de entrega', 'Ticket médio'], hoods.map(([n, r]) => [n, r.orders, r.total, r.fees, +(r.total / r.orders).toFixed(2)]))}>
          <Table head={['Bairro', 'Pedidos', 'Faturamento', 'Taxas', 'Ticket médio']} align={['l', 'r', 'r', 'r', 'r']} rows={hoods.map(([n, r]) => [n, r.orders, formatBRL(r.total), formatBRL(r.fees), formatBRL(r.total / r.orders)])} />
        </Block>
      </More>
    </div>
  );
}

function Hours({ data }: { data: FinanceDataset }) {
  const { hours, heatmapSeries } = useMemo(() => {
    const items = Array.from({ length: 24 }, () => 0);
    const money = Array.from({ length: 24 }, () => 0);
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    data.items.filter((i) => !i.cancelled).forEach((i) => {
      const dt = new Date(i.at);
      const h = dt.getHours();
      const d = dt.getDay();
      items[h] = (items[h] ?? 0) + i.quantity;
      money[h] = (money[h] ?? 0) + i.total;
      grid[d]![h] = (grid[d]![h] ?? 0) + i.total;
    });
    const first = items.findIndex((v) => v > 0); const last = 23 - [...items].reverse().findIndex((v) => v > 0);
    const range = first === -1 ? [] : Array.from({ length: last - first + 1 }, (_, k) => first + k);
    const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const hm = [1, 2, 3, 4, 5, 6, 0].map((d) => ({
      name: dayNames[d]!,
      data: range.map((h) => ({ x: `${h}h`, y: +((grid[d]![h] ?? 0).toFixed(2)) })),
    }));
    return {
      hours: range.map((h) => ({ h, items: items[h]!, money: money[h]! })),
      heatmapSeries: range.length ? hm : [],
    };
  }, [data]);
  const weekdays = useMemo(() => {
    const names = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const totals = Array.from({ length: 7 }, () => 0);
    data.sales.forEach((s) => { const d = new Date(s.at).getDay(); totals[d] = (totals[d] ?? 0) + s.amount; });
    return names.map((n, i) => ({ n, v: totals[i]! }));
  }, [data]);
  const peak = [...hours].sort((a, b) => b.money - a.money)[0];
  const bestDay = [...weekdays].sort((a, b) => b.v - a.v)[0];
  const maxHeat = Math.max(1, ...heatmapSeries.flatMap((s) => s.data.map((p) => p.y)));
  return (
    <div className="space-y-8">
      <div className="grid gap-6 lg:grid-cols-2">
        <Block title={peak ? `Curva por horário · pico às ${peak.h}h` : 'Movimento por horário'} onExport={() => downloadCsv(`horarios_${data.from}_${data.to}.csv`, ['Hora', 'Itens', 'Valor'], hours.map((r) => [`${r.h}h`, r.items, r.money]))}>
          {hours.length ? (
            <div className="surface-card p-4">
              <Chart
                type="area"
                height={300}
                series={[{ name: 'Valor vendido', data: hours.map((r) => +r.money.toFixed(2)) }]}
                options={baseOptions({
                  colors: [CHART_COLORS.brand],
                  stroke: { curve: 'smooth', width: 3 },
                  fill: { type: 'gradient', gradient: { shadeIntensity: 1, opacityFrom: 0.42, opacityTo: 0.04, stops: [0, 95, 100] } },
                  markers: { size: 4, strokeWidth: 0, hover: { size: 6 } },
                  xaxis: { categories: hours.map((r) => `${r.h}h`) },
                })}
              />
            </div>
          ) : <Empty />}
        </Block>
        <Block title={bestDay && bestDay.v > 0 ? `Por dia da semana · melhor: ${bestDay.n}` : 'Por dia da semana'}>
          <div className="surface-card p-4">
            <Chart
              type="bar"
              height={300}
              series={[{ name: 'Faturamento', data: weekdays.map((w) => +w.v.toFixed(2)) }]}
              options={baseOptions({
                colors: [CHART_COLORS.balance],
                plotOptions: { bar: { columnWidth: '55%', borderRadius: 5, borderRadiusApplication: 'end', dataLabels: { position: 'top' } } },
                dataLabels: { enabled: true, offsetY: -18, style: { fontSize: '11px', fontWeight: 700, colors: ['#141012'] }, formatter: (v: number) => (v > 0 ? v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }) : '') },
                xaxis: { categories: weekdays.map((w) => w.n) },
              })}
            />
          </div>
        </Block>
      </div>
      {heatmapSeries.length > 0 && (
        <Block title="Mapa de calor: Dia da semana × Horário">
          <div className="surface-card p-4">
            <Chart
              type="heatmap"
              height={290}
              series={heatmapSeries}
              options={baseOptions({
                plotOptions: {
                  heatmap: {
                    shadeIntensity: 0.65,
                    radius: 4,
                    colorScale: {
                      ranges: [
                        { from: 0, to: 0.01, name: 'Sem venda', color: '#F3F4F6' },
                        { from: 0.02, to: maxHeat * 0.33, name: 'Baixo', color: '#FDE68A' },
                        { from: maxHeat * 0.33 + 0.01, to: maxHeat * 0.66, name: 'Médio', color: '#F59E0B' },
                        { from: maxHeat * 0.66 + 0.01, to: maxHeat * 1.1, name: 'Pico', color: CHART_COLORS.brand },
                      ],
                    },
                  },
                },
                dataLabels: { enabled: false },
                yaxis: { labels: { style: { colors: '#141012', fontSize: '12px', fontWeight: 600 } } },
              })}
            />
          </div>
        </Block>
      )}
    </div>
  );
}

function Losses({ data }: { data: FinanceDataset }) {
  const cancelled = data.items.filter((i) => i.cancelled);
  const losses = data.losses.filter((l) => l.type !== 'CANCELAMENTO_RETORNO');
  const returned = data.losses.filter((l) => l.type === 'CANCELAMENTO_RETORNO').reduce((s, l) => s + l.quantity, 0);
  const byProduct = sumBy(cancelled, (i) => i.product_name, (i) => i.total).slice(0, 10);
  const label: Record<string, string> = { PERDA: 'Perda', DESCARTE: 'Descarte' };
  const cancelledQty = cancelled.reduce((s, i) => s + i.quantity, 0);
  const lossQty = losses.reduce((s, l) => s + l.quantity, 0);

  // Sem nada para mostrar: uma frase, sem quadros zerados
  if (!cancelledQty && !lossQty && !returned) return <p className="surface-card p-8 text-center text-sm text-ink-muted">Nenhum cancelamento, perda ou descarte no período.</p>;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        {cancelledQty > 0 && <p className="notice border-rose-200 bg-rose-50 text-rose-800"><strong className="font-mono">{cancelledQty}</strong> {cancelledQty === 1 ? 'item cancelado' : 'itens cancelados'}, somando <strong className="font-mono">{formatBRL(cancelled.reduce((s, i) => s + i.total, 0))}</strong>.</p>}
        {lossQty > 0 && <p className="notice border-amber-200 bg-amber-50 text-amber-900"><strong className="font-mono">{lossQty}</strong> em perdas e descartes ({losses.length} {losses.length === 1 ? 'registro' : 'registros'}).</p>}
        {returned > 0 && <p className="text-sm text-ink-secondary"><strong className="font-mono">{returned}</strong> {returned === 1 ? 'item voltou' : 'itens voltaram'} ao estoque (cancelados antes do preparo).</p>}
      </div>
      {byProduct.length > 0 && <Block title="Cancelamentos por produto (valor)"><div className="surface-card p-4">{hBar(byProduct.map((b) => b.name), byProduct.map((b) => b.total), CHART_COLORS.outflow, 'Cancelado')}</div></Block>}
      {losses.length > 0 && (
        <Block title="Perdas e descartes" onExport={() => downloadCsv(`perdas_${data.from}_${data.to}.csv`, ['Data', 'Produto', 'Tipo', 'Quantidade', 'Motivo'], losses.map((l) => [fmt(l.at), l.product_name, label[l.type] ?? l.type, l.quantity, l.reason ?? '']))}>
          <Table head={['Data', 'Produto', 'Tipo', 'Qtd.', 'Motivo']} align={['l', 'l', 'l', 'r', 'l']} rows={losses.map((l) => [fmt(l.at), l.product_name, label[l.type] ?? l.type, l.quantity, l.reason ?? '—'])} />
        </Block>
      )}
    </div>
  );
}

function Shifts({ data }: { data: FinanceDataset }) {
  const rows = data.shifts.map((s) => {
    const sold = data.sales.filter((x) => x.at >= s.opened_at && (!s.closed_at || x.at <= s.closed_at));
    const cash = sold.filter((x) => x.method === 'DINHEIRO').reduce((sum, x) => sum + x.amount, 0);
    const drawer = drawerMovements(data.entries, s.id);
    const expected = s.cash_start + cash + drawer.in - drawer.out;
    return { s, total: sold.reduce((sum, x) => sum + x.amount, 0), expected, diff: s.cash_end == null ? null : s.cash_end - expected };
  });
  return (
    <Block title="Turnos e conferência do caixa" onExport={() => downloadCsv(`turnos_${data.from}_${data.to}.csv`, ['Turno', 'Abertura', 'Fechamento', 'Faturamento', 'Fundo de troco', 'Dinheiro esperado', 'Dinheiro contado', 'Diferença'], rows.map((r) => [r.s.name, fmt(r.s.opened_at), r.s.closed_at ? fmt(r.s.closed_at) : 'Aberto', r.total, r.s.cash_start, r.expected, r.s.cash_end ?? '', r.diff ?? '']))}>
      <Table head={['Turno', 'Abertura', 'Faturamento', 'Esperado na gaveta', 'Contado', 'Diferença']} align={['l', 'l', 'r', 'r', 'r', 'r']} rows={rows.map((r) => [r.s.name, fmt(r.s.opened_at), formatBRL(r.total), formatBRL(r.expected), r.s.cash_end == null ? (r.s.status === 'ABERTO' ? 'Aberto' : '—') : formatBRL(r.s.cash_end), r.diff == null ? '—' : <span className={Math.abs(r.diff) < 0.01 ? 'text-emerald-800' : 'font-medium text-rose-700'}>{r.diff > 0 ? '+' : ''}{formatBRL(r.diff)}</span>])} />
      <p className="mt-2 text-[13px] text-ink-muted">Esperado na gaveta = fundo de troco + vendas em dinheiro do turno + entradas − saídas em dinheiro lançadas na gaveta (Financeiro).</p>
    </Block>
  );
}
