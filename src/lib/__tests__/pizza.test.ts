import { beforeEach, describe, expect, it } from 'vitest';
import { parsePrice } from '../../features/settings/PizzaSizesCard';
import { useCartStore } from '../../stores/useCartStore';
import type { Category, PizzaSize, Product } from '../../types/domain';
import { flavorsFor, minPizzaPrice, pizzaChoiceFromName, pizzaProduct, pizzaSizesFor, resolvePizza } from '../pizza';

const cat = (id: string, name: string) => ({ id, name, display_order: 1, active: true, created_at: '' }) as Category;
const prod = (id: string, name: string, category_id: string, price: number, extra: Partial<Product> = {}) =>
  ({ id, name, category_id, price, active: true, available: true, tracks_stock: false, sector: 'KITCHEN', type: 'PORCAO', ...extra }) as Product;

const categories = [cat('prem', 'Pizzas Premium'), cat('trad', 'Pizzas Tradicionais'), cat('esf', 'Esfirras')];
const products = [
  prod('mb', 'Maria Bonita', 'prem', 25), prod('cam', 'Pizza de Camarão', 'prem', 25), prod('cds', 'Carne de Sol / Nordestina', 'prem', 25),
  prod('cal', 'Calabresa', 'trad', 20), prod('esf1', 'Calabresa', 'esf', 8),
];
const sizes: PizzaSize[] = [
  { id: 'fatia', label: 'Fatia 25 cm', max_flavors: 1, active: true, prices: null },
  { id: 'pequena', label: 'Pequena', max_flavors: 2, active: true, prices: { prem: 55 } },
  { id: 'familia', label: 'Família', max_flavors: 3, active: true, prices: { prem: 90, trad: 80 } },
  { id: 'trem', label: 'Trem', max_flavors: 3, active: false, prices: { prem: 200 } },
];
const [mb, cam, cds, cal, esf] = products as [Product, Product, Product, Product, Product];

describe('pizza por tamanho', () => {
  beforeEach(() => useCartStore.setState({ tableCarts: {} }));

  it('oferece só os tamanhos ligados e com preço para o grupo', () => {
    expect(pizzaSizesFor(mb, categories, sizes).map((s) => s.id)).toEqual(['fatia', 'pequena', 'familia']);
    expect(pizzaSizesFor(cal, categories, sizes).map((s) => s.id)).toEqual(['fatia', 'familia']);
    expect(pizzaSizesFor(esf, categories, sizes)).toEqual([]);
    expect(pizzaSizesFor(mb, categories, undefined)).toEqual([]);
    expect(minPizzaPrice(mb, sizes.slice(0, 3))).toBe(25);
  });

  it('monta nome e cobra o sabor mais caro', () => {
    const pizza = pizzaProduct(sizes[2]!, [cal, cam, cds]);
    expect(pizza.name).toBe('Pizza Família: Calabresa + Camarão + Carne de Sol / Nordestina');
    expect(pizza.price).toBe(90);
    expect(pizza.pizza).toEqual({ size: 'familia', flavors: ['cal', 'cam', 'cds'] });
  });

  it('preço próprio do sabor vale mais que o do grupo; na mistura, o mais caro', () => {
    const pequena: PizzaSize = { ...sizes[1]!, prices: { prem: 55, cam: 60, cds: 45, cal: 40, mb: null } };
    expect([mb, cam, cds, cal].map((p) => pizzaProduct(pequena, [p]).price)).toEqual([55, 60, 45, 40]);
    expect(pizzaProduct(pequena, [cds, cam]).price).toBe(60);
  });

  it('lista só sabores vendidos no tamanho', () => {
    expect(flavorsFor(sizes[1]!, products, categories).map((p) => p.id)).toEqual(['mb', 'cam', 'cds']);
  });

  it('refaz a pizza com o preço de agora e recusa o que saiu do cardápio', () => {
    expect(resolvePizza({ size: 'pequena', flavors: ['mb', 'cam'] }, products, sizes)?.price).toBe(55);
    expect(resolvePizza({ size: 'trem', flavors: ['mb'] }, products, sizes)).toBeNull();
    expect(resolvePizza({ size: 'pequena', flavors: ['cal'] }, products, sizes)).toBeNull();
  });

  it('descobre a escolha pelo nome lançado, para repetir igual', () => {
    const name = pizzaProduct(sizes[2]!, [cds, cal]).name;
    expect(pizzaChoiceFromName(name, products, sizes)).toEqual({ size: 'familia', flavors: ['cds', 'cal'] });
    expect(pizzaChoiceFromName('Pizza Gigante: Calabresa', products, sizes)).toBeNull();
  });

  it('no rascunho do garçom, tamanhos diferentes do mesmo sabor não se misturam', () => {
    const { addItem } = useCartStore.getState();
    addItem('t1', pizzaProduct(sizes[1]!, [mb]), 1);
    addItem('t1', pizzaProduct(sizes[2]!, [mb]), 1);
    addItem('t1', pizzaProduct(sizes[2]!, [mb]), 1);
    expect(useCartStore.getState().getCart('t1').map((i) => [i.product.price, i.quantity])).toEqual([[55, 1], [90, 2]]);
  });

  it('lê os preços digitados', () => {
    expect([parsePrice('55'), parsePrice('R$ 55,50'), parsePrice('1.055,00'), parsePrice('')]).toEqual([55, 55.5, 1055, null]);
    expect(parsePrice('abc')).toBeNaN();
  });
});
