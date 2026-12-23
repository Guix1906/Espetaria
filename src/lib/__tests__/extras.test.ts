import { beforeEach, describe, expect, it } from 'vitest';
import { useCartStore } from '../../stores/useCartStore';
import type { MenuExtras, Product } from '../../types/domain';
import { changeExtra, cleanExtraName, countExtras, extrasFor, extrasFromName, resolveExtras, splitExtras, withExtras, withoutExtras } from '../extras';

const prod = (id: string, name: string, category_id: string, price: number, extra: Partial<Product> = {}) =>
  ({ id, name, category_id, price, active: true, available: true, tracks_stock: false, sector: 'KITCHEN', type: 'PORCAO', ...extra }) as Product;
const texas = prod('tx', 'Texas', 'burg', 32);
const suco = prod('su', 'Suco', 'beb', 8);
const menu: MenuExtras = {
  products: ['tx'],
  items: [
    { id: 'bacon', name: 'Bacon', price: 8, active: true }, { id: 'ovo', name: 'Ovo', price: 2.5, active: true },
    { id: 'alho', name: 'Maionese de alho', price: 2, active: false },
  ],
};
const available = extrasFor(texas, menu);

describe('adicionais pagos', () => {
  beforeEach(() => useCartStore.setState({ tableCarts: {} }));

  it('aparecem só nos itens marcados, sem os desligados', () => {
    expect(available.map((e) => e.id)).toEqual(['bacon', 'ovo']);
    expect(extrasFor(suco, menu)).toEqual([]);
    expect(extrasFor({ ...texas, pizza: { size: 'g', flavors: ['tx'] } }, menu)).toEqual([]);
    expect(extrasFor(texas, undefined)).toEqual([]);
  });

  it('somam no preço e entram no nome', () => {
    const item = withExtras(texas, [{ id: 'bacon', qty: 1 }, { id: 'ovo', qty: 2 }], available);
    expect(item.name).toBe('Texas (+ Bacon, 2x Ovo)');
    expect(item.price).toBe(45);
    expect(withExtras(texas, [{ id: 'ovo', qty: 0 }], available)).toBe(texas);
    expect(withoutExtras(item, [texas])).toBe(texas);
  });

  it('somam e tiram na escolha, até 10 por item', () => {
    let picked = changeExtra([], 'bacon', 1);
    picked = changeExtra(changeExtra(picked, 'ovo', 1), 'ovo', 1);
    expect(picked).toEqual([{ id: 'bacon', qty: 1 }, { id: 'ovo', qty: 2 }]);
    expect(changeExtra(picked, 'bacon', -1)).toEqual([{ id: 'ovo', qty: 2 }]);
    for (let i = 0; i < 20; i++) picked = changeExtra(picked, 'ovo', 1);
    expect(countExtras(picked)).toBe(10);
    expect(changeExtra(picked, 'cheddar', 1)).toBe(picked);
  });

  it('refazem o preço de hoje e recusam o que saiu do cardápio', () => {
    expect(resolveExtras(texas, [{ id: 'bacon', qty: 1 }], { ...menu, items: [{ id: 'bacon', name: 'Bacon', price: 9, active: true }] })?.price).toBe(41);
    expect(resolveExtras(texas, [{ id: 'alho', qty: 1 }], menu)).toBeNull();
    expect(resolveExtras(texas, undefined, null)).toBe(texas);
  });

  it('o nome do item volta a ser produto e adicionais', () => {
    expect(splitExtras('Texas (+ Bacon, 2x Ovo)')).toEqual({ title: 'Texas', extras: ['Bacon', '2x Ovo'] });
    expect(splitExtras('Picanha na Chapa 2 pessoas (350 g)').extras).toEqual([]);
    expect(extrasFromName('Texas (+ Bacon, 2x Ovo)', menu)).toEqual([{ id: 'bacon', qty: 1 }, { id: 'ovo', qty: 2 }]);
    expect(extrasFromName('Texas (+ Maionese de alho)', menu)).toBeNull();
    expect(extrasFromName('Texas', menu)).toEqual([]);
    expect(cleanExtraName(' Bacon, (fatia) + crocante ')).toBe('Bacon fatia crocante');
  });

  it('no garçom, com e sem adicional são linhas separadas e dá para trocar os adicionais', () => {
    const { addItem, getCart, getCartTotal, updateItem } = useCartStore.getState();
    addItem('m1', texas, 1, 'AO_PONTO');
    addItem('m1', withExtras(texas, [{ id: 'bacon', qty: 1 }], available), 1, 'AO_PONTO');
    expect(getCart('m1')).toHaveLength(2);
    expect(getCartTotal('m1')).toBe(72);
    updateItem('m1', getCart('m1')[1]!.id, { quantity: 1, doneness: 'AO_PONTO', notes: null, product: withExtras(texas, [{ id: 'ovo', qty: 1 }], available) });
    expect(getCart('m1').map((i) => i.product.name)).toEqual(['Texas', 'Texas (+ Ovo)']);
    // Tirou o adicional: volta a ser igual ao outro e junta
    updateItem('m1', getCart('m1')[1]!.id, { quantity: 1, doneness: 'AO_PONTO', notes: null, product: texas });
    expect(getCart('m1')).toHaveLength(1);
    expect(getCartTotal('m1')).toBe(64);
  });
});
