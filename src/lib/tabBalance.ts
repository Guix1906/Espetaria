import { useTableStore } from '../stores/useTableStore';
import type { Payment, Tab } from '../types/domain';

export interface TabBalance { paid: number; due: number }

const cents = (value: number) => Math.round(Number(value || 0) * 100);

/** Quanto da conta já foi pago (pagamento parcial) e quanto falta. */
export function tabBalance(tab: Pick<Tab, 'id' | 'total'> | undefined | null, payments: Pick<Payment, 'tab_id' | 'status' | 'amount'>[]): TabBalance {
  if (!tab) return { paid: 0, due: 0 };
  const paid = payments.reduce((sum, p) => (p.tab_id === tab.id && p.status === 'PAID' ? sum + cents(p.amount) : sum), 0);
  return { paid: paid / 100, due: Math.max(0, cents(tab.total) - paid) / 100 };
}

/** Parte de cada pessoa: sempre sobre a conta inteira (quem já pagou não encolhe a parte dos outros), sem passar do que falta. */
export function perPersonShare(total: number, people: number, due: number): number {
  return Math.min(due, Math.ceil(cents(total) / Math.max(1, people)) / 100);
}

export function useTabBalance(tab: Pick<Tab, 'id' | 'total'> | undefined | null): TabBalance {
  const payments = useTableStore((s) => s.payments);
  return tabBalance(tab, payments);
}
