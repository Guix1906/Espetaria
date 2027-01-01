import type { Product } from '../types/domain';
import { productFlavors } from './productAvailability';

/**
 * Sucos juntos (só Sanduba, 01/01, pedido do dono): "Suco no Copo" e "Suco de Cajá no Copo" são produtos separados
 * porque o preço muda, mas na tela viram um item só, com todos os sabores. A regra é pelo nome.
 * No pedido vai sempre o produto de verdade: preço, cupom e relatórios não mudam.
 */
export type JuiceLine = 'Suco no Copo' | 'Jarra de Suco';
const GLASS = /^suco(?:\s+de\s+(.+?))?\s+no\s+copo$/i;
const JUG = /^jarra\s+de\s+suco(?:\s+de\s+(.+))?$/i;

export function juiceLine(name: string): JuiceLine | null {
  const text = name.trim();
  return GLASS.test(text) ? 'Suco no Copo' : JUG.test(text) ? 'Jarra de Suco' : null;
}

export interface JuiceOption { flavor: string; product: Product }
const byFlavor = (a: JuiceOption, b: JuiceOption) => a.flavor.localeCompare(b.flavor, 'pt-BR');
/** Sabores escritos no cadastro; sem nenhum, vale o do nome ("Suco de Uva no Copo"). */
function flavorsOf(p: Product): string[] {
  const written = productFlavors(p.description);
  const named = (GLASS.exec(p.name.trim()) ?? JUG.exec(p.name.trim()))?.[1];
  return written.length ? written : named ? [named] : [];
}

export const juiceMembers = (products: Product[], line: JuiceLine) => products.filter((p) => p.active && juiceLine(p.name) === line);

/** Sabores que dá para pedir agora, em ordem alfabética, cada um com o seu produto (e o seu preço). */
export function juiceOptions(products: Product[], line: JuiceLine, canSell: (p: Product) => boolean): JuiceOption[] {
  const seen = new Set<string>();
  return juiceMembers(products, line).filter(canSell).flatMap((product) => flavorsOf(product).map((flavor) => ({ flavor, product })))
    .filter(({ flavor }) => { const key = flavor.toLocaleLowerCase('pt-BR'); if (seen.has(key)) return false; seen.add(key); return true; })
    .sort(byFlavor);
}

/** O item único da lista. null = só existe um produto na linha, então não há o que juntar. */
export function juiceCard(products: Product[], line: JuiceLine, canSell: (p: Product) => boolean): Product | null {
  const members = juiceMembers(products, line);
  if (members.length < 2) return null;
  const options = juiceOptions(products, line, canSell);
  const base = members.find((p) => p.name.trim().toLocaleLowerCase('pt-BR') === line.toLocaleLowerCase('pt-BR')) ?? members[0]!;
  return {
    ...base, name: line, available: options.length > 0,
    description: options.length ? `Sabores: ${options.map((o) => o.flavor).join(', ')}` : base.description,
    price: Math.min(...(options.length ? options.map((o) => o.product) : members).map((p) => p.price)),
  };
}

/** Lista com os sucos de cada linha trocados pelo item único, na posição do primeiro. */
export function groupJuices(products: Product[], canSell: (p: Product) => boolean): Product[] {
  const cards = new Map<JuiceLine, Product | null>();
  return products.flatMap((p) => {
    const line = p.active ? juiceLine(p.name) : null;
    if (!line) return [p];
    if (cards.has(line)) return cards.get(line) ? [] : [p];
    const card = juiceCard(products, line, canSell);
    cards.set(line, card);
    return [card ?? p];
  });
}

/** Preços diferentes entre os sabores: a lista diz "desde". */
export const juicePricesDiffer = (options: JuiceOption[]) => new Set(options.map((o) => o.product.price)).size > 1;

/** Escolhas da janela → o que entra na sacola: um produto de verdade por linha, com o sabor na observação. */
export function juiceLines(options: JuiceOption[], choices: (string | null)[], notes: string): { product: Product; lines: { qty: number; doneness: null; notes: string }[] }[] {
  const picked = new Map<string, number>();
  choices.forEach((c) => { if (c) picked.set(c, (picked.get(c) ?? 0) + 1); });
  return [...picked].flatMap(([flavor, qty]) => {
    const option = options.find((o) => o.flavor === flavor);
    return option ? [{ product: option.product, lines: [{ qty, doneness: null, notes: [flavor, notes.trim()].filter(Boolean).join(', ') }] }] : [];
  });
}
