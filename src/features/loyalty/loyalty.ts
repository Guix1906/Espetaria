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
 *  - Cliente novo ganha as metas de `rewards` (5, 10, 20) só no 1º cartão. Cliente antigo (está em `loyalty_start`)
 *    e qualquer um do 2º cartão em diante seguem `returning_rewards` (10, 20).
 *  - Quem veio do Anota AI começa do progresso de lá (`loyalty_start`, 016). As metas que ficaram para trás
 *    (5ª, 10ª) não dão prêmio de novo, e os prêmios já ganhos lá ficam guardados à parte (volta 0).
 *  - Cashback (014, regras do Anota AI) liga separado do cartão: % dos produtos do pedido pago online e
 *    concluído, gravado no pedido (`cashback_earned`). O saldo vale `cashback_days` dias e cada pedido
 *    que gera cashback renova o prazo do saldo inteiro. A mesma conta está no banco (`cashback_state`).
 */

export interface LoyaltyReward { at: number; label: string }

export interface LoyaltyConfig {
  /** Cartão de compras (metas e prêmios). */
  enabled: boolean;
  cashback_enabled: boolean;
  /** Só pedido pago online gera cashback (usar pode em qualquer forma de pagamento). */
  cashback_online_only: boolean;
  cashback_pct: number;
  cashback_days: number;
  cashback_min_use: number;
  min_order: number;
  count_pickup: boolean;
  double_weekdays: number[];
  cycle: number;
  /** 1º cartão de cliente novo. */
  rewards: LoyaltyReward[];
  /** Cliente antigo e, para todos, do 2º cartão em diante. */
  returning_rewards: LoyaltyReward[];
  reward_products: string[];
}

export const DEFAULT_LOYALTY: LoyaltyConfig = {
  enabled: false,
  cashback_enabled: false,
  cashback_online_only: true,
  cashback_pct: 1,
  cashback_days: 15,
  cashback_min_use: 0,
  min_order: 0,
  count_pickup: true,
  double_weekdays: [3, 4],
  cycle: 20,
  rewards: [
    { at: 5, label: 'Batata grátis' },
    { at: 10, label: '30% de desconto em um lanche' },
    { at: 20, label: '50% de desconto em um lanche' },
  ],
  returning_rewards: [
    { at: 10, label: 'Batata de cortesia' },
    { at: 20, label: '50% de desconto em um lanche' },
  ],
  reward_products: [],
};

export const WEEKDAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export function normalizeLoyalty(raw: unknown): LoyaltyConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LoyaltyConfig>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
  const goals = (list: unknown, standard: LoyaltyReward[]) => (Array.isArray(list)
    ? (list as LoyaltyReward[]).filter((x) => x && Number.isInteger(x.at) && x.at > 0 && typeof x.label === 'string').map((x) => ({ at: x.at, label: x.label }))
    : [...standard]).sort((a, b) => a.at - b.at);
  const rewards = goals(r.rewards, DEFAULT_LOYALTY.rewards);
  const returning = goals(r.returning_rewards, DEFAULT_LOYALTY.returning_rewards);
  const cycle = Math.max(1, Math.round(num(r.cycle, DEFAULT_LOYALTY.cycle)), ...[...rewards, ...returning].map((x) => x.at));
  return {
    enabled: r.enabled === true,
    cashback_enabled: r.cashback_enabled === true,
    cashback_online_only: r.cashback_online_only !== false,
    cashback_pct: num(r.cashback_pct, DEFAULT_LOYALTY.cashback_pct),
    cashback_days: Math.max(1, Math.round(num(r.cashback_days, DEFAULT_LOYALTY.cashback_days))),
    cashback_min_use: num(r.cashback_min_use, DEFAULT_LOYALTY.cashback_min_use),
    min_order: num(r.min_order, DEFAULT_LOYALTY.min_order),
    count_pickup: r.count_pickup !== false,
    double_weekdays: Array.isArray(r.double_weekdays) ? r.double_weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : DEFAULT_LOYALTY.double_weekdays,
    cycle,
    rewards,
    returning_rewards: returning,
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
  /** Cashback que este pedido gerou (gravado no banco ao concluir) e quando foi concluído. */
  cashback?: number;
  /** Saldo usado neste pedido. */
  cashbackUsed?: number;
  doneAt?: string | null;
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
  /** Usado num pedido do cardápio: só volta se o pedido for cancelado. */
  orderId?: string | null;
}

