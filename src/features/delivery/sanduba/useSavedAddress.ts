import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../../lib/supabase';

/** Endereço resumido de quem já pediu ("Rua E••• I•••"): o completo nunca chega ao cardápio, que é público. */
export interface SavedAddress { street: string; neighborhood: string }

export const mobileDigits = (phone: string) => phone.replace(/\D/g, '').replace(/^55(?=\d{11}$)/, '');

/** Lê a resposta do banco; endereço incompleto não serve. */
export function readSavedAddress(data: unknown): SavedAddress | null {
  const row = data as { street?: unknown; neighborhood?: unknown } | null;
  return typeof row?.street === 'string' && row.street && typeof row.neighborhood === 'string' && row.neighborhood
    ? { street: row.street, neighborhood: row.neighborhood } : null;
}

/** Endereço guardado do WhatsApp digitado; null enquanto o número está incompleto, busca ou não tem. */
export function useSavedAddress(phone: string): SavedAddress | null {
  const digits = mobileDigits(phone);
  const [found, setFound] = useState<{ digits: string; address: SavedAddress | null } | null>(null);
  useEffect(() => {
    if (!isSupabaseConfigured || digits.length !== 11) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void supabase.rpc('get_saved_address', { p_phone: digits }).then(({ data, error }) => {
        if (alive) setFound({ digits, address: error ? null : readSavedAddress(data) });
      }, () => undefined);
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [digits]);
  return found?.digits === digits ? found.address : null;
}
