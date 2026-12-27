/**
 * Clientes do Sanduba do Del (pontox): base do sistema antigo + pedidos do sistema novo,
 * juntos pelo WhatsApp. Tudo puro e testado (__tests__/customers.test.ts).
 */
import { normalizePhone, type LoyaltyCard, type LoyaltyOrder } from '../loyalty/loyalty';

export type CustomerGroup = 'ACTIVE' | 'INACTIVE' | 'POTENTIAL';
export const ACTIVE_DAYS = 30;

export interface CustomerRecord {
  id: string;
  phone: string | null;
  name: string;
  whatsapp: string | null;
  legacy_orders: number;
  legacy_last_order_on: string | null; // AAAA-MM-DD
}

export interface CustomerRow {
  key: string;
  phone: string;
  whatsapp: string;
  name: string;
  legacyOrders: number;
  newOrders: number;
  orders: number;
  lastAt: string | null;
  days: number | null;
  group: CustomerGroup;
  card: LoyaltyCard | null;
  /** Comprou no sistema antigo e os pontos de lá ainda não foram importados. */
  pointsPending: boolean;
}

/** Pedido que vale como compra do cliente (o que falta pagar online ou foi cancelado não vale). */
const isPurchase = (o: LoyaltyOrder) => o.status !== 'CANCELLED' && o.status !== 'AWAITING_PAYMENT';

export function buildCustomers(records: CustomerRecord[], orders: LoyaltyOrder[], cards: LoyaltyCard[], now = new Date(), pointsImported = false): CustomerRow[] {
  const byPhone = new Map<string, { count: number; lastAt: string; name: string }>();
  for (const o of orders) {
    const phone = normalizePhone(o.phone);
    if (phone.length < 10 || !isPurchase(o)) continue;
    const cur = byPhone.get(phone);
    const newer = !cur || o.at > cur.lastAt;
    byPhone.set(phone, { count: (cur?.count ?? 0) + 1, lastAt: newer ? o.at : cur.lastAt, name: (newer && o.customerName) || cur?.name || '' });
  }
  const cardOf = new Map(cards.map((c) => [c.phone, c]));

  const make = (key: string, phone: string, rec: CustomerRecord | null): CustomerRow => {
    const bought = byPhone.get(phone);
    const legacyOrders = rec?.legacy_orders ?? 0;
    const total = legacyOrders + (bought?.count ?? 0);
    // Data antiga sem hora: meio-dia em Brasília, para não cair no dia anterior
    const lastAt = bought?.lastAt ?? (rec?.legacy_last_order_on ? `${rec.legacy_last_order_on}T15:00:00.000Z` : null);
    const days = lastAt ? Math.max(0, Math.floor((now.getTime() - new Date(lastAt).getTime()) / 86_400_000)) : null;
    return {
      key, phone, whatsapp: normalizePhone(rec?.whatsapp) || phone, name: rec?.name || bought?.name || '',
      legacyOrders, newOrders: bought?.count ?? 0, orders: total, lastAt, days,
      group: total === 0 ? 'POTENTIAL' : days !== null && days <= ACTIVE_DAYS ? 'ACTIVE' : 'INACTIVE',
      card: cardOf.get(phone) ?? null,
      pointsPending: legacyOrders > 0 && !pointsImported,
    };
  };

  const known = new Set<string>();
  const rows = records.map((r) => {
    const phone = normalizePhone(r.phone);
    if (phone) known.add(phone);
    return make(r.id, phone, r);
  });
  for (const phone of byPhone.keys()) if (!known.has(phone)) rows.push(make(phone, phone, null));
  return rows;
}

export type CustomerFilter = 'ALL' | CustomerGroup | 'AWAY60' | 'AWAY90' | 'AWAY180';
export type CustomerSort = 'RECENT' | 'ORDERS' | 'NAME';

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterCustomers(rows: CustomerRow[], filter: CustomerFilter, search: string, sort: CustomerSort): CustomerRow[] {
  const q = plain(search.trim());
  const digits = q.replace(/\D/g, '');
  const away = filter.startsWith('AWAY') ? Number(filter.slice(4)) : null;
  return rows
    .filter((r) => {
      if (away !== null) { if (r.orders === 0 || r.days === null || r.days < away) return false; }
      else if (filter !== 'ALL' && r.group !== filter) return false;
      return !q || plain(r.name).includes(q) || (digits.length > 2 && r.phone.includes(digits));
    })
    .sort((a, b) => (sort === 'ORDERS' ? b.orders - a.orders : sort === 'RECENT' ? (b.lastAt ?? '').localeCompare(a.lastAt ?? '') : 0) || a.name.localeCompare(b.name, 'pt-BR'));
}

/** Ranking dos ativos por número de pedidos (sistema antigo + novo); empate: quem comprou por último. */
export function topActive(rows: CustomerRow[], size = 10): CustomerRow[] {
  return rows.filter((r) => r.group === 'ACTIVE')
    .sort((a, b) => b.orders - a.orders || (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || a.name.localeCompare(b.name, 'pt-BR'))
    .slice(0, size);
}

/** Nome vem de quem pede pelo cardápio: não deixa a planilha ler como fórmula. */
export const safeCell = (v: string) => (/^[=+\-@\t]/.test(v) ? `'${v}` : v);
