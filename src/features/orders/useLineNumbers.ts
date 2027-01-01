import { useEffect, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

/** Final de cada número de WhatsApp do Sanduba ("3828", "7583"), para dizer por qual deles o aviso saiu. Quem não pode ler recebe vazio. */
export function useLineNumbers(): Record<number, string> {
  const [numbers, setNumbers] = useState<Record<number, string>>({});
  useEffect(() => {
    if (BRAND.id !== 'pontox' || !isSupabaseConfigured) return undefined;
    let alive = true;
    const load = async () => {
      const { data } = await supabase.from('whatsapp_lines').select('line, number');
      if (alive && data) setNumbers(Object.fromEntries(data.filter((l) => l.number).map((l) => [l.line, String(l.number).slice(-4)])));
    };
    void load().catch(() => undefined);
    // Trocaram o celular de um dos números com a tela aberta
    const timer = window.setInterval(() => void load().catch(() => undefined), 10 * 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  return numbers;
}
