import { useCallback, useEffect, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

export interface WhatsAppStatus {
  connected: boolean;
  state?: string;
  instance?: string | null;
  number?: string | null;
  profileName?: string | null;
  error?: string;
  /** Só no Sanduba: a situação de cada número. Os campos de cima são do número principal. */
  lines?: WhatsAppLineStatus[];
}

export interface WhatsAppLineStatus extends Omit<WhatsAppStatus, 'lines'> {
  line: 1 | 2;
  /** Já leram o QR Code e ninguém desconectou de propósito. */
  in_use?: boolean;
  /** Por que o último QR Code foi recusado (SAME_NUMBER, OTHER_STORE). */
  note?: string | null;
}

/** Cada loja tem a própria conexão: o Sanduba nunca mexe no WhatsApp da Sabor da Carne. */
/** Cada loja consulta o WhatsApp dela. */
export const STATUS_FUNCTION = BRAND.id === 'pontox' ? 'sanduba-whatsapp' : 'whatsapp-status';

/** Fala com a Edge Function da loja: a chave da D-API nunca chega ao navegador. */
export async function whatsAppAction<T>(action: 'status' | 'test' | 'connect' | 'logout' | 'send' | 'simulate', extra?: { phone?: string; text?: string; history?: { direction: string; body: string }[]; line?: 1 | 2; create?: boolean }): Promise<T> {
  const { data, error } = await supabase.functions.invoke(STATUS_FUNCTION, { body: { action, ...extra } });
  if (error) throw new Error(error.message);
  if (data?.error && action !== 'status') throw new Error(data.error);
  return data as T;
}

/** Situação da conexão, atualizada sozinha. status null = ainda não sabemos (ou demonstração). */
export function useWhatsAppStatus(enabled: boolean, intervalMs = 60000) {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const active = enabled && isSupabaseConfigured;

  const refresh = useCallback(async () => {
    if (!active) return;
    try {
      setStatus(await whatsAppAction<WhatsAppStatus>('status'));
    } catch (err) {
      setStatus({ connected: false, state: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  }, [active]);

  useEffect(() => {
    void refresh();
    if (!active) return;
    const id = window.setInterval(() => void refresh(), intervalMs);
    return () => window.clearInterval(id);
  }, [active, intervalMs, refresh]);

  return { status, refresh };
}
