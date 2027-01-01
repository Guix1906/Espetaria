import { productFlavors } from '../../lib/productAvailability';
import type { Product } from '../../types/domain';

/**
 * Sabores que têm e que estão em falta (só Sanduba, 01/01, pedido do dono). Contas puras, testadas.
 * A descrição diz só o que TEM ("Sabores: Coca-Cola, Jesus"): é de lá que cardápio, garçom, painel e robô leem.
 * `flavor_list` guarda a lista inteira, para o que faltou continuar na tela e voltar com um toque.
 */
type P = Pick<Product, 'id' | 'name' | 'description' | 'available' | 'active' | 'tracks_stock' | 'flavor_list'>;
export interface FlavorUpdate { id: string; description?: string; available: boolean; flavor_list?: string[] }

const LINE = /((?:sabor(?:es)?|bebidas?)\s*:\s*)([^\n.]+)/i;
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const same = (a: string, b: string) => plain(a) === plain(b);
const has = (list: string[], flavor: string) => list.some((f) => same(f, flavor));

/** Combo escreve "Bebida: Suco de Goiaba, Refrigerante Mini": segue as bebidas, não é marcado à mão. */
export const isComboDrink = (p: Pick<P, 'description'>) => /bebidas?\s*:/i.test(p.description ?? '');
export const isJuice = (p: Pick<P, 'name'>) => /suco|refresco|jarra/i.test(p.name);

/** Lista inteira: a guardada mais o que alguém escreveu na descrição depois. */
export function allFlavors(p: P): string[] {
  const written = productFlavors(p.description);
  const saved = p.flavor_list ?? [];
  return [...saved, ...written.filter((f) => !has(saved, f))];
}
/** O que o cliente consegue pedir agora. */
export const flavorsOn = (p: P) => (p.available ? productFlavors(p.description) : []);
export const isFlavorOn = (p: P, flavor: string) => has(flavorsOn(p), flavor);

const withFlavors = (description: string | null, flavors: string[]) => {
  const text = description ?? '';
  // Produto que ainda não tinha sabor nenhum (Schweppes): a linha nasce no fim da descrição
  return LINE.test(text) ? text.replace(LINE, (_all, label: string) => label + flavors.join(', ')) : [text.trim(), `Sabores: ${flavors.join(', ')}`].filter(Boolean).join('\n');
};

/** Deixa ligados só os sabores de `on`. Faltou o último: o produto inteiro fica em falta (sem sabor nenhum ele seria pedido sem escolher). */
function keep(p: P, on: string[]): FlavorUpdate {
  const list = allFlavors(p);
  const next = list.filter((f) => has(on, f));
  return next.length ? { id: p.id, description: withFlavors(p.description, next), available: true, flavor_list: list } : { id: p.id, available: false, flavor_list: list };
}

const apply = (products: P[], updates: FlavorUpdate[]): P[] => products.map((p) => { const u = updates.find((x) => x.id === p.id); return u ? { ...p, ...u } : p; });

/** As bebidas dos combos acompanham: "Suco de Goiaba" segue a goiaba, "Refrigerante Mini" segue o produto. Pausado ou excluído em Produtos = não oferece. */
function followCombos(products: P[]): { updates: FlavorUpdate[]; stuck: string[] } {
  const drinks = products.filter((p) => !isComboDrink(p));
  const exists = (option: string): boolean | null => {
    const juice = option.match(/^suco de (.+)$/i)?.[1];
    if (juice) {
      const all = drinks.filter((p) => isJuice(p) && has(allFlavors(p), juice));
      // O suco do combo é um copo: se só a jarra ainda tem a fruta, o combo não promete
      const glass = all.filter((p) => !/jarra/i.test(p.name));
      const sellers = glass.length ? glass : all;
      return sellers.some((p) => p.active && isFlavorOn(p, juice));
    }
    const product = drinks.find((p) => same(p.name, option));
    return product ? product.active && product.available : null;
  };
  const updates: FlavorUpdate[] = [];
  const stuck: string[] = [];
  for (const combo of products.filter((p) => p.active && isComboDrink(p))) {
    const list = allFlavors(combo);
    const now = productFlavors(combo.description);
    const next = list.filter((option) => exists(option) ?? has(now, option));
    // Sem bebida nenhuma o combo não pode ser escolhido: fica como está e a tela avisa
    if (!next.length) { stuck.push(combo.name); continue; }
    if (next.length === now.length && next.every((f) => has(now, f))) continue;
    updates.push({ id: combo.id, description: withFlavors(combo.description, next), available: combo.available, flavor_list: list });
  }
  return { updates, stuck };
}

