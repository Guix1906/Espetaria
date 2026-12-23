/** Tela Cashback do Sanduba do Del: histórico trazido do Anota (018) + o que aconteceu no sistema novo. Puro e testado. */
import { cashbackLedger, normalizePhone, type LoyaltyOrder, type LoyaltyUse } from './loyalty';

/** Linha do relatório do Anota (90 dias). `balance` é o saldo que o cliente trouxe. */
export interface CashbackStart {
  phone: string;
  name: string | null;
  earned: number;
  redeemed: number;
  balance: number;
  orders: number;
  redeemed_orders: number;
  imported_at: string;
}

export interface CashbackRow {
  phone: string;
  name: string;
  earned: number;
  redeemed: number;
  balance: number;
  orders: number;
  redeemedOrders: number;
  expiresAt: string | null;
}

const cents = (v: number) => Math.round(v * 100) / 100;

export function buildCashback(starts: CashbackStart[], orders: LoyaltyOrder[], uses: (LoyaltyUse & { phone: string })[], days: number, now = new Date()): CashbackRow[] {
  const people = new Map<string, { start?: CashbackStart; orders: LoyaltyOrder[]; uses: LoyaltyUse[] }>();
  const of = (raw: string | null | undefined) => {
    const phone = normalizePhone(raw);
    const cur = people.get(phone) ?? { orders: [], uses: [] };
    if (phone.length >= 10) people.set(phone, cur);
    return cur;
  };
  for (const s of starts) of(s.phone).start = s;
  for (const o of orders) if (o.status === 'DELIVERED' && (Number(o.cashback) > 0 || Number(o.cashbackUsed) > 0)) of(o.phone).orders.push(o);
  for (const u of uses) if (u.kind === 'CASHBACK') of(u.phone).uses.push(u);

  return [...people.entries()].map(([phone, p]) => {
    const s = p.start;
    const ledger = cashbackLedger(p.orders, p.uses, days, now, s && s.balance > 0 ? { at: s.imported_at, amount: s.balance } : null);
    const newest = [...p.orders].sort((a, b) => b.at.localeCompare(a.at)).find((o) => o.customerName);
    return {
      phone,
      name: s?.name || newest?.customerName || '',
      earned: cents((s?.earned ?? 0) + p.orders.reduce((t, o) => t + (Number(o.cashback) || 0), 0)),
      redeemed: cents((s?.redeemed ?? 0) + ledger.used),
      balance: ledger.balance,
      orders: (s?.orders ?? 0) + p.orders.length,
      redeemedOrders: (s?.redeemed_orders ?? 0) + p.uses.length,
      expiresAt: ledger.expiresAt,
    };
  });
}

export type CashbackFilter = 'ALL' | 'BALANCE' | 'REDEEMED';
export type CashbackSort = 'balance' | 'earned' | 'redeemed' | 'orders' | 'name';

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterCashback(rows: CashbackRow[], filter: CashbackFilter, search: string, sort: CashbackSort): CashbackRow[] {
  const q = plain(search.trim());
  const digits = q.replace(/\D/g, '');
  return rows
    .filter((r) => (filter === 'ALL' || (filter === 'BALANCE' ? r.balance > 0 : r.redeemed > 0))
      && (!q || plain(r.name).includes(q) || (digits.length > 2 && r.phone.includes(digits))))
    .sort((a, b) => (sort === 'name' ? 0 : b[sort] - a[sort]) || a.name.localeCompare(b.name, 'pt-BR'));
}
