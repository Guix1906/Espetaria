import { useEffect, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { buildCard, normalizeLoyalty, normalizePhone, progressText, type LoyaltyOrder, type LoyaltyUse } from './loyalty';

interface CardResponse {
  enabled: boolean;
  config?: unknown;
  orders?: { at: string; subtotal: number; type: string; status: string; paid: boolean }[];
  uses?: { id: string; kind: 'REWARD' | 'CASHBACK'; reward_at: number | null; cycle_no: number | null; amount: number; at: string }[];
}

/** Cardápio do Sanduba: mostra o cartão fidelidade de quem digitou o WhatsApp. */
export function LoyaltyNotice({ phone }: { phone: string }) {
  const digits = normalizePhone(phone);
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    setText(null);
    if (BRAND.id !== 'pontox' || !isSupabaseConfigured || digits.length < 10) return;
    let alive = true;
    const timer = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc('get_loyalty_card', { p_phone: digits });
      const res = data as CardResponse | null;
      if (!alive || error || !res?.enabled || !res.config) return;
      const cfg = normalizeLoyalty(res.config);
      const orders: LoyaltyOrder[] = (res.orders ?? []).map((o) => ({ ...o, subtotal: Number(o.subtotal) }));
      const uses: LoyaltyUse[] = (res.uses ?? []).map((u) => ({ ...u, amount: Number(u.amount) }));
      const card = buildCard(digits, orders, uses, cfg);
      setText(card.orders === 0
        ? `Programa de fidelidade: a cada compra você junta pontos no cartão e ${cfg.cashback_pct}% de cashback. Na ${cfg.rewards[0]?.at ?? 5}ª compra: ${(cfg.rewards[0]?.label ?? '').toLowerCase()}.`
        : `Seu cartão fidelidade: ${card.inCycle} de ${cfg.cycle}. ${progressText(card, cfg)}`);
    }, 500);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [digits]);

  if (!text) return null;
  return <p role="status" className="mt-2 rounded-md bg-brand-50 px-3 py-2.5 text-[14px] text-brand-800">{text}</p>;
}
