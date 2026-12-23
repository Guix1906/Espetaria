import type { ExtraChoice, MenuExtra, MenuExtras, Product } from '../types/domain';

/**
 * Adicionais pagos (Sanduba do Del, 23/12): lista e produtos que aceitam em restaurant_settings.menu_extras; sem ela, nada aparece.
 * O item sai com o nome "Texas (+ Bacon, 2x Ovo)" e o preço já somado, para cozinha, conta e cupom lerem igual.
 * O banco refaz a conta na hora do pedido (pontox.extras_item): as duas regras precisam ser iguais.
 */
/** Quantos adicionais cabem em um item, somando todos (limite que a loja usava no Anota AI). */
export const MAX_EXTRAS = 10;
export const countExtras = (choices: ExtraChoice[]) => choices.reduce((sum, choice) => sum + choice.qty, 0);

/** Soma ou tira um adicional da escolha, sem passar do limite. */
export function changeExtra(choices: ExtraChoice[], id: string, delta: number): ExtraChoice[] {
  if (delta > 0 && countExtras(choices) >= MAX_EXTRAS) return choices;
  if (!choices.some((c) => c.id === id)) return delta > 0 ? [...choices, { id, qty: delta }] : choices;
  return choices.map((c) => (c.id === id ? { id, qty: c.qty + delta } : c)).filter((c) => c.qty > 0);
}

/** Adicionais que este produto aceita. Vazio = não tem. */
export function extrasFor(product: Product, extras?: MenuExtras | null): MenuExtra[] {
  if (product.pizza || !extras?.products.includes(product.id)) return [];
  return extras.items.filter((extra) => extra.active && extra.price > 0);
}

/** Produto do cardápio com os adicionais no nome e no preço. */
export function withExtras(base: Product, choices: ExtraChoice[], available: MenuExtra[]): Product {
  const picked = choices.flatMap((choice) => {
    const extra = available.find((e) => e.id === choice.id);
    return extra && choice.qty > 0 ? [{ extra, qty: choice.qty }] : [];
  });
  if (!picked.length) return base;
  return {
    ...base,
    name: `${base.name} (+ ${picked.map(({ extra, qty }) => (qty > 1 ? `${qty}x ${extra.name}` : extra.name)).join(', ')})`,
    price: Math.round((base.price + picked.reduce((sum, { extra, qty }) => sum + extra.price * qty, 0)) * 100) / 100,
    extras: picked.map(({ extra, qty }) => ({ id: extra.id, qty })),
  };
}

/** Refaz o item com os preços de agora. null = um adicional saiu do cardápio. */
export function resolveExtras(base: Product, choices: ExtraChoice[] | undefined, extras?: MenuExtras | null): Product | null {
  if (!choices?.length) return base;
  const available = extrasFor(base, extras);
  return choices.every((choice) => available.some((e) => e.id === choice.id)) ? withExtras(base, choices, available) : null;
}

/** Produto sem os adicionais, para reabrir a janela de escolha. */
export const withoutExtras = (product: Product, products: Product[]): Product => (product.extras?.length ? products.find((p) => p.id === product.id) ?? product : product);

const ITEM_NAME = /^(.+) \(\+ ([^()]+)\)$/;

/** "Texas (+ Bacon, 2x Ovo)" → "Texas" e ["Bacon", "2x Ovo"]. */
export function splitExtras(name: string): { title: string; extras: string[] } {
  const match = ITEM_NAME.exec(name);
  return match ? { title: match[1]!, extras: match[2]!.split(', ') } : { title: name, extras: [] };
}

/** Item já lançado → adicionais originais, para repetir o pedido. null = algum não existe mais. */
export function extrasFromName(name: string, extras?: MenuExtras | null): ExtraChoice[] | null {
  const choices = splitExtras(name).extras.map((label) => {
    const [, qty, title] = /^(?:(\d+)x )?(.+)$/.exec(label)!;
    const extra = extras?.items.find((e) => e.active && e.name === title);
    return extra ? { id: extra.id, qty: Number(qty ?? 1) } : null;
  });
  return choices.every(Boolean) ? (choices as ExtraChoice[]) : null;
}

/** Vírgula, parênteses e "+" separam os adicionais no nome do item: não podem fazer parte do nome de um deles. */
export const cleanExtraName = (name: string) => name.replace(/[,()+]/g, ' ').replace(/\s+/g, ' ').trim();
