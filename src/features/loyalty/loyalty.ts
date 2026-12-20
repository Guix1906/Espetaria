/**
 * Programa de fidelidade do Sanduba do Del (pontox). Tudo puro e testado
 * (src/features/loyalty/__tests__/loyalty.test.ts).
 *
 * Regras:
 *  - O cliente é o WhatsApp do pedido (só dígitos, sem 55).
 *  - Conta pedido de delivery (e retirada, se ligado) não cancelado que foi entregue ou pago,
 *    com produtos (subtotal) a partir do valor mínimo.
 *  - No máximo 1 compra por dia; em dia de dobro (quarta e quinta) a compra vale 2.
 *  - O cartão tem `cycle` compras (20); as metas (5, 10, 20) dão prêmio uma vez por volta.
 *  - Cashback = % do subtotal de cada pedido válido, vence em `cashback_days` dias; o uso gasta
 *    primeiro o que vence antes.
 */

export interface LoyaltyReward { at: number; label: string }

export interface LoyaltyConfig {
  enabled: boolean;
  cashback_pct: number;
  cashback_days: number;
  cashback_min_use: number;
  min_order: number;
  count_pickup: boolean;
  double_weekdays: number[];
  cycle: number;
  rewards: LoyaltyReward[];
  reward_products: string[];
}

export const DEFAULT_LOYALTY: LoyaltyConfig = {
  enabled: false,
  cashback_pct: 1,
  cashback_days: 60,
  cashback_min_use: 5,
  min_order: 0,
  count_pickup: true,
  double_weekdays: [3, 4],
  cycle: 20,
  rewards: [
    { at: 5, label: 'Batata grátis' },
    { at: 10, label: '30% de desconto em um lanche' },
    { at: 20, label: '50% de desconto em um lanche' },
  ],
  reward_products: [],
};

export const WEEKDAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export function normalizeLoyalty(raw: unknown): LoyaltyConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LoyaltyConfig>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
  const rewards = Array.isArray(r.rewards)
    ? r.rewards.filter((x) => x && Number.isInteger(x.at) && x.at > 0 && typeof x.label === 'string').map((x) => ({ at: x.at, label: x.label }))
    : DEFAULT_LOYALTY.rewards;
  const cycle = Math.max(1, Math.round(num(r.cycle, DEFAULT_LOYALTY.cycle)), ...rewards.map((x) => x.at));
  return {
    enabled: r.enabled === true,
    cashback_pct: num(r.cashback_pct, DEFAULT_LOYALTY.cashback_pct),
    cashback_days: Math.max(1, Math.round(num(r.cashback_days, DEFAULT_LOYALTY.cashback_days))),
    cashback_min_use: num(r.cashback_min_use, DEFAULT_LOYALTY.cashback_min_use),
    min_order: num(r.min_order, DEFAULT_LOYALTY.min_order),
    count_pickup: r.count_pickup !== false,
    double_weekdays: Array.isArray(r.double_weekdays) ? r.double_weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : DEFAULT_LOYALTY.double_weekdays,
    cycle,
    rewards: [...rewards].sort((a, b) => a.at - b.at),
    reward_products: Array.isArray(r.reward_products) ? r.reward_products.filter((x) => typeof x === 'string') : [],
  };
}

/** WhatsApp só com dígitos, sem o 55 do Brasil. */
export function normalizePhone(phone: string | null | undefined): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return /^55\d{10,11}$/.test(digits) ? digits.slice(2) : digits;
}

export interface LoyaltyOrder {
  at: string; // ISO
  subtotal: number;
  type?: string | null; // DELIVERY | PICKUP
  status: string;
  paid?: boolean;
  customerName?: string | null;
  phone?: string | null;
}

export interface LoyaltyUse {
  id: string;
  kind: 'REWARD' | 'CASHBACK';
  reward_at?: number | null;
  cycle_no?: number | null;
  amount?: number | null;
  at: string;
}

const DAY_MS = 86_400_000;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Data e dia da semana no horário de Brasília (UTC-3, sem horário de verão). */
export function localDay(iso: string): { key: string; weekday: number } {
  const d = new Date(new Date(iso).getTime() - 3 * 3_600_000);
  return { key: d.toISOString().slice(0, 10), weekday: d.getUTCDay() };
}

export function orderCounts(order: LoyaltyOrder, cfg: LoyaltyConfig): boolean {
  if (order.status === 'CANCELLED' || order.status === 'AWAITING_PAYMENT') return false;
  if (!(order.status === 'DELIVERED' || order.paid)) return false;
  if (order.type === 'PICKUP' && !cfg.count_pickup) return false;
  return Number(order.subtotal) >= cfg.min_order;
}

export interface EarnedReward { at: number; label: string; cycleNo: number; used: boolean; useId?: string }

export interface LoyaltyCard {
  phone: string;
  name: string;
  purchases: number;        // compras (selos) somadas, já com dobro
  orders: number;           // pedidos que contaram
  cycleNo: number;          // volta atual do cartão (1, 2, ...)
  inCycle: number;          // selos na volta atual (0..cycle-1)
  next: { at: number; label: string; missing: number } | null;
  rewards: EarnedReward[];  // prêmios ganhos (usados ou não)
  available: EarnedReward[];
  cashbackEarned: number;
  cashbackUsed: number;
  cashbackExpired: number;
  cashbackBalance: number;
  nextExpiry: { date: string; amount: number } | null;
  lastOrderAt: string | null;
  spent: number;
}