/** Cliente antigo, com o que trouxe do Anota AI: pedidos já feitos no cartão e prêmios ganhos e não usados. */
export interface LoyaltyStart { done: number; rewards: number; name?: string | null; /** Saldo de cashback trazido (018) e quando entrou. */ cashback?: number; cashbackAt?: string }

/** Regra do plano antigo (Sandubeiro Fiel), que vale para os prêmios já ganhos lá. */
export const LEGACY_REWARD = '25% de desconto no Tradicional, Texas, Mega, Costela ou Super Cheddar (prêmio do Anota)';

const DAY_MS = 86_400_000;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Data e dia da semana no horário de Brasília (UTC-3, sem horário de verão). */
export function localDay(iso: string): { key: string; weekday: number } {
  const d = new Date(new Date(iso).getTime() - 3 * 3_600_000);
  return { key: d.toISOString().slice(0, 10), weekday: d.getUTCDay() };
}

export interface CashbackLedger { earned: number; used: number; expired: number; balance: number; expiresAt: string | null }

/** Saldo de cashback: entradas (pedidos concluídos) e usos em ordem; cada entrada renova o prazo do saldo todo. */
export function cashbackLedger(orders: LoyaltyOrder[], uses: LoyaltyUse[], days: number, now = new Date(), start: { at: string; amount: number } | null = null): CashbackLedger {
  const events = [
    ...(start ? [{ at: new Date(start.at).getTime(), amount: start.amount }] : []),
    ...orders.filter((o) => o.status === 'DELIVERED' && Number(o.cashback) > 0).map((o) => ({ at: new Date(o.doneAt ?? o.at).getTime(), amount: Number(o.cashback) })),
    ...uses.filter((u) => u.kind === 'CASHBACK').map((u) => ({ at: new Date(u.at).getTime(), amount: -(Number(u.amount) || 0) })),
  ].sort((a, b) => a.at - b.at || b.amount - a.amount);
  let balance = 0, earned = 0, used = 0, expired = 0, expiresAt: number | null = null;
  const expire = (at: number) => { if (expiresAt !== null && at >= expiresAt) { expired = round2(expired + balance); balance = 0; } };
  for (const e of events) {
    expire(e.at);
    if (e.amount > 0) { earned = round2(earned + e.amount); expiresAt = e.at + days * DAY_MS; } else used = round2(used - e.amount);
    balance = Math.max(0, round2(balance + e.amount));
  }
  expire(now.getTime());
  return { earned, used, expired, balance, expiresAt: balance > 0 && expiresAt !== null ? new Date(expiresAt).toISOString() : null };
}

