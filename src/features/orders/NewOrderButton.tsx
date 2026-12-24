import { Suspense, useState } from 'react';
import { Plus } from 'lucide-react';
import { BRAND } from '../../lib/brand';
import { lazyNamed } from '../../lib/lazyWithReload';
import { useAuthStore } from '../../stores/useAuthStore';
import type { StaffOrderType } from './staffOrder';

const StaffOrderDialog = lazyNamed(() => import('./StaffOrderDialog'), 'StaffOrderDialog');

/** "Novo pedido" pelo painel (só Sanduba; o banco aceita Master, Gerente e Caixa). */
export function NewOrderButton({ type = 'DELIVERY', label = 'Novo pedido', className = 'btn-primary min-h-[44px] px-4' }: { type?: StaffOrderType; label?: string; className?: string }) {
  const role = useAuthStore((s) => s.currentProfile.role);
  const [open, setOpen] = useState(false);
  if (BRAND.id !== 'pontox' || !['MASTER', 'GERENTE', 'CAIXA'].includes(role)) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${className} shrink-0 whitespace-nowrap`}><Plus className="h-4 w-4" aria-hidden="true" />{label}</button>
      {open && <Suspense fallback={null}><StaffOrderDialog initialType={type} onClose={() => setOpen(false)} /></Suspense>}
    </>
  );
}