export function buildCard(phone: string, orders: LoyaltyOrder[], uses: LoyaltyUse[], cfg: LoyaltyConfig, now = new Date()): LoyaltyCard {
  const valid = orders.filter((o) => orderCounts(o, cfg)).sort((a, b) => a.at.localeCompare(b.at));
  const name = [...orders].sort((a, b) => b.at.localeCompare(a.at)).find((o) => o.customerName)?.customerName ?? '';

  // Selos: 1 por dia (2 em dia de dobro)
  const days = new Map<string, number>();
  for (const o of valid) {
    const { key, weekday } = localDay(o.at);
    if (!days.has(key)) days.set(key, cfg.double_weekdays.includes(weekday) ? 2 : 1);
  }
  const purchases = [...days.values()].reduce((s, v) => s + v, 0);
  const cycle = cfg.cycle;
  const cycleNo = Math.floor(purchases / cycle) + 1;
  const inCycle = purchases % cycle;

  const rewardUses = uses.filter((u) => u.kind === 'REWARD');
  const rewards: EarnedReward[] = [];
  for (let c = 1; c <= cycleNo; c += 1) {
    const reached = c < cycleNo ? cycle : inCycle;
    for (const r of cfg.rewards) {
      if (r.at > reached) continue;
      const use = rewardUses.find((u) => u.cycle_no === c && u.reward_at === r.at);
      rewards.push({ at: r.at, label: r.label, cycleNo: c, used: Boolean(use), useId: use?.id });
    }
  }
  const nextReward = cfg.rewards.find((r) => r.at > inCycle) ?? null;
  const next = nextReward ? { at: nextReward.at, label: nextReward.label, missing: nextReward.at - inCycle } : null;

  // Cashback em lotes que vencem; uso gasta o que vence primeiro
  const lots = valid.map((o) => ({
    amount: round2((Number(o.subtotal) * cfg.cashback_pct) / 100),
    earnedAt: new Date(o.at).getTime(),
    expiresAt: new Date(o.at).getTime() + cfg.cashback_days * DAY_MS,
  })).filter((l) => l.amount > 0);
  const cashUses = uses.filter((u) => u.kind === 'CASHBACK').sort((a, b) => a.at.localeCompare(b.at));
  for (const u of cashUses) {
    let left = Number(u.amount) || 0;
    const t = new Date(u.at).getTime();
    for (const l of lots) {
      if (left <= 0) break;
      if (l.earnedAt > t || l.expiresAt <= t || l.amount <= 0) continue;
      const take = Math.min(l.amount, left);
      l.amount = round2(l.amount - take);
      left = round2(left - take);
    }
  }
  const nowMs = now.getTime();
  const cashbackEarned = round2(valid.reduce((s, o) => s + (Number(o.subtotal) * cfg.cashback_pct) / 100, 0));
  const cashbackUsed = round2(cashUses.reduce((s, u) => s + (Number(u.amount) || 0), 0));
  const alive = lots.filter((l) => l.amount > 0 && l.expiresAt > nowMs).sort((a, b) => a.expiresAt - b.expiresAt);
  const cashbackBalance = round2(alive.reduce((s, l) => s + l.amount, 0));
  const cashbackExpired = round2(Math.max(0, cashbackEarned - cashbackUsed - cashbackBalance));
  const first = alive[0];
  const nextExpiry = first ? { date: new Date(first.expiresAt).toISOString(), amount: first.amount } : null;

  return {
    phone, name, purchases, orders: valid.length, cycleNo, inCycle, next, rewards,
    available: rewards.filter((r) => !r.used),
    cashbackEarned, cashbackUsed, cashbackExpired, cashbackBalance, nextExpiry,
    lastOrderAt: valid.at(-1)?.at ?? null,
    spent: round2(valid.reduce((s, o) => s + Number(o.subtotal), 0)),
  };
}

/** Todos os clientes, a partir dos pedidos com WhatsApp. */
export function buildCards(orders: LoyaltyOrder[], uses: (LoyaltyUse & { phone: string })[], cfg: LoyaltyConfig, now = new Date()): LoyaltyCard[] {
  const byPhone = new Map<string, LoyaltyOrder[]>();
  for (const o of orders) {
    const p = normalizePhone(o.phone);
    if (p.length < 10) continue;
    const list = byPhone.get(p) ?? [];
    list.push(o);
    byPhone.set(p, list);
  }
  return [...byPhone.entries()]
    .map(([phone, list]) => buildCard(phone, list, uses.filter((u) => normalizePhone(u.phone) === phone), cfg, now))
    .filter((c) => c.orders > 0)
    .sort((a, b) => (b.lastOrderAt ?? '').localeCompare(a.lastOrderAt ?? ''));
}

export function daysSince(iso: string | null, now = new Date()): number | null {
  return iso ? Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS) : null;
}

/** Frase curta para o cliente (cardápio). */
export function progressText(card: LoyaltyCard, cfg: LoyaltyConfig): string {
  const parts: string[] = [];
  if (card.available.length) parts.push(`Você tem ${card.available.length === 1 ? 'um prêmio' : `${card.available.length} prêmios`}: ${card.available.map((r) => r.label.toLowerCase()).join(', ')}. Peça para usar no próximo pedido.`);
  if (card.next) parts.push(`Faltam ${card.next.missing} ${card.next.missing === 1 ? 'compra' : 'compras'} para: ${card.next.label.toLowerCase()}.`);
  if (card.cashbackBalance > 0) parts.push(`Cashback: R$ ${card.cashbackBalance.toFixed(2).replace('.', ',')}.`);
  if (cfg.double_weekdays.length) parts.push(`${cfg.double_weekdays.map((d) => WEEKDAY_NAMES[d]?.toLowerCase()).join(' e ')} a compra vale em dobro.`.replace(/^./, (c) => c.toUpperCase()));
  return parts.join(' ');
}
