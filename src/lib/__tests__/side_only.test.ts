import { beforeEach, describe, expect, it, vi } from 'vitest';

const brand = vi.hoisted(() => ({ id: 'pontox' }));
vi.mock('../brand', async (original) => {
  const mod = await original<typeof import('../brand')>();
  return { ...mod, BRAND: new Proxy(mod.BRAND, { get: (target, key) => (key === 'id' ? brand.id : Reflect.get(target, key)) }) };
});

const { hasDish, isDishCategory, isSideOnly, sideOnlyProblem, withoutSideRule } = await import('../sideOnly');
const { useTableStore } = await import('../../stores/useTableStore');
const { useStockStore } = await import('../../stores/useStockStore');

const item = (id: string, name: string, category_id: string, description: string | null = null) => ({ id, name, category_id, description, price: 15, active: true, available: true, sector: 'KITCHEN', type: 'COMIDA' }) as never;
const small = item('p', 'Batata P', 'b', 'Porção pequena de batata frita. Só com hambúrguer, pizza ou outro prato.');
const fries = item('s', 'Porção de Batata Simples', 'b', 'Batata frita, 200 g.');
const soda = item('r', 'Refrigerante Lata', 'd');
const texas = item('t', 'Texas', 'h');
const combo = item('c', 'Combo Eu e Você', 'c');
const pizza = item('z', 'Pizza Família: Calabresa', 'z');
const names: Record<string, string> = { b: 'Batatas e Porções', h: 'Hambúrgueres Especiais', c: 'Combos Casados (Refri Grátis)', z: 'Pizzas Tradicionais', d: 'Bebidas' };
const nameOf = (id: string) => names[id];

describe('Batata P: acompanha qualquer prato, mas não sai sozinha (01/01)', () => {
  beforeEach(() => { brand.id = 'pontox'; });

  it('sozinha, com bebida ou com outra batata não sai; com lanche, pizza ou combo sai', () => {
    expect(sideOnlyProblem([small], nameOf)).toBe('Batata P só acompanha outro item. Ponha um lanche, uma pizza ou outro prato, ou tire a batata.');
    for (const other of [soda, fries]) expect(sideOnlyProblem([small, other], nameOf)).not.toBeNull();
    for (const dish of [texas, pizza, combo]) expect(sideOnlyProblem([small, dish], nameOf)).toBeNull();
    expect(sideOnlyProblem([soda], nameOf)).toBeNull();
    // A mesa já tinha pedido o prato
    expect(sideOnlyProblem([small], nameOf, [pizza])).toBeNull();
    expect(hasDish([small, soda], nameOf)).toBe(false);
  });

  it('o que conta como prato', () => {
    for (const name of ['Hambúrgueres', 'Pizzas Doces', 'Hot Dogs', 'Esfirras', 'Refeições', 'Massas', 'Combos']) expect(isDishCategory(name)).toBe(true);
    for (const name of ['Batatas e Porções', 'Bebidas', 'Paletas e Picolés', 'Sorvetes', '', undefined]) expect(isDishCategory(name)).toBe(false);
  });

  it('quem manda é a frase do cadastro (a antiga também vale), e só no Sanduba', () => {
    expect(isSideOnly({ description: 'Batata frita, 200 g.' })).toBe(false);
    expect(isSideOnly({ description: 'Porção pequena. Só com hambúrguer.' })).toBe(true);
    expect(withoutSideRule('Porção pequena de batata frita. Só com hambúrguer, pizza ou outro prato.')).toBe('Porção pequena de batata frita.');
    brand.id = 'sabor';
    expect(sideOnlyProblem([small], nameOf)).toBeNull();
  });

  it('garçom e painel: a mesa só com bebida recusa, e a que já pediu pizza aceita', () => {
    useStockStore.setState({ products: [small, item('z', 'Calabresa', 'z'), soda], categories: Object.entries(names).map(([id, name]) => ({ id, name, active: true, display_order: 1 })) as never, dailyPrepStock: [] });
    useTableStore.setState({ tables: [{ id: 'm', number: 7, status: 'OCUPADA' }] as never, tabs: [{ id: 'tab', table_id: 'm', status: 'OPEN', subtotal: 0, total: 0 }] as never, orders: [], orderItems: [] });
    const send = (...ids: string[]) => useTableStore.getState().addOrderAtomic('s', 'tab', ids.map((productId) => ({ productId, quantity: 1 })), 'u');
    expect(() => send('p', 'r')).toThrow('só acompanha outro item');
    expect(useTableStore.getState().orderItems).toHaveLength(0);
    send('z');
    send('p');
    expect(useTableStore.getState().orderItems.map((i) => i.product_name).sort()).toEqual(['Batata P', 'Calabresa']);
    // O prato foi cancelado: volta a recusar
    useTableStore.setState({ orderItems: useTableStore.getState().orderItems.map((i) => ({ ...i, status: 'CANCELLED' as const })) });
    expect(() => send('p')).toThrow('só acompanha outro item');
  });
});
