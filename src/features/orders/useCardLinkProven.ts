import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

// Depois que um pagamento passou, não pergunta mais nesta aba
let proven = !isSupabaseConfigured;

/**
 * "Cartão pelo link" só aparece para a equipe depois do primeiro pagamento com cartão online confirmado pelo
 * Mercado Pago (01/01, combinado com o dono): até então ninguém tinha pago assim. Serve o teste feito no cardápio.
 */
export function useCardLinkProven(): boolean {
  const [ready, setReady] = useState(proven);
  useEffect(() => {
    if (proven) return undefined;
    let alive = true;
    void supabase.from('delivery_orders').select('id').in('payment_method', ['CREDITO', 'DEBITO']).not('pix_provider_id', 'is', null).not('paid_at', 'is', null).limit(1)
      .then(({ data }) => { if (data?.length) { proven = true; if (alive) setReady(true); } });
    return () => { alive = false; };
  }, []);
  return ready;
}
