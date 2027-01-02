import type { Product } from '../types/domain';
import { BRAND } from './brand';

/**
 * Item que não sai sozinho (Sanduba, 01/01, pedidos do dono: a Batata P acompanha hambúrguer, pizza ou outro prato).
 * Quem decide é o cadastro: a frase "Só com hambúrguer, pizza ou outro prato." na descrição. Vale em todos os lugares que lançam pedido.
 */
type Item = Pick<Product, 'name' | 'description' | 'category_id'>;
type CategoryName = (id: string) => string | undefined;
const plain = (text?: string | null) => (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Prato de verdade: batata, porção, bebida e gelado não contam como acompanhamento de outra batata. */
export const isDishCategory = (name?: string | null) => !!plain(name) && !/^(batata|porc|bebida|suco|refrigerante|paleta|picole|sorvete)/.test(plain(name));

export const isSideOnly = (product: Pick<Product, 'description'>) => BRAND.id === 'pontox' && /\bso (junto )?com hamburguer/.test(plain(product.description));
export const hasDish = (items: Item[], categoryName: CategoryName) => items.some((p) => !isSideOnly(p) && isDishCategory(categoryName(p.category_id)));

/** O que falta para o pedido valer; null = tudo certo. `already`: o que a mesa já pediu também conta. */
export function sideOnlyProblem(items: Item[], categoryName: CategoryName, already: Item[] = []): string | null {
  const alone = items.find(isSideOnly);
  return alone && !hasDish([...items, ...already], categoryName) ? `${alone.name} só acompanha outro item. Ponha um lanche, uma pizza ou outro prato, ou tire ${/^batata/i.test(alone.name) ? 'a batata' : 'este item'}.` : null;
}

/** Descrição sem a frase da regra, para quando o prato já está no pedido. */
export const withoutSideRule = (description?: string | null) => (description ?? '').replace(/\s*Só (junto )?com hambúrguer[^.]*\.?/i, '').trim();
