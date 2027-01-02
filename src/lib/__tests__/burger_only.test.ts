import { beforeEach, describe, expect, it, vi } from 'vitest';

const brand = vi.hoisted(() => ({ id: 'pontox' }));
vi.mock('../brand', async (original) => {
  const mod = await original<typeof import('../brand')>();
  return { ...mod, BRAND: new Proxy(mod.BRAND, { get: (target, key) => (key === 'id' ? brand.id : Reflect.get(target, key)) }) };
});

const { burgerOnlyProblem, hasBurger, isBurgerOnly, withoutBurgerRule } = await import('../burgerOnly');
const { useTableStore } = await import('../../stores/useTableStore');
const { useStockStore } = await import('../../stores/useStockStore');

const item = (id: string, name: string, category_id: string, description: string | null = null) => ({ id, name, category_id, description, price: 15, active: true, available: true, sector: 'KITCHEN', type: 'COMIDA' }) as never;
const small = item('p', 'Batata P', 'b', 'Porção pequena de batata frita. Só com hambúrguer.');
const texas = item('t', 'Texas', 'h');
const combo = item('c', 'Combo Texas', 'c');
const pizza = item('z', 'Calabresa', 'z');
const names: Record<string, string> = { b: 'Batatas e Porções', h: 'Hambúrgueres Especiais', c: 'Combos', z: 'Pizzas Tradicionais' };
const nameOf = (id: string) => names[id];

describe('Batata P: só junto com hambúrguer (01/01)', () => {
  beforeEach(() => { brand.id = 'pontox'; });

  it('sozinha ou com pizza não sai; com hambúrguer ou combo sai', () => {
    expect(burgerOnlyProblem([small], nameOf)).toBe('Batata P só sai junto com hambúrguer. Ponha um hambúrguer ou tire a batata.');
    expect(burgerOnlyProblem([small, pizza], nameOf)).not.toBeNull();
    expect(burgerOnlyProblem([small, texas], nameOf)).toBeNull();
    expect(burgerOnlyProblem([small, combo], nameOf)).toBeNull();
    expect(burgerOnlyProblem([pizza], nameOf)).toBeNull();
    // A mesa já tinha pedido o hambúrguer
    expect(burgerOnlyProblem([small], nameOf, [texas])).toBeNull();
    expect(hasBurger([pizza, small], nameOf)).toBe(false);
  });

  it('quem manda é a frase do cadastro, e só no Sanduba', () => {
    expect(isBurgerOnly({ description: 'Batata frita, 200 g.' })).toBe(false);
    expect(isBurgerOnly({ description: null })).toBe(false);
    expect(withoutBurgerRule('Porção pequena de batata frita. Só com hambúrguer.')).toBe('Porção pequena de batata frita.');
    brand.id = 'sabor';
    expect(burgerOnlyProblem([small], nameOf)).toBeNull();
  });

  it('garçom e painel: a mesa sem hambúrguer recusa, e a que já pediu um aceita', () => {
    useStockStore.setState({ products: [small, texas], categories: Object.entries(names).map(([id, name]) => ({ id, name, active: true, display_order: 1 })) as never, dailyPrepStock: [] });
    useTableStore.setState({ tables: [{ id: 'm', number: 7, status: 'OCUPADA' }] as never, tabs: [{ id: 'tab', table_id: 'm', status: 'OPEN', subtotal: 0, total: 0 }] as never, orders: [], orderItems: [] });
    const send = (...ids: string[]) => useTableStore.getState().addOrderAtomic('s', 'tab', ids.map((productId) => ({ productId, quantity: 1 })), 'u');
    expect(() => send('p')).toThrow('só sai junto com hambúrguer');
    expect(useTableStore.getState().orderItems).toHaveLength(0);
    send('t');
    send('p');
    expect(useTableStore.getState().orderItems.map((i) => i.product_name).sort()).toEqual(['Batata P', 'Texas']);
    // O hambúrguer foi cancelado: volta a recusar
    useTableStore.setState({ orderItems: useTableStore.getState().orderItems.map((i) => ({ ...i, status: 'CANCELLED' as const })) });
    expect(() => send('p')).toThrow('só sai junto com hambúrguer');
  });
});
