import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuExtras, PizzaSize, Product } from '../../../types/domain';

const db = vi.hoisted(() => ({ calls: [] as string[], failOn: '', settings: {} as Record<string, unknown>, allow: true }));
vi.mock('../../../lib/supabase', async (original) => ({
  ...(await original<typeof import('../../../lib/supabase')>()),
  isSupabaseConfigured: true,
  supabase: {
    from: () => ({
      select: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { id: 's1', ...db.settings } }) }) }),
      update: (values: Record<string, unknown>) => ({ eq: () => ({ select: async () => {
        if (!db.allow) return { data: [], error: null };
        db.settings = { ...db.settings, ...values };
        return { data: [{ id: 's1' }], error: null };
      } }) }),
    }),
  },
}));
vi.mock('../../../lib/productSync', () => ({
  productSync: { update: async (id: string, values: { price: number }) => { db.calls.push(`${id}=${values.price}`); return id !== db.failOn; } },
  launchShiftStockRow: async () => true,
}));

import { useSettingsStore } from '../../../stores/useSettingsStore';
import { useStockStore } from '../../../stores/useStockStore';
import { mergeSettingsPrices, oddChanges, parseMenuPrice, reviewPrices, savePrices } from '../menuPrices';

const product = (id: string, name: string, price: number, category_id = 'lanches') => ({ id, name, price, category_id, active: true }) as Product;
const products = [product('texas', 'Texas', 32), product('mega', 'Mega', 36), product('cam', 'Pizza de Camarão', 25, 'premium')];
const sizes: PizzaSize[] = [
  { id: 'fatia', label: 'Fatia', active: true, max_flavors: 1, prices: null },
  { id: 'grande', label: 'Grande', active: true, max_flavors: 2, prices: { premium: 80, cam: 85, outro: 70 } },
];
const extras: MenuExtras = { products: ['texas'], items: [{ id: 'bacon', name: 'Bacon', price: 8, active: true }, { id: 'ovo', name: 'Ovo', price: 2, active: true }] };
const menu = { products, sizes, extras };

describe('Preços do cardápio', () => {
  beforeEach(() => {
    Object.assign(db, { calls: [], failOn: '', allow: true, settings: { pizza_sizes: sizes, menu_extras: extras } });
    useStockStore.setState({ products });
    useSettingsStore.setState({ loadRemoteSettings: async () => undefined });
  });

  it('lê o valor do jeito que a pessoa digita e não adivinha o que está errado', () => {
    expect(['22', '22,5', '22.90', 'R$ 22,00', '1.055,00', '1.200', '22,', ''].map(parseMenuPrice)).toEqual([22, 22.5, 22.9, 22, 1055, 1200, 22, 0]);
    for (const text of ['abc', '22.09.99', '22,999', '-5', '1,2,3']) expect(parseMenuPrice(text)).toBeNaN();
  });

  it('separa o que mudou do que não dá para salvar', () => {
    const { changes, invalid } = reviewPrices({ 'p:texas': '34', 'p:mega': '36,00', 'p:cam': '', 'z:grande:cam': '', 'e:bacon': '9', 'e:ovo': 'x', 'p:sumiu': '10' }, menu);
    expect(changes.map((c) => [c.key, c.from, c.to])).toEqual([['p:texas', 32, 34], ['z:grande:cam', 85, 0], ['e:bacon', 8, 9]]);
    expect(invalid).toEqual(['Pizza de Camarão', 'Ovo']);
  });

  it('avisa quando a vírgula foi esquecida', () => {
    const { changes } = reviewPrices({ 'p:texas': '3200', 'p:mega': '40', 'e:bacon': '2' }, menu);
    expect(oddChanges(changes).map((c) => c.key)).toEqual(['p:texas', 'e:bacon']);
  });

  it('muda só o sabor e o adicional pedidos; o resto fica igual', () => {
    const merged = mergeSettingsPrices(reviewPrices({ 'z:grande:cam': '90', 'e:ovo': '3' }, menu).changes, sizes, extras);
    expect(merged.pizza_sizes![1]!.prices).toEqual({ premium: 80, cam: 90, outro: 70 });
    expect(merged.pizza_sizes![0]).toBe(sizes[0]);
    expect(merged.menu_extras).toEqual({ products: ['texas'], items: [{ ...extras.items[0] }, { ...extras.items[1], price: 3 }] });
  });

  it('grava em cima do que está no banco, sem apagar o que outra pessoa mudou', async () => {
    db.settings.pizza_sizes = [sizes[0], { ...sizes[1], prices: { ...sizes[1]!.prices, outro: 75 } }];
    const { changes } = reviewPrices({ 'p:texas': '34', 'z:grande:cam': '90' }, menu);
    expect(await savePrices(changes)).toEqual(['p:texas', 'z:grande:cam']);
    expect((db.settings.pizza_sizes as PizzaSize[])[1]!.prices).toEqual({ premium: 80, cam: 90, outro: 75 });
    expect(useStockStore.getState().products.find((p) => p.id === 'texas')!.price).toBe(34);
  });

  it('para na primeira falha e diz só o que foi salvo de verdade', async () => {
    db.failOn = 'mega';
    const { changes } = reviewPrices({ 'p:texas': '34', 'p:mega': '38', 'p:cam': '26', 'e:ovo': '3' }, menu);
    expect(await savePrices(changes)).toEqual(['p:texas']);
    expect(db.calls).toEqual(['texas=34', 'mega=38']);
  });

  it('sem permissão nas configurações, pizza e adicional não aparecem como salvos', async () => {
    db.allow = false;
    expect(await savePrices(reviewPrices({ 'p:texas': '34', 'e:ovo': '3' }, menu).changes)).toEqual(['p:texas']);
  });
});
