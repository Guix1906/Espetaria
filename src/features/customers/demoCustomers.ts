/** Clientes FICTÍCIOS, só para a demonstração sem banco. */
import { DEFAULT_LOYALTY, type LoyaltyOrder } from '../loyalty/loyalty';
import type { CustomerRecord } from './customers';

const NAMES = ['Ana Exemplo', 'Bruno Exemplo', 'Carla Exemplo', 'Diego Exemplo', 'Elisa Exemplo', 'Fábio Exemplo de Nome Bem Comprido da Silva'];
const DAY = 86_400_000;

export function demoCustomers() {
  const now = Date.now();
  const records: CustomerRecord[] = Array.from({ length: 60 }, (_, i) => {
    const bought = i % 6 !== 5;
    return {
      id: `demo-${i}`, name: NAMES[i % NAMES.length]!, phone: i === 7 ? null : `9990000${String(i).padStart(4, '0')}`, whatsapp: null,
      legacy_orders: bought ? (i * 7) % 45 + 1 : 0,
      legacy_last_order_on: bought ? new Date(now - ((i * 11) % 300) * DAY).toISOString().slice(0, 10) : null,
    };
  });
  const orders: LoyaltyOrder[] = Array.from({ length: 6 }, (_, i) => ({
    phone: '99900000001', customerName: 'Bruno Exemplo', at: new Date(now - (i + 1) * DAY).toISOString(), subtotal: 120, status: 'DELIVERED', type: i % 2 ? 'PICKUP' : 'DELIVERY',
  }));
  const starts = records.filter((r) => r.phone && r.legacy_orders > 0).map((r, i) => ({ phone: r.phone!, name: r.name, done: r.legacy_orders % 20, rewards: i % 9 === 0 ? 1 + (i % 2) : 0 }));
  const cash = records.filter((r) => r.phone && r.legacy_orders > 0).slice(0, 20).map((r, i) => ({ phone: r.phone!, name: r.name, earned: 1 + i * 0.7, redeemed: i % 3 ? 0 : i * 0.4, balance: i % 2 ? 0 : 0.5 + i * 0.2, orders: 1 + i, redeemed_orders: i % 3 ? 0 : i, imported_at: new Date(now - 2 * DAY).toISOString() }));
  return { records, orders, starts, cash, uses: [], config: { ...DEFAULT_LOYALTY, enabled: true } };
}
