import type { Product } from '../types/domain';
import { BRAND } from './brand';

/**
 * Item que não sai sozinho (Sanduba, 01/01, pedido do dono: a Batata P). Quem decide é o cadastro: a frase "Só com hambúrguer."
 * na descrição do produto. Vale em todos os lugares que lançam pedido. Combo conta, porque já vem com hambúrguer.
 */
type Item = Pick<Product, 'name' | 'description' | 'category_id'>;
type CategoryName = (id: string) => string | undefined;
const plain = (text?: string | null) => (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const isBurgerOnly = (product: Pick<Product, 'description'>) => BRAND.id === 'pontox' && /\bso (junto )?com hamburguer/.test(plain(product.description));
export const hasBurger = (items: Item[], categoryName: CategoryName) => items.some((p) => /hamburguer|^combo/.test(plain(categoryName(p.category_id)).trim()));

/** O que falta para o pedido valer; null = tudo certo. `already`: o que a mesa já pediu também conta. */
export function burgerOnlyProblem(items: Item[], categoryName: CategoryName, already: Item[] = []): string | null {
  const alone = items.find(isBurgerOnly);
  return alone && !hasBurger([...items, ...already], categoryName) ? `${alone.name} só sai junto com hambúrguer. Ponha um hambúrguer ou tire ${/^batata/i.test(alone.name) ? 'a batata' : 'este item'}.` : null;
}

/** Descrição sem a frase da regra, para quando o hambúrguer já está no pedido. */
export const withoutBurgerRule = (description?: string | null) => (description ?? '').replace(/\s*Só (junto )?com hambúrguer(es)?\.?/i, '').trim();
