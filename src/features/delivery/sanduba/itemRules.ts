/**
 * Regras do item escritas na descrição do cadastro (só Sanduba, só no cardápio do cliente):
 * linha "Carne: Gado, Frango" ou "Arroz: Temperado, Branco" vira pergunta obrigatória;
 * "Diga o sabor na observação" torna o texto obrigatório; "mínimo de 3 un." é cobrado na sacola.
 * A linha "Sabores:" / "Bebida:" continua em lib/productAvailability.
 */
interface Described { description?: string | null }

export interface ItemKind { label: 'Carne' | 'Arroz'; options: string[] }
const KIND = /^[ \t]*(carne|arroz)[ \t]*:[ \t]*(.+)$/im;

export function itemKind(product: Described): ItemKind | null {
  const match = (product.description ?? '').match(KIND);
  if (!match) return null;
  const options = match[2]!.replace(/\.\s*$/, '').split(',').map((o) => o.trim()).filter(Boolean);
  return options.length > 1 ? { label: match[1]!.toLowerCase() === 'carne' ? 'Carne' : 'Arroz', options } : null;
}

/** Frango não tem ponto da carne. */
export const hasNoDoneness = (kind: string | null) => /^frango$/i.test(kind ?? '');

/** Sorvete sem lista de sabores: o cliente precisa escrever. */
const WRITE_FLAVOR = /\s*Diga o sabor na observa[çc][ãa]o\.?/i;
export const mustWriteFlavor = (product: Described) => WRITE_FLAVOR.test(product.description ?? '');

const OPTION_LINE = /^[ \t]*(sabor(?:es)?|bebidas?|carne|arroz)[ \t]*:.*$/gim;
const tidy = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

/** Texto da janela do produto: as opções já aparecem em botões logo abaixo, não precisa repetir. */
export const sheetText = (description?: string | null) => tidy((description ?? '').replace(OPTION_LINE, '').replace(WRITE_FLAVOR, ''));

/** Texto da lista: a relação de opções vira "Bebida à escolha." (nas bebidas e picolés, em que é o texto todo, fica como está). */
export function listText(description?: string | null) {
  const full = (description ?? '').trim();
  if (!sheetText(full) && !WRITE_FLAVOR.test(full)) return full;
  return tidy(full
    .replace(OPTION_LINE, (_line, label: string) => (/^bebida/i.test(label) ? 'Bebida à escolha.' : /^arroz/i.test(label) ? 'Arroz à escolha.' : /^sabor/i.test(label) ? 'Sabor à escolha.' : ''))
    .replace(WRITE_FLAVOR, '\nSabor à escolha.')).replace(/\n/g, ' ');
}

/** "Pedido mínimo de 3 unidades" (sempre) ou "(Delivery: mínimo de 3 un.)" (só na entrega). */
export function itemMinimum(product: Described): { min: number; deliveryOnly: boolean } | null {
  const text = product.description ?? '';
  const match = text.match(/m[ií]nimo de (\d+)\s*un/i);
  return match ? { min: Number(match[1]), deliveryOnly: /delivery\s*:?\s*m[ií]nimo/i.test(text) } : null;
}

interface MinProduct extends Described { id: string; name: string; category_id: string }

/**
 * O que falta para o mínimo. Produtos da mesma categoria com a mesma regra somam juntos:
 * 3 esfirras de sabores diferentes já valem.
 */
export function missingMinimums(cart: { product: MinProduct; quantity: number }[], products: MinProduct[], categoryName: (id: string) => string | undefined): { text: string; deliveryOnly: boolean }[] {
  const groups = new Map<string, { product: MinProduct; min: number; deliveryOnly: boolean; have: number }>();
  for (const line of cart) {
    const rule = itemMinimum(line.product);
    if (!rule) continue;
    const key = `${line.product.category_id}|${rule.min}|${rule.deliveryOnly}`;
    const group = groups.get(key) ?? { product: line.product, ...rule, have: 0 };
    group.have += line.quantity;
    groups.set(key, group);
  }
  return [...groups.values()].filter((g) => g.have < g.min).map(({ product, min, deliveryOnly, have }) => {
    const siblings = products.filter((p) => p.category_id === product.category_id && itemMinimum(p)?.min === min && itemMinimum(p)?.deliveryOnly === deliveryOnly);
    const mixed = siblings.length > 1;
    const left = min - have;
    return {
      deliveryOnly,
      text: `${(mixed && categoryName(product.category_id)) || product.name}: mínimo de ${min}${deliveryOnly ? ' para entrega' : ''}${mixed ? ', pode misturar os sabores' : ''}. ${left === 1 ? 'Falta 1.' : `Faltam ${left}.`}`,
    };
  });
}
