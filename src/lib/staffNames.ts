import { useEffect } from 'react';
import { create } from 'zustand';
import { supabase, isSupabaseConfigured } from './supabase';
import { useAuthStore } from '../stores/useAuthStore';
import { METHOD_LABELS } from './financeData';
import type { Order, Tab } from '../types/domain';

/**
 * Nomes da equipe (id → nome) para mostrar quem lançou cada pedido e quem recebeu o pagamento.
 * Carrega uma vez por aparelho (tabela `profiles`, liberada para a equipe logada) e recarrega
 * quando aparece um id desconhecido (garçom cadastrado depois).
 */
interface StaffNamesState {
  names: Record<string, string>;
  loadedAt: number;
  load: (force?: boolean) => Promise<void>;
}

let loading: Promise<void> | null = null;

export const useStaffNames = create<StaffNamesState>((set, get) => ({
  names: {},
  loadedAt: 0,
  load: async (force = false) => {
    if (loading) return loading;
    // Sem forçar, no máximo uma busca por minuto (id desconhecido pede de novo)
    if (!force && Date.now() - get().loadedAt < 60_000) return;
    loading = (async () => {
      try {
        if (!isSupabaseConfigured) {
          set({ names: Object.fromEntries(useAuthStore.getState().availableProfiles.map((p) => [p.id, p.name])), loadedAt: Date.now() });
          return;
        }
        const { data, error } = await supabase.from('profiles').select('id, name');
        if (error) throw error;
        set({ names: Object.fromEntries((data ?? []).map((p: { id: string; name: string }) => [p.id, p.name])), loadedAt: Date.now() });
      } catch {
        // Sem rede: mostra o que já tem; tenta de novo na próxima vez
        set({ loadedAt: Date.now() });
      } finally {
        loading = null;
      }
    })();
    return loading;
  },
}));

/**
 * Nomes da equipe para a tela. Passe os ids que a tela vai mostrar: se algum ainda não tem nome
 * (garçom cadastrado depois que o aparelho carregou), busca de novo (no máximo uma vez por minuto).
 */
export function useStaffNameMap(ids: (string | null | undefined)[] = []) {
  const names = useStaffNames((s) => s.names);
  const me = useAuthStore((s) => s.currentProfile);
  const missing = ids.some((id) => id && !names[id] && id !== me.id);
  useEffect(() => { void useStaffNames.getState().load(); }, [missing]);
  return { names, me };
}

/** Nome de um colaborador; o próprio usuário sempre aparece, mesmo antes de carregar a lista. */
export function staffNameOf(id: string | null | undefined, names: Record<string, string>, me?: { id: string; name: string }): string | null {
  if (!id) return null;
  if (names[id]) return names[id];
  if (me && me.id === id) return me.name;
  return null;
}

/** Primeiro nome (cabe no cartão da mesa no celular de 320 px). */
export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** Quem lançou o pedido: o garçom logado, ou o cliente pelo cardápio digital. */
export function orderAuthorLabel(order: Pick<Order, 'created_by' | 'source'> | undefined, names: Record<string, string>, me?: { id: string; name: string }): string | null {
  if (!order) return null;
  if (order.source === 'QR') return 'Cliente (cardápio)';
  return staffNameOf(order.created_by, names, me);
}

/** Mesa "Em fechamento": o garçom já recebeu do cliente e falta o caixa encerrar. */
export function isTabInClosing(tab: Pick<Tab, 'status' | 'payment_received_by'> | undefined | null): boolean {
  return !!tab && tab.status === 'OPEN' && !!tab.payment_received_by;
}

/** "Lucas recebeu R$ 120,00 em Dinheiro às 22:10" (sem o valor quando não há). */
export function receiptSummary(tab: Pick<Tab, 'payment_received_by' | 'payment_received_method' | 'payment_received_amount' | 'payment_received_at'>, names: Record<string, string>, me?: { id: string; name: string }): string {
  const who = staffNameOf(tab.payment_received_by, names, me) ?? 'Garçom';
  const amount = tab.payment_received_amount != null ? ` ${Number(tab.payment_received_amount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : '';
  const method = tab.payment_received_method ? ` em ${METHOD_LABELS[tab.payment_received_method] ?? tab.payment_received_method}` : '';
  const at = tab.payment_received_at ? ` às ${new Date(tab.payment_received_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : '';
  return `${who} recebeu${amount}${method}${at}`;
}
