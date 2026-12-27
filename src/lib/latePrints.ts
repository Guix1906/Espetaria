import { useEffect } from 'react';
import { create } from 'zustand';
import { supabase, isSupabaseConfigured } from './supabase';
import { usePrintStore } from '../stores/usePrintStore';
import { useShiftStore } from '../stores/useShiftStore';

/**
 * Cupom de pedido da mesa que não saiu na impressora (26/12: 6 cupons do salão atrasaram, o pior 54 min, sem aviso no celular).
 * O tempo é contado a partir de quando ESTE aparelho viu o cupom parado: celular com a hora errada não gera aviso falso.
 */
export const LATE_PRINT_MS = 60_000;
const CHECK_EVERY_MS = 20_000;

export interface WaitingPrint { id: string; order_id: string }

/** Guarda desde quando cada cupom está parado; o que já saiu da fila é esquecido. */
export function trackWaiting(seen: ReadonlyMap<string, number>, waiting: WaitingPrint[], now: number): Map<string, number> {
  return new Map(waiting.map((job) => [job.id, seen.get(job.id) ?? now]));
}

/** Pedidos com cupom parado há mais de 1 minuto. */
export function lateOrderIds(seen: ReadonlyMap<string, number>, waiting: WaitingPrint[], now: number): string[] {
  return [...new Set(waiting.filter((job) => now - (seen.get(job.id) ?? now) >= LATE_PRINT_MS).map((job) => job.order_id))].sort();
}

export const useLatePrints = create<{ orderIds: string[] }>(() => ({ orderIds: [] }));

const WAITING = ['PENDING', 'PRINTING', 'FAILED'] as const;

/** null = não deu para consultar (sem internet): mantém o que já se sabia. */
async function fetchWaiting(): Promise<WaitingPrint[] | null> {
  if (!isSupabaseConfigured) {
    return usePrintStore.getState().jobs.filter((j) => j.origin === 'SALAO' && (j.kind ?? 'ORDER') === 'ORDER' && j.status !== 'PRINTED');
  }
  const shift = useShiftStore.getState().currentShift;
  if (!shift) return [];
  const { data, error } = await supabase.from('print_queue').select('id, order_id')
    .eq('origin', 'SALAO').eq('kind', 'ORDER').in('status', [...WAITING]).gte('created_at', shift.opened_at).limit(200);
  return error ? null : (data ?? []) as WaitingPrint[];
}

/** Confere a fila enquanto a área do garçom está na tela. */
export function useLatePrintsWatch(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let seen = new Map<string, number>();
    let stopped = false;
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const waiting = await fetchWaiting();
        if (stopped || !waiting) return;
        const now = Date.now();
        seen = trackWaiting(seen, waiting, now);
        const orderIds = lateOrderIds(seen, waiting, now);
        // Nada mudou: não redesenha a tela do garçom à toa
        if (orderIds.join() !== useLatePrints.getState().orderIds.join()) useLatePrints.setState({ orderIds });
      } catch { /* sem internet: o aviso de conexão já aparece; tenta de novo na próxima */ } finally { busy = false; }
    };
    void check();
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      useLatePrints.setState({ orderIds: [] });
    };
  }, [enabled]);
}
