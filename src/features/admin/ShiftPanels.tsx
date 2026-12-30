import { PackageCheck, PieChart } from 'lucide-react';
import type { DashboardData } from './dashboardMetrics';

/** Mais pedidos e perdas do turno: Relatórios → Turno agora da Sabor da Carne (as perdas também na Visão geral do Sanduba). */
export function TopProductsPanel({ products }: { products: DashboardData['topProducts'] }) {
  const top = [...products].sort((a, b) => b.qty - a.qty).slice(0, 8);
  if (top.length === 0) return null;
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
      <div className="flex items-center justify-between border-b border-line pb-2.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <PieChart className="h-4 w-4 text-brand-600" />
          Mais pedidos no turno
        </h2>
        <span className="font-mono text-xs font-medium text-ink-muted">{top.length} {top.length === 1 ? 'item' : 'itens'}</span>
      </div>
      <ul className="space-y-2.5 pt-3">
        {top.slice(0, 5).map((p) => (
          <li key={p.name} className="text-[13px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate font-medium text-ink">{p.name}</span>
              <span className="shrink-0 font-mono font-semibold text-ink">{p.qty}</span>
            </div>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-sm bg-surface-muted" aria-hidden="true">
              <span className="block h-full rounded-sm bg-brand-600" style={{ width: `${Math.max(6, (p.qty / (top[0]?.qty || 1)) * 100)}%` }} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LossesPanel({ losses }: { losses: DashboardData['losses'] }) {
  if (losses.length === 0) return null;
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink border-b border-line pb-2.5">
        <PackageCheck className="h-4 w-4 text-rose-600" />
        Perdas e descartes ({losses.length})
      </h2>
      <ul className="space-y-1.5 pt-2">
        {losses.map((m) => (
          <li key={m.id} className="flex items-center justify-between rounded-lg bg-surface-muted p-2 text-xs">
            <span className="font-medium text-ink">{m.product_name || 'Produto'}</span>
            <span className="font-mono font-bold text-rose-700">{m.quantity} un</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
