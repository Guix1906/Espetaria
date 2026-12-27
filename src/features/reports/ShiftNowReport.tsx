import { Bike, CheckCircle2, Flame, Users, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ActiveTab } from '../../components/layout/navigation';
import { isDineInOrder } from '../../lib/deliveryStatus';
import { isLocalTable } from '../../lib/localTables';
import { ALERT_LIMITS } from '../admin/dashboardMetrics';
import { openAlert } from '../admin/ShiftAlerts';
import { LossesPanel, TopProductsPanel } from '../admin/ShiftPanels';
import { useDashboard } from '../admin/useDashboard';

interface StatProps {
  label: string;
  icon: LucideIcon;
  value: number;
  unit?: string;
  tone?: 'warning' | 'danger';
  onClick?: () => void;
  children: ReactNode;
}

function Stat({ label, icon: Icon, value, unit, tone, onClick, children }: StatProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`flex flex-col justify-between rounded-md border p-4 text-left shadow-card transition-colors hover:border-line-strong ${tone === 'danger' ? 'border-rose-300 bg-rose-50/40' : tone === 'warning' ? 'border-amber-300 bg-amber-50/50' : 'border-line bg-surface'}`}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink-secondary">{label}</span>
        <span className="flex h-8 w-8 items-center justify-center rounded-md bg-surface-muted text-ink-secondary"><Icon className="h-4 w-4" aria-hidden="true" /></span>
      </span>
      <span className="my-2">
        <span className="font-mono text-3xl font-bold tracking-tight text-ink">{value}</span>
        {unit && <span className="ml-1.5 text-sm text-ink-muted">{unit}</span>}
      </span>
      <span className="text-xs font-medium text-ink-muted">{children}</span>
    </button>
  );
}

/**
 * Relatórios → Turno agora (Sabor da Carne, 27/12): os números, os mais pedidos e as perdas que ficavam na Visão geral.
 * Sem valores em dinheiro.
 */
export function ShiftNowReport({ onNavigateTab }: { onNavigateTab?: (tab: ActiveTab) => void }) {
  const { d, currentShift, tables } = useDashboard();
  if (!currentShift) return <div className="surface-card p-10 text-center text-sm text-ink-muted" role="status">Turno fechado. Os números aparecem aqui quando o turno abrir.</div>;

  const to = (tab: ActiveTab) => (onNavigateTab ? () => onNavigateTab(tab) : undefined);
  const salonTables = tables.filter((t) => !isLocalTable(t)).length;
  const active = Object.values(d.stages).flat().filter((o) => !isDineInOrder(o)).length;
  const late = d.lateDeliveries.length;
  const bills = d.salon.waitingBill.length;

  return (
    <>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Resumo do turno">
        <Stat label="Mesas abertas" icon={Users} value={d.salon.openTabs.length} unit={salonTables > 0 ? `de ${salonTables}` : undefined} onClick={to('waiter')}>
          {d.salon.people > 0 ? `${d.salon.people} ${d.salon.people === 1 ? 'pessoa no salão' : 'pessoas no salão'}` : 'Nenhuma mesa aberta'}
          {bills > 0 && ` · ${bills} ${bills === 1 ? 'pediu conta' : 'pediram conta'}`}
        </Stat>
        <Stat label="Produção agora" icon={Flame} value={d.production.GRILL.salon + d.production.GRILL.delivery} unit="na brasa" onClick={to('kds')}>
          Churrasqueira: {d.production.GRILL.salon + d.production.GRILL.delivery} · Cozinha: {d.production.KITCHEN.salon + d.production.KITCHEN.delivery}
        </Stat>
        <Stat label="Prontos para servir" icon={CheckCircle2} value={d.salon.readyCount} unit={d.salon.readyCount === 1 ? 'item' : 'itens'} tone={d.salon.readyOldest >= ALERT_LIMITS.readyNotServed ? 'warning' : undefined} onClick={onNavigateTab ? () => openAlert('ready', onNavigateTab) : undefined}>
          {d.salon.readyCount > 0 ? `Mais antigo há ${d.salon.readyOldest} min` : 'Nada esperando'}
        </Stat>
        <Stat label="Delivery e retirada" icon={Bike} value={active} unit="ativos" tone={late > 0 ? 'danger' : undefined} onClick={to('delivery')}>
          {late > 0 ? <span className="font-bold text-rose-700">{late} {late === 1 ? 'atrasado' : 'atrasados'}</span> : 'Em preparo, rota e balcão'}
        </Stat>
      </section>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <TopProductsPanel products={d.topProducts} />
        <LossesPanel losses={d.losses} />
      </div>
      {onNavigateTab && (
        <p className="text-xs text-ink-muted">
          Faturamento, formas de pagamento e resumo do turno ficam em{' '}
          <button type="button" className="font-semibold text-brand-700 underline underline-offset-2" onClick={() => onNavigateTab('finance')}>Financeiro</button>
          . Turnos anteriores ficam na aba Turnos, aqui em Relatórios.
        </p>
      )}
    </>
  );
}
