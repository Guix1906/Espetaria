import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../../types/domain';

/** Abrir o turno com muitos itens zerados não pode disparar um pedido por produto: em 26/12/2026 isso deu 75 deadlocks. */

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  updates: [] as { table: string; values: { available: boolean }; ids: string[] }[],
  running: 0,
  maxRunning: 0,
  failures: 0,
}));

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: true,
  DB_SCHEMA: 'public',
  supabase: {
    rpc: db.rpc,
    from: (table: string) => ({
      update: (values: { available: boolean }) => ({
        in: async (_column: string, ids: string[]) => {
          db.running += 1;
          db.maxRunning = Math.max(db.maxRunning, db.running);
          await new Promise((resolve) => setTimeout(resolve, 5));
          db.running -= 1;
          if (db.failures > 0) { db.failures -= 1; return { error: { message: 'deadlock detected', code: '40P01' } }; }
          db.updates.push({ table, values, ids });
          return { error: null };
        },
      }),
    }),
  },
}));
const hydrateAll = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../lib/syncService', () => ({ syncService: { hydrateAll } }));
vi.mock('../../lib/realtime', () => ({ realtimeService: { broadcastExhaustion: vi.fn() } }));

const { useShiftStore } = await import('../useShiftStore');
const { useStockStore } = await import('../useStockStore');

const product = (id: string, name: string): Product => ({
  id, name, category_id: 'c', description: null, price: 10, image_url: null, active: true, available: true, sector: 'GRILL', type: 'ESPETO',
  tracks_stock: true, is_cubas: false, portions_per_cuba: 1, allows_doneness: false, allows_notes: true, display_order: 1, created_at: '', updated_at: '',
});
const names = Array.from({ length: 11 }, (_, i) => `Espeto ${i + 1}`);
const catalog = () => [product('arroz', 'Arroz'), ...names.flatMap((n, i) => [product(`e${i}`, n), product(`c${i}`, `${n} com acompanhamento`)])];

describe('Abertura do turno sem travar o banco', () => {
  beforeEach(() => {
    db.rpc.mockReset().mockResolvedValue({ data: 'turno-1', error: null });
    db.updates = []; db.maxRunning = 0; db.failures = 0;
    hydrateAll.mockClear();
    useStockStore.setState({ products: catalog(), dailyPrepStock: [], stockMovements: [] });
    useShiftStore.setState({ currentShift: null, shiftsHistory: [] });
  });

  it('todos os espetos zerados: um só pedido de abertura e uma só gravação de falta', async () => {
    const off = names.flatMap((_, i) => [`e${i}`, `c${i}`]);
    useShiftStore.getState().openShift('Noite', '', 50, [{ productId: 'arroz', quantity: 130 }], 'u1', off);
    await vi.waitFor(() => expect(hydrateAll).toHaveBeenCalled());
    expect(db.rpc.mock.calls.map((c) => c[0])).toEqual(['open_shift']);
    expect(db.updates).toEqual([{ table: 'products', values: { available: false }, ids: off }]);
  });

  it('espeto contado libera o combo dele, uma gravação depois da outra', async () => {
    const off = names.flatMap((_, i) => (i === 0 ? [] : [`e${i}`, `c${i}`]));
    useShiftStore.getState().openShift('Noite', '', 50, [{ productId: 'arroz', quantity: 130 }, { productId: 'e0', quantity: 30 }], 'u1', off);
    await vi.waitFor(() => expect(hydrateAll).toHaveBeenCalled());
    expect(db.updates.map((u) => [u.values.available, u.ids])).toEqual([[false, off], [true, ['c0']]]);
    expect(db.maxRunning).toBe(1);
  });

  it('se o banco falhar uma vez, repete sozinho', async () => {
    db.failures = 1;
    useShiftStore.getState().openShift('Noite', '', 50, [{ productId: 'arroz', quantity: 130 }], 'u1', ['e0', 'c0']);
    await vi.waitFor(() => expect(hydrateAll).toHaveBeenCalled(), { timeout: 3000 });
    expect(db.updates).toHaveLength(1);
  });

  it('turno recusado pelo banco não mexe no cardápio', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Já existe um turno aberto' } });
    useShiftStore.getState().openShift('Noite', '', 50, [{ productId: 'arroz', quantity: 130 }], 'u1', ['e0']);
    await vi.waitFor(() => expect(hydrateAll).toHaveBeenCalled());
    expect(db.updates).toEqual([]);
  });
});