/** Quanto do saldo entra neste pedido: tudo, mas sobra no mínimo R$ 1,00 de produtos a pagar (igual ao banco). */
export function cashbackForOrder(balance: number, subtotal: number, minUse = 0): number {
  if (balance <= 0 || balance < minUse) return 0;
  return round2(Math.min(balance, Math.max(0, subtotal - 1)));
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
  returning: boolean;       // cliente antigo (veio do Anota)
  goals: LoyaltyReward[];   // metas da volta atual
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

/** Metas de um cartão: as de boas-vindas valem só no 1º cartão de quem é cliente novo. */
export const goalsFor = (cfg: LoyaltyConfig, cycleNo: number, returning: boolean) => (returning || cycleNo > 1 ? cfg.returning_rewards : cfg.rewards);

export function buildCard(phone: string, orders: LoyaltyOrder[], uses: LoyaltyUse[], cfg: LoyaltyConfig, now = new Date(), start: LoyaltyStart | null = null): LoyaltyCard {
  const valid = orders.filter((o) => orderCounts(o, cfg)).sort((a, b) => a.at.localeCompare(b.at));
  const name = [...orders].sort((a, b) => b.at.localeCompare(a.at)).find((o) => o.customerName)?.customerName ?? start?.name ?? '';

  // Selos: 1 por dia (2 em dia de dobro)
  const days = new Map<string, number>();
  for (const o of valid) {
    const { key, weekday } = localDay(o.at);
    if (!days.has(key)) days.set(key, cfg.double_weekdays.includes(weekday) ? 2 : 1);
  }
  const startDone = start?.done ?? 0;
  const purchases = startDone + [...days.values()].reduce((s, v) => s + v, 0);
  const cycle = cfg.cycle;
  const cycleNo = Math.floor(purchases / cycle) + 1;
  const inCycle = purchases % cycle;

  const rewardUses = uses.filter((u) => u.kind === 'REWARD');
  const rewards: EarnedReward[] = [];
  for (let i = 1; i <= (start?.rewards ?? 0); i += 1) {
    const use = rewardUses.find((u) => u.cycle_no === 0 && u.reward_at === i);
    rewards.push({ at: i, label: LEGACY_REWARD, cycleNo: 0, used: Boolean(use), useId: use?.id });
  }
  for (let c = 1; c <= cycleNo; c += 1) {
    const reached = c < cycleNo ? cycle : inCycle;
    for (const r of goalsFor(cfg, c, Boolean(start))) {
      if (r.at > reached || (c === 1 && r.at <= startDone)) continue;
      const use = rewardUses.find((u) => u.cycle_no === c && u.reward_at === r.at);
      rewards.push({ at: r.at, label: r.label, cycleNo: c, used: Boolean(use), useId: use?.id });
    }
  }
  const goals = goalsFor(cfg, cycleNo, Boolean(start));
  const nextReward = goals.find((r) => r.at > inCycle) ?? null;
  const next = nextReward ? { at: nextReward.at, label: nextReward.label, missing: nextReward.at - inCycle } : null;

  const cash = cashbackLedger(orders, uses, cfg.cashback_days, now, start?.cashback && start.cashbackAt ? { at: start.cashbackAt, amount: start.cashback } : null);

  return {
    phone, name, purchases, orders: valid.length, cycleNo, inCycle, returning: Boolean(start), goals, next, rewards,
    available: rewards.filter((r) => !r.used),
    cashbackEarned: cash.earned, cashbackUsed: cash.used, cashbackExpired: cash.expired, cashbackBalance: cash.balance,
    nextExpiry: cash.expiresAt ? { date: cash.expiresAt, amount: cash.balance } : null,
    lastOrderAt: valid.at(-1)?.at ?? null,
    spent: round2(valid.reduce((s, o) => s + Number(o.subtotal), 0)),
  };
}

/** Todos os clientes, a partir dos pedidos com WhatsApp. */
export function buildCards(orders: LoyaltyOrder[], uses: (LoyaltyUse & { phone: string })[], cfg: LoyaltyConfig, now = new Date(), starts: (LoyaltyStart & { phone: string })[] = []): LoyaltyCard[] {
  const byPhone = new Map<string, LoyaltyOrder[]>();
  for (const o of orders) {
    const p = normalizePhone(o.phone);
    if (p.length < 10) continue;
    const list = byPhone.get(p) ?? [];
    list.push(o);
    byPhone.set(p, list);
  }
  const startOf = new Map(starts.map((s) => [s.phone, s]));
  // Antigo com o cartão zerado só aparece depois de comprar de novo
  for (const s of starts) if ((s.done > 0 || s.rewards > 0 || (s.cashback ?? 0) > 0) && !byPhone.has(s.phone)) byPhone.set(s.phone, []);
  // Agrupado uma vez: são milhares de clientes
  const usesOf = new Map<string, LoyaltyUse[]>();
  for (const u of uses) { const p = normalizePhone(u.phone); usesOf.set(p, [...(usesOf.get(p) ?? []), u]); }
  return [...byPhone.entries()]
    .map(([phone, list]) => buildCard(phone, list, usesOf.get(phone) ?? [], cfg, now, startOf.get(phone)))
    .filter((c) => c.purchases > 0 || c.rewards.length > 0 || c.cashbackBalance > 0)
    .sort((a, b) => (b.lastOrderAt ?? '').localeCompare(a.lastOrderAt ?? ''));
}

export function daysSince(iso: string | null, now = new Date()): number | null {
  return iso ? Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS) : null;
}

/** Frase curta para o cliente (cardápio). */
export function progressText(card: LoyaltyCard, cfg: LoyaltyConfig): string {
  const parts: string[] = [];
  if (card.available.length) parts.push(`Você tem ${card.available.length === 1 ? 'um prêmio' : `${card.available.length} prêmios`}: ${[...new Set(card.available.map((r) => r.label.toLowerCase()))].join(', ')}. Peça para usar no próximo pedido.`);
  if (card.next) parts.push(`${card.next.missing === 1 ? 'Falta 1 compra' : `Faltam ${card.next.missing} compras`} para: ${card.next.label.toLowerCase()}.`);
  if (cfg.double_weekdays.length) parts.push(`${cfg.double_weekdays.map((d) => WEEKDAY_NAMES[d]?.toLowerCase()).join(' e ')} a compra vale em dobro.`.replace(/^./, (c) => c.toUpperCase()));
  return parts.join(' ');
}