export interface FlavorChange { updates: FlavorUpdate[]; /** Combos que ficariam sem bebida nenhuma. */ stuck: string[] }
function settle(products: P[], updates: FlavorUpdate[]): FlavorChange {
  const combos = followCombos(apply(products, updates));
  return { updates: [...updates, ...combos.updates], stuck: combos.stuck };
}

/** Pausou, voltou, excluiu ou editou um produto: só acerta as bebidas dos combos. */
export const syncCombos = (products: P[]): FlavorChange => settle(products, []);

/** Liga ou desliga um sabor de um produto. */
export function toggleFlavor(products: P[], id: string, flavor: string, on: boolean): FlavorChange {
  const p = products.find((x) => x.id === id);
  if (!p) return { updates: [], stuck: [] };
  const current = flavorsOn(p).filter((f) => !same(f, flavor));
  return settle(products, [keep(p, on ? [...current, flavor] : current)]);
}

/** Faltou a fruta em um suco, mas outro continua vendendo (copo × jarra): nomes para avisar quem tocou. */
export function stillSelling(products: P[], id: string, flavor: string): string[] {
  const me = products.find((p) => p.id === id);
  if (!me || !isJuice(me)) return [];
  return products.filter((p) => p.id !== id && p.active && isJuice(p) && !isComboDrink(p) && isFlavorOn(p, flavor)).map((p) => p.name);
}

/** Suco é pela fruta: falta goiaba, some do copo, da jarra e dos combos de uma vez. */
export function toggleJuice(products: P[], flavor: string, on: boolean): FlavorChange {
  const updates = products.filter((p) => isJuice(p) && !isComboDrink(p) && !p.tracks_stock && has(allFlavors(p), flavor) && isFlavorOn(p, flavor) !== on)
    .map((p) => keep(p, on ? [...flavorsOn(p), flavor] : flavorsOn(p).filter((f) => !same(f, flavor))));
  return settle(products, updates);
}

/** Água, Schweppes...: sem sabor, a caixinha é o produto. */
export const toggleProduct = (products: P[], id: string, on: boolean): FlavorChange => settle(products, [{ id, available: on }]);

/** Vírgula, ponto e " e " separam sabores na descrição: não podem fazer parte do nome. */
export function flavorProblem(p: P, flavor: string): string | null {
  const name = flavor.trim();
  if (name.length < 2) return 'Escreva o nome do sabor.';
  if (name.length > 40 || /[,.:\n]|\se\s/i.test(name)) return 'Escreva um sabor por vez, sem vírgula nem ponto.';
  return has(allFlavors(p), name) ? 'Esse sabor já está na lista.' : null;
}
export function addFlavor(products: P[], id: string, flavor: string): FlavorChange {
  const p = products.find((x) => x.id === id)!;
  return settle(products, [keep({ ...p, flavor_list: [...allFlavors(p), flavor.trim()] }, [...flavorsOn(p), flavor.trim()])]);
}
/** Tira da lista de vez. Só para sabor já desmarcado. */
export function removeFlavor(products: P[], id: string, flavor: string): FlavorChange {
  const p = products.find((x) => x.id === id)!;
  return { updates: [{ id, available: p.available, flavor_list: allFlavors(p).filter((f) => !same(f, flavor)) }], stuck: [] };
}

export interface FlavorGroups { juices: string[]; flavored: P[]; plain: P[] }
/** O que aparece na tela: sucos pela fruta, bebidas e picolés com sabores, e as bebidas sem sabor. */
export function flavorGroups(products: P[], isDrink: (p: P) => boolean): FlavorGroups {
  const mine = products.filter((p) => p.active && !p.tracks_stock && !isComboDrink(p));
  const juices: string[] = [];
  mine.filter((p) => isJuice(p)).forEach((p) => allFlavors(p).forEach((f) => { if (!has(juices, f)) juices.push(f); }));
  return {
    juices: juices.sort((a, b) => a.localeCompare(b, 'pt-BR')),
    flavored: mine.filter((p) => !isJuice(p) && allFlavors(p).length > 0),
    plain: mine.filter((p) => isDrink(p) && !allFlavors(p).length),
  };
}
export const isJuiceOn = (products: P[], flavor: string) => products.some((p) => p.active && isJuice(p) && !isComboDrink(p) && isFlavorOn(p, flavor));

/** Sacola do cliente: sabor escolhido que acabou enquanto ele pedia. A observação começa pelo sabor. */
export function goneFlavor(current: P, notes: string | null | undefined): string | null {
  const gone = allFlavors(current).filter((f) => !isFlavorOn(current, f));
  return (notes ?? '').split(',').map((n) => n.trim()).find((n) => has(gone, n)) ?? null;
}
