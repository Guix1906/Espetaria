import { useEffect, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { buildCard, normalizeLoyalty, normalizePhone, progressText, type LoyaltyOrder, type LoyaltyUse } from './loyalty';

interface CardResponse {
  enabled: boolean;
  cashback?: { enabled: boolean; balance: number; expires_at: string | null; pct: number; days: number; min_use: number; online_only: boolean };
  config?: unknown;
  start?: { done: number; rewards: number } | null;
  orders?: { at: string; subtotal: number; type: string; status: string; paid: boolean }[];
  uses?: { id: string; kind: 'REWARD' | 'CASHBACK'; reward_at: number | null; cycle_no: number | null; amount: number; at: string }[];
}

export interface CashbackView { enabled: boolean; balance: number; expiresAt: string | null; pct: number; days: number; minUse: number; onlineOnly: boolean }
interface CardView { nextIsLast: boolean; purchases: number; missing: number; inCycle: number; cycle: number; progress: string; text: string }

interface LoyaltyInfo { card: CardView | null; cashback: CashbackView | null }
const NOTHING: LoyaltyInfo = { card: null, cashback: null };

/**
 * Cartão de compras e cashback de um WhatsApp (só Sanduba). null = desligado, número incompleto ou ainda buscando.
 * `countOpenOrders`: já conta o pedido que acabou de ser feito (o cliente vê "6 de 20" ao finalizar).
 */
export function useLoyalty(phone: string, countOpenOrders = false): LoyaltyInfo {
  const digits = normalizePhone(phone);
  const [view, setView] = useState<LoyaltyInfo>(NOTHING);

  useEffect(() => {
    setView(NOTHING);
    if (BRAND.id !== 'pontox' || !isSupabaseConfigured || digits.length < 10) return;
    let alive = true;
    const timer = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc('get_loyalty_card', { p_phone: digits });
      const res = data as CardResponse | null;
      if (!alive || error || !res) return;
      const c = res.cashback;
      const cashback = c && (c.enabled || Number(c.balance) > 0)
        ? { enabled: c.enabled, balance: Number(c.balance), expiresAt: c.expires_at, pct: Number(c.pct), days: Number(c.days), minUse: Number(c.min_use), onlineOnly: c.online_only }
        : null;
      if (!res.enabled || !res.config) { setView({ card: null, cashback }); return; }
      const cfg = normalizeLoyalty(res.config);
      const orders: LoyaltyOrder[] = (res.orders ?? []).map((o) => ({ ...o, subtotal: Number(o.subtotal), paid: o.paid || (countOpenOrders && o.status !== 'AWAITING_PAYMENT') }));
      const uses: LoyaltyUse[] = (res.uses ?? []).map((u) => ({ ...u, amount: Number(u.amount) }));
      const card = buildCard(digits, orders, uses, cfg, new Date(), res.start ?? null);
      const progress = progressText(card, cfg);
      setView({ cashback, card: { nextIsLast: card.next?.at === cfg.cycle, purchases: card.purchases, missing: cfg.cycle - card.inCycle, inCycle: card.inCycle, cycle: cfg.cycle, progress, text: card.purchases === 0 && !card.available.length
        ? `Programa de fidelidade: a cada compra você junta pontos no cartão. Com ${card.next?.at ?? cfg.cycle} compras: ${(card.next?.label ?? '').toLowerCase()}.`
        : `Seu cartão fidelidade: ${card.inCycle} de ${cfg.cycle}. ${progress}` } });
    }, 500);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [digits, countOpenOrders]);

  return view;
}

export const useLoyaltyCard = (phone: string, countOpenOrders = false): CardView | null => useLoyalty(phone, countOpenOrders).card;

/** Cardápio do Sanduba: mostra o cartão fidelidade de quem digitou o WhatsApp. */
export function LoyaltyNotice({ phone }: { phone: string }) {
  const card = useLoyaltyCard(phone);
  if (!card) return null;
  return <p role="status" className="mt-2 rounded-md bg-brand-50 px-3 py-2.5 text-[14px] text-brand-800">{card.text}</p>;
}
