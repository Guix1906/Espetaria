import { describe, expect, it } from 'vitest';
import type { Category, Product } from '../../../types/domain';
import { ALL, PAUSED, productGroups, visibleGroups, withJuiceBlocks } from '../ProductQuickList';

const cat = (id: string, name: string, display_order: number, active = true) => ({ id, name, display_order, active }) as Category;
const item = (name: string, category_id: string, display_order = 0, active = true) => ({ id: name, name, category_id, display_order, active, description: null }) as Product;
const categories = [cat('b', 'Bebidas', 2), cat('h', 'Hambúrgueres', 1), cat('x', 'Antiga', 3, false)];
const products = [item('Suco no Copo', 'b'), item('Texas', 'h', 2), item('Meu Tudão', 'h', 1), item('Perdido', 'x'), item('Pausado', 'b', 1, false)];
const names = (list: ReturnType<typeof productGroups>) => list.map((g) => `${g.name}: ${g.items.map((p) => p.name).join(', ')}`);

describe('lista rápida de produtos', () => {
  const groups = productGroups(products, categories);

  it('sucos do copo viram um bloco só, na posição do primeiro; suco sozinho continua linha', () => {
    const list = [item('Água', 'b'), item('Suco no Copo', 'b'), item('Suco de Cajá no Copo', 'b'), item('Jarra de Suco', 'b'), item('Suco de Laranja no Copo', 'b', 0, false)];
    expect(withJuiceBlocks(list).map((x) => ('line' in x ? `${x.line}: ${x.members.length}` : x.name))).toEqual(['Água', 'Suco no Copo: 3', 'Jarra de Suco']);
  });
  it('segue a ordem do cardápio e não esconde produto de categoria desligada', () => {
    expect(names(groups)).toEqual(['Hambúrgueres: Meu Tudão, Texas', 'Bebidas: Suco no Copo, Pausado', 'Sem categoria: Perdido']);
    expect(groups.flatMap((g) => g.items)).toHaveLength(products.length);
  });

  it('categoria e pausados', () => {
    expect(names(visibleGroups(groups, 'h', ''))).toEqual(['Hambúrgueres: Meu Tudão, Texas']);
    expect(names(visibleGroups(groups, PAUSED, ''))).toEqual(['Bebidas: Pausado']);
    expect(visibleGroups(groups, ALL, '')).toHaveLength(3);
  });

  it('a busca vale para o cardápio inteiro, sem acento, mesmo com outra categoria escolhida', () => {
    expect(names(visibleGroups(groups, 'b', 'tudao'))).toEqual(['Hambúrgueres: Meu Tudão']);
    expect(names(visibleGroups(groups, 'h', 'bebida'))).toEqual(['Bebidas: Suco no Copo, Pausado']);
    expect(visibleGroups(groups, ALL, 'zzz')).toEqual([]);
    const lata = { ...item('Lata', 'b'), description: 'Sabores: Coca-Cola', flavor_list: ['Coca-Cola', 'Jesus'] } as Product;
    expect(visibleGroups(productGroups([lata], categories), ALL, 'jesus')).toHaveLength(1);
  });
});
