import { describe, expect, it } from 'vitest';
import type { Product } from '../../types/domain';
import { groupJuices, juiceCard, juiceLine, juiceLines, juiceOptions, juicePricesDiffer } from '../juiceGroup';

const p = (id: string, name: string, price: number, description: string | null = null, extra = {}) => ({ id, name, price, description, active: true, available: true, ...extra }) as Product;
const menu = () => [
  p('mini', 'Refrigerante Mini', 4, 'Sabores: Guaraná'),
  p('copo', 'Suco no Copo', 8, 'Sabores: Abacaxi, Goiaba'),
  p('caja', 'Suco de Cajá no Copo', 9, 'Sabor: Cajá'),
  p('laranja', 'Suco de Laranja no Copo', 10),
  p('jarra', 'Jarra de Suco', 35, 'Sabores: Acerola'),
  p('jmar', 'Jarra de Suco de Maracujá', 38, 'Sabor: Maracujá'),
  p('agua', 'Água Mineral', 4),
];
const sell = (x: Product) => x.available;

describe('sucos juntos no cardápio', () => {
  it('reconhece só os sucos do copo e da jarra', () => {
    expect(['Suco no Copo', 'Suco de Cajá no Copo', 'Jarra de Suco de Laranja', 'Combo Texas', 'Suco de Uva Integral'].map(juiceLine)).toEqual(['Suco no Copo', 'Suco no Copo', 'Jarra de Suco', null, null]);
  });

  it('um item por linha, na posição do primeiro, com todos os sabores em ordem e o menor preço', () => {
    const list = groupJuices(menu(), sell);
    expect(list.map((x) => x.name)).toEqual(['Refrigerante Mini', 'Suco no Copo', 'Jarra de Suco', 'Água Mineral']);
    expect([list[1]!.description, list[1]!.price, list[2]!.price]).toEqual(['Sabores: Abacaxi, Cajá, Goiaba, Laranja', 8, 35]);
  });

  it('só oferece o que está ativo e com sabor em Produtos', () => {
    const m = menu().map((x) => (x.id === 'caja' ? { ...x, active: false } : x.id === 'laranja' ? { ...x, available: false } : x));
    expect(juiceOptions(m, 'Suco no Copo', sell).map((o) => o.flavor)).toEqual(['Abacaxi', 'Goiaba']);
    const none = menu().map((x) => ({ ...x, available: false }));
    expect(juiceCard(none, 'Suco no Copo', sell)!.available).toBe(false);
    // Os de R$ 8 acabaram: o item continua, a partir do preço de quem sobrou
    const noBase = menu().map((x) => (x.id === 'copo' ? { ...x, available: false } : x));
    expect([juiceCard(noBase, 'Suco no Copo', sell)!.available, juiceCard(noBase, 'Suco no Copo', sell)!.price]).toEqual([true, 9]);
  });

  it('sobrou um produto só na linha: fica como está', () => {
    const one = menu().filter((x) => x.id !== 'jmar');
    expect(groupJuices(one, sell).find((x) => x.id === 'jarra')).toBe(one.find((x) => x.id === 'jarra'));
  });

  it('na sacola vai o produto de verdade de cada sabor, com o preço dele', () => {
    const options = juiceOptions(menu(), 'Suco no Copo', sell);
    expect(juicePricesDiffer(options)).toBe(true);
    const lines = juiceLines(options, ['Laranja', 'Goiaba', 'Laranja'], ' sem açúcar ');
    expect(lines.map((g) => [g.product.id, g.product.price, g.lines])).toEqual([
      ['laranja', 10, [{ qty: 2, doneness: null, notes: 'Laranja, sem açúcar' }]],
      ['copo', 8, [{ qty: 1, doneness: null, notes: 'Goiaba, sem açúcar' }]],
    ]);
  });
});
