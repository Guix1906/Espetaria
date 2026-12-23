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

interface CardView { inCycle: number; cycle: number; progress: string; text: string }

/** Cartão fidelidade de um WhatsApp (só Sanduba). null = programa desligado, número incompleto ou ainda buscando. */
export function useLoyaltyCard(phone: string): CardView | null {
  const digits = normalizePhone(phone);
  const [view, setView] = useState<CardView | null>(null);

  useEffect(() => {
    setView(null);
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
      const progress = progressText(card, cfg);
      setView({ inCycle: card.inCycle, cycle: cfg.cycle, progress, text: card.orders === 0
        ? `Programa de fidelidade: a cada compra você junta pontos no cartão e ${cfg.cashback_pct}% de cashback. Na ${cfg.rewards[0]?.at ?? 5}ª compra: ${(cfg.rewards[0]?.label ?? '').toLowerCase()}.`
        : `Seu cartão fidelidade: ${card.inCycle} de ${cfg.cycle}. ${progress}` });
    }, 500);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [digits]);

  return view;
}

/** Cardápio do Sanduba: mostra o cartão fidelidade de quem digitou o WhatsApp. */
export function LoyaltyNotice({ phone }: { phone: string }) {
  const card = useLoyaltyCard(phone);
  if (!card) return null;
  return <p role="status" className="mt-2 rounded-md bg-brand-50 px-3 py-2.5 text-[14px] text-brand-800">{card.text}</p>;
}
