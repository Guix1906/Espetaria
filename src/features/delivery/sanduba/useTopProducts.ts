import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../../lib/supabase';

/** Ids dos itens mais pedidos nos últimos 30 dias (supabase/pontox/024). Sem vendas suficientes ou sem resposta: lista vazia. */
export function useTopProducts(): string[] {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let alive = true;
    void (async () => {
      try {
        const { data } = await supabase.rpc('get_menu_top_products');
        if (alive && Array.isArray(data)) setIds(data as string[]);
      } catch { /* sem a fileira o cardápio funciona igual */ }
    })();
    return () => { alive = false; };
  }, []);
  return ids;
}
