import type { Category, PizzaChoice, PizzaSize, Product } from '../types/domain';

/**
 * Pizza por tamanho com vários sabores (Sanduba do Del, 22/12). Os tamanhos e preços ficam em
 * restaurant_settings.pizza_sizes; sem eles, a pizza segue como um produto comum.
 * O banco refaz a conta na hora do pedido (pontox.pizza_item): as duas regras precisam ser iguais.
 */
export const isPizzaCategory = (name?: string | null) => /^pizza/i.test(name?.trim() ?? '');

/** "Pizza de Camarão" → "Camarão": o nome do item já começa com "Pizza Família: ". */
export const flavorLabel = (name: string) => name.replace(/^pizzas?\s+(de\s+)?/i, '');

/** Preço do sabor naquele tamanho: o próprio dele, ou o do grupo; null = não é vendido nele. */
export function flavorPrice(size: PizzaSize, product: Product): number | null {
  const price = size.prices ? size.prices[product.id] ?? size.prices[product.category_id] : product.price;
  return price != null && Number(price) > 0 ? Number(price) : null;
}

/** Tamanhos em que este sabor é vendido. Vazio = não é pizza (ou a loja não usa tamanhos). */
export function pizzaSizesFor(product: Product, categories: Category[], sizes?: PizzaSize[] | null): PizzaSize[] {
  if (!sizes?.length || !isPizzaCategory(categories.find((c) => c.id === product.category_id)?.name)) return [];
  return sizes.filter((size) => size.active && flavorPrice(size, product) !== null);
}

export const minPizzaPrice = (product: Product, sizes: PizzaSize[]) => Math.min(...sizes.map((size) => flavorPrice(size, product)!));

/** Sabores que podem entrar numa pizza deste tamanho. */
export function flavorsFor(size: PizzaSize, products: Product[], categories: Category[]): Product[] {
  const pizzaCategories = new Set(categories.filter((c) => isPizzaCategory(c.name)).map((c) => c.id));
  return products.filter((p) => p.active && p.available && pizzaCategories.has(p.category_id) && flavorPrice(size, p) !== null);
}

/** Item da sacola: o 1º sabor com o nome e o preço da pizza montada (vale o sabor mais caro). */
export function pizzaProduct(size: PizzaSize, flavors: Product[]): Product {
  return {
    ...flavors[0]!,
    name: `Pizza ${size.label}: ${flavors.map((f) => flavorLabel(f.name)).join(' + ')}`,
    price: Math.max(...flavors.map((f) => flavorPrice(size, f) ?? 0)),
    pizza: { size: size.id, flavors: flavors.map((f) => f.id) },
  };
}

/** Refaz a pizza com o cardápio e os preços de agora. null = tamanho ou sabor saiu do cardápio. */
export function resolvePizza(choice: PizzaChoice, products: Product[], sizes?: PizzaSize[] | null): Product | null {
  const size = sizes?.find((s) => s.id === choice.size && s.active);
  const flavors = choice.flavors.map((id) => products.find((p) => p.id === id && p.active));
  if (!size || !flavors.length || flavors.some((f) => !f || flavorPrice(size, f) === null)) return null;
  return pizzaProduct(size, flavors as Product[]);
}

const ITEM_NAME = /^Pizza (.+?): (.+)$/;
export const isPizzaItemName = (name: string) => ITEM_NAME.test(name);

/** Pizza já lançada na comanda → escolha original, para repetir o item com o mesmo tamanho e sabores. */
export function pizzaChoiceFromName(name: string, products: Product[], sizes?: PizzaSize[] | null): PizzaChoice | null {
  const match = ITEM_NAME.exec(name);
  const size = match && sizes?.find((s) => s.label === match[1]);
  if (!match || !size) return null;
  const flavors = match[2]!.split(' + ').map((label) => products.find((p) => p.active && flavorLabel(p.name) === label && flavorPrice(size, p) !== null)?.id);
  return flavors.every(Boolean) ? { size: size.id, flavors: flavors as string[] } : null;
}
