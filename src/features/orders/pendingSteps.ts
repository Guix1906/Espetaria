import { create } from 'zustand';

/**
 * Visão geral do Sanduba (01/01): em "Prontos para entrega", o toque no cartão espera alguns segundos ANTES de gravar, com "Desfazer".
 * Segura antes, e não volta depois, porque a saída manda WhatsApp na hora e o banco não reabre pedido entregue.
 * Fica fora da tela de propósito: trocar de tela não perde o toque.
 */
export const UNDO_MS = 5000;
/** Logo depois de gravar, o botão seguinte aparece no lugar do "Desfazer": este toque ainda era o do desfazer. */
const SETTLE_MS = 1000;
/** Clique duplo: o segundo cai em cima do "Desfazer", que entrou no lugar do botão. */
const DOUBLE_TAP_MS = 500;

interface Step { label: string; group?: string }
interface PendingSteps { steps: Record<string, Step> }

export const usePendingSteps = create<PendingSteps>(() => ({ steps: {} }));

const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; commit: () => void; since: number }>();
const settled = new Map<string, number>();

/** Lido por isUserInteracting (pwaUpdate): a atualização do site espera o toque ser gravado. */
const mark = () => { if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-toque-pendente', waiting.size > 0); };

const drop = (key: string) => {
  waiting.delete(key);
  mark();
  usePendingSteps.setState(({ steps }) => { const { [key]: _done, ...rest } = steps; return { steps: rest }; });
};

const finish = (key: string) => {
  const step = waiting.get(key);
  if (!step) return;
  clearTimeout(step.timer);
  drop(key);
  settled.set(key, Date.now());
  step.commit();
};

/** Devolve false quando o toque é ignorado: já está esperando, ou acabou de gravar. */
export function startStep(key: string, label: string, commit: () => void, group?: string): boolean {
  if (waiting.has(key) || Date.now() - (settled.get(key) ?? -Infinity) < SETTLE_MS) return false;
  waiting.set(key, { commit, since: Date.now(), timer: setTimeout(() => finish(key), UNDO_MS) });
  mark();
  usePendingSteps.setState(({ steps }) => ({ steps: { ...steps, [key]: { label, group } } }));
  return true;
}

export function undoStep(key: string) {
  const step = waiting.get(key);
  if (!step || Date.now() - step.since < DOUBLE_TAP_MS) return;
  clearTimeout(step.timer);
  drop(key);
}

export function undoGroup(group: string) {
  Object.entries(usePendingSteps.getState().steps).filter(([, s]) => s.group === group).forEach(([key]) => undoStep(key));
}

export const hasPendingSteps = () => waiting.size > 0;
/** Fechando a janela com um toque ainda esperando: grava já. */
export const flushSteps = () => [...waiting.keys()].forEach(finish);

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushSteps);
