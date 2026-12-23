import { splitExtras } from '../../../lib/extras';
import type { Product } from '../../../types/domain';

/**
 * Fotos do cardápio do Sanduba (repaginação de 22/12).
 * - Foto pequena e borrada não aparece: o item vai para a lista de texto até a loja mandar uma foto boa.
 * - Pizza usa o recorte redondo (public/menu-sanduba/pizza), que também monta a pizza de vários sabores.
 * Foto nova enviada pelo painel tem outro endereço, então aparece sozinha.
 */
export const LOW_RES_PHOTOS = new Set([
  'batatao-do-del-grande', 'batatao-do-del-medio', 'chocolate-com-banana', 'chocolate-com-coco-ralado', 'combo-costela', 'combo-de-alcatra',
  'combo-eu-e-voce', 'combo-familia-buscape', 'combo-familia', 'combo-galera', 'combo-mais-queridos', 'combo-mega', 'combo-minis', 'combo-picanha',
  'combo-super-cheddar', 'combo-super-esfirras', 'combo-texas', 'combo-tradicional', 'combo-trio-ternura', 'costela-duplo', 'costela-supremo',
  'costela', 'delicia', 'esfirra-abacaxi', 'esfirra-bacon-cheddar', 'esfirra-camarao', 'esfirra-carne', 'esfirra-chocolate', 'esfirra-lampiao',
  'esfirra-maria-bonita', 'esfirra-queijo-milho', 'hamburguer-alcatra', 'hamburguer-picanha', 'light-de-gado', 'mega', 'meu-tudao', 'mini-burguer',
  'quarteirola', 'quatro-queijos-1-carne', 'quatro-queijos-duplo', 'salada-do-del', 'sanduba-nordestino', 'super-calabresa', 'super-cheddar', 'texas', 'tropical',
]);

export const PIZZA_CUTOUTS = new Set([
  'a-moda-do-del', 'alcatra-com-fritas', 'calabresa', 'calabresa-a-moda-paulista', 'calabresa-picante', 'carne-de-sol-nordestina', 'churrasco',
  'costela-desfiada', 'crocante', 'frango-com-catupiry', 'frango-com-cheddar', 'lampiao', 'maria-bonita', 'moema', 'mussarela', 'pizza-cremosa',
  'pizza-de-abacaxi', 'pizza-de-banana', 'pizza-de-camarao', 'pizza-lagopedrense-mista', 'portuguesa', 'quatro-queijos',
]);

const ownFile = (url?: string | null) => /\/menu-sanduba\/([^/?#]+)\.webp/i.exec(url?.trim() ?? '')?.[1] ?? null;

/** Foto que pode aparecer grande; null = sem foto ou foto ruim. */
export function goodPhoto(product: Pick<Product, 'image_url'>): string | null {
  const url = product.image_url?.trim();
  if (!url) return null;
  const file = ownFile(url);
  return file && LOW_RES_PHOTOS.has(file) ? null : url;
}

/** Pizza vista de cima. Sem recorte, usa a foto cortada em círculo; sem foto boa, null (vira a massa desenhada). */
export function pizzaImage(product: Pick<Product, 'image_url'>, small = false): string | null {
  const file = ownFile(product.image_url);
  if (file && PIZZA_CUTOUTS.has(file)) return `/menu-sanduba/pizza/${small ? 's/' : ''}${file}.webp`;
  return goodPhoto(product);
}

/** Fundo CSS da pizza: a foto ou, sem ela, a massa na cor da cobertura. */
export function pizzaBackground(product: Pick<Product, 'image_url' | 'name'>, small = false): string {
  const image = pizzaImage(product, small);
  if (image) return `url("${image.replace(/["\\\n]/g, encodeURIComponent)}")`;
  const topping = /chocolate/i.test(product.name) ? '#4a2212 0 60%, #381709 77%' : '#f3c25c 0 60%, #e2a03f 77%';
  return `radial-gradient(circle closest-side, ${topping}, #e0a862 78% 93%, #b9793a 99%, transparent 100%)`;
}

/** As dez categorias do cadastro viram poucas abas: todo tipo de pizza junto, todo hambúrguer junto. */
const FAMILIES: [RegExp, string][] = [[/^pizza/i, 'Pizzas'], [/^hamb[uú]rguer/i, 'Hambúrgueres'], [/^combo/i, 'Combos']];
export const familyOf = (category: string) => FAMILIES.find(([rule]) => rule.test(category.trim()))?.[1] ?? category.trim();

export function groupFamilies<T extends { name: string }>(groups: T[]): { name: string; groups: T[] }[] {
  const out: { name: string; groups: T[] }[] = [];
  for (const group of groups) {
    const name = familyOf(group.name);
    const family = out.find((f) => f.name === name);
    if (family) family.groups.push(group); else out.push({ name, groups: [group] });
  }
  return out;
}

/** Título e linha de detalhe do item: sabores da pizza ou adicionais do lanche. */
export function itemParts(name: string): { title: string; detail: string | null } {
  const { title, extras } = splitExtras(name);
  return extras.length ? { title, detail: `+ ${extras.join(', ')}` } : splitPizzaName(name);
}

/** "Pizza Grande: A + B" → título "Pizza Grande" e linha "1/2 A, 1/2 B". */
export function splitPizzaName(name: string): { title: string; detail: string | null } {
  const match = /^(Pizza .+?): (.+)$/.exec(name);
  if (!match) return { title: name, detail: null };
  const flavors = match[2]!.split(' + ');
  return { title: match[1]!, detail: flavors.map((f) => (flavors.length > 1 ? `1/${flavors.length} ${f}` : f)).join(', ') };
}
