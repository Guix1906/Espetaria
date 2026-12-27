import { AlertTriangle, ArrowRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ActiveTab } from '../../components/layout/navigation';
import { useNavFocusStore } from '../../stores/useNavFocusStore';
import type { DashboardAlert } from './dashboardMetrics';
import { useDashboard } from './useDashboard';

/** Leva para a tela que resolve o aviso. */
export function openAlert(target: DashboardAlert['target'], go: (tab: ActiveTab) => void) {
  if (target !== 'ready') { go(target); return; }
  useNavFocusStore.getState().focusReady();
  go('waiter');
}

/**
 * Sabor da Carne (27/12, pedido do dono): "Precisa de você agora" saiu da Visão geral, que ficou só com o quadro.
 * Fica no topo de todas as telas da gerência: o número mostra quantos avisos há e o toque abre a lista.
 */
export function ShiftAlertsButton({ onNavigate }: { onNavigate: (tab: ActiveTab) => void }) {
  const { d } = useDashboard({ withBot: true });
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const count = d.alerts.length;

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (event.target instanceof Node && !boxRef.current?.contains(event.target)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); } };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [open]);

  return (
    <div ref={boxRef} className="shrink-0 sm:relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={listId}
        aria-label={count === 0 ? 'Avisos: nenhum agora' : `Avisos: ${count} ${count === 1 ? 'precisa' : 'precisam'} de você`}
        title="Avisos do turno"
        className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-semibold ${count ? 'border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100' : 'border-line bg-surface text-ink-secondary hover:bg-surface-muted'}`}
      >
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline lg:hidden xl:inline">Avisos</span>
        {count > 0 && <span className="rounded-sm bg-rose-600 px-1.5 font-mono text-xs leading-5 text-white">{count}</span>}
      </button>
      {open && (
        <section id={listId} aria-label="Precisa de você agora" className="absolute left-3 right-3 top-full z-50 mt-1 max-h-[70dvh] overflow-y-auto rounded-md border border-line bg-surface p-3 shadow-floating sm:left-auto sm:right-0 sm:mt-3 sm:w-[360px]">
          <h2 className="text-base font-semibold text-ink">{count ? 'Precisa de você agora' : 'Avisos'}</h2>
          {count === 0 && <p className="mt-1 text-sm text-ink-muted">Nada pendente agora. Item pronto esperando, entrega atrasada, conta pedida, impressora e robô do WhatsApp avisam aqui.</p>}
          <ul className="mt-2 space-y-1.5">
            {d.alerts.map((alert) => (
              <li key={alert.id}>
                <button
                  type="button"
                  onClick={() => { setOpen(false); openAlert(alert.target, onNavigate); }}
                  className={`flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm font-medium ${alert.tone === 'danger' ? 'bg-rose-50 text-rose-800 hover:bg-rose-100' : 'bg-amber-50 text-ink hover:bg-amber-100'}`}
                >
                  <span className="min-w-0 flex-1">{alert.text}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
