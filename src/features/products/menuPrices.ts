import { create } from 'zustand';
import { flavorLabel, flavorPrice } from '../../lib/pizza';
import { productSync } from '../../lib/productSync';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useStockStore } from '../../stores/useStockStore';
import type { MenuExtras, PizzaSize, Product } from '../../types/domain';

/**
 * Produtos → Preços (31/12, pedido do dono, só Sanduba do Del): todos os valores do cardápio em uma lista.
 * Cada campo tem uma chave: `p:<produto>` (preço do produto, e a fatia da pizza), `z:<tamanho>:<sabor>` e `e:<adicional>`.
 * Só o que mudou é gravado, em cima do que está no banco agora: duas pessoas mexendo não apagam o trabalho uma da outra.
 */
export const productKey = (id: string) => `p:${id}`;
export const extraKey = (id: string) => `e:${id}`;
/** Tamanho sem tabela de preços (a fatia) usa o preço do próprio produto. */
export const sizeKey = (size: PizzaSize, productId: string) => (size.prices ? `z:${size.id}:${productId}` : productKey(productId));

export interface MenuPrices { products: Product[]; sizes?: PizzaSize[] | null; extras?: MenuExtras | null }
export type PriceDraft = Record<string, string>;
/** `to` 0 = sabor não vendido naquele tamanho. */
export interface PriceChange { key: string; label: string; from: number; to: number }

export const priceText = (value: number) => (value > 0 ? value.toFixed(2).replace('.', ',') : '');

/** "22", "22,5", "22.90" ou "1.055,00" → número; vazio ou zero → 0; o resto → NaN (nunca adivinha). */
export function parseMenuPrice(text: string): number {
  const clean = text.replace(/R\$|\s/g, '');
  if (!clean) return 0;
  if (/^\d+(\.\d{1,2})?$/.test(clean)) return Number(clean);
  if (/^(\d+|\d{1,3}(\.\d{3})+)(,\d{0,2})?$/.test(clean)) return Number(clean.replace(/\./g, '').replace(',', '.'));
  return NaN;
}

/** Nome e preço de hoje de um campo. null = o produto, tamanho ou adicional não existe mais. */
export function currentPrice(key: string, menu: MenuPrices): { label: string; price: number } | null {
  const [kind, a, b] = key.split(':');
  if (kind === 'e') {
    const extra = menu.extras?.items.find((e) => e.id === a);
    return extra ? { label: extra.name, price: extra.price } : null;
  }
  const product = menu.products.find((p) => p.id === (kind === 'z' ? b : a));
  if (!product) return null;
  if (kind === 'p') return { label: product.name, price: Number(product.price) };
  const size = menu.sizes?.find((s) => s.id === a);
  return size ? { label: `Pizza ${flavorLabel(product.name)}, ${size.label}`, price: flavorPrice(size, product) ?? 0 } : null;
}

/** O que mudou de verdade e os nomes com valor que não dá para salvar. Só pizza por tamanho pode ficar em branco. */
export function reviewPrices(draft: PriceDraft, menu: MenuPrices): { changes: PriceChange[]; invalid: string[] } {
  const changes: PriceChange[] = [];
  const invalid: string[] = [];
  for (const [key, text] of Object.entries(draft)) {
    const now = currentPrice(key, menu);
    if (!now) continue;
    const to = parseMenuPrice(text);
    if (Number.isNaN(to) || (to === 0 && !key.startsWith('z:'))) invalid.push(now.label);
    else if (to !== now.price) changes.push({ key, label: now.label, from: now.price, to });
  }
  return { changes, invalid };
}

/** Diferença grande demais costuma ser vírgula esquecida (2200 no lugar de 22,00): a tela pergunta antes de salvar. */
export const oddChanges = (changes: PriceChange[]) => changes.filter(({ from, to }) => from > 0 && to > 0 && (to >= from * 3 || to <= from / 3));

/** Põe os preços novos nos tamanhos e adicionais, sem tocar no resto. */
export function mergeSettingsPrices(changes: PriceChange[], sizes?: PizzaSize[] | null, extras?: MenuExtras | null) {
  const next = new Map(changes.map((c) => [c.key, c.to]));
  return {
    pizza_sizes: sizes?.map((s) => {
      if (!s.prices) return s;
      const own = changes.flatMap((c) => (c.key.startsWith(`z:${s.id}:`) ? [[c.key.slice(s.id.length + 3), c.to] as const] : []));
      return own.length ? { ...s, prices: { ...s.prices, ...Object.fromEntries(own) } } : s;
    }),
    menu_extras: extras && { ...extras, items: extras.items.map((e) => ({ ...e, price: next.get(extraKey(e.id)) ?? e.price })) },
  };
}

async function saveSettingsPrices(changes: PriceChange[]): Promise<boolean> {
  const { settings, updateSettings, loadRemoteSettings } = useSettingsStore.getState();
  const pick = (sizes?: PizzaSize[] | null, extras?: MenuExtras | null) => {
    const merged = mergeSettingsPrices(changes, sizes, extras);
    return {
      ...(changes.some((c) => c.key.startsWith('z:')) ? { pizza_sizes: merged.pizza_sizes } : {}),
      ...(changes.some((c) => c.key.startsWith('e:')) ? { menu_extras: merged.menu_extras } : {}),
    };
  };
  if (!isSupabaseConfigured) { updateSettings(pick(settings.pizza_sizes, settings.menu_extras)); return true; }
  const { data } = await supabase.from('restaurant_settings').select('id,pizza_sizes,menu_extras').limit(1).maybeSingle();
  if (!data) return false;
  // Sem permissão o banco não dá erro, só não grava nada: por isso confere a linha devolvida
  const { data: saved, error } = await supabase.from('restaurant_settings').update(pick(data.pizza_sizes, data.menu_extras)).eq('id', data.id).select('id');
  if (error || !saved?.length) return false;
  await loadRemoteSettings();
  return true;
}

/** Grava um por um (tudo junto já travou o banco em 26/12) e para na primeira falha. Devolve as chaves salvas. */
export async function savePrices(changes: PriceChange[]): Promise<string[]> {
  const saved: string[] = [];
  const prices: Record<string, number> = {};
  const products = changes.filter((c) => c.key.startsWith('p:'));
  for (const change of products) {
    const id = change.key.slice(2);
    if (!(await productSync.update(id, { price: change.to }))) break;
    prices[id] = change.to;
    saved.push(change.key);
  }
  if (saved.length) useStockStore.getState().applyPrices(prices);
  const others = changes.filter((c) => !c.key.startsWith('p:'));
  if (others.length && saved.length === products.length && (await saveSettingsPrices(others))) saved.push(...others.map((c) => c.key));
  return saved;
}

const DRAFT_KEY = 'ponto_precos_digitados';
const loadDraft = (): PriceDraft => { try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? '{}') as PriceDraft; } catch { return {}; } };

/** Preços digitados e ainda não salvos: continuam aqui se a pessoa trocar de tela ou o sistema se atualizar. */
export const usePriceDraft = create<{ draft: PriceDraft; setPrice: (key: string, text: string) => void; clear: (keys?: string[]) => void }>((set, get) => {
  const store = (draft: PriceDraft) => {
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* só em memória */ }
    set({ draft });
  };
  return {
    draft: loadDraft(),
    setPrice: (key, text) => store({ ...get().draft, [key]: text }),
    clear: (keys) => store(keys ? Object.fromEntries(Object.entries(get().draft).filter(([key]) => !keys.includes(key))) : {}),
  };
});
