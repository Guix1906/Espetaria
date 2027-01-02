import { splitExtras } from '../../../lib/extras';
import type { Product } from '../../../types/domain';

/**
 * Batata depois do hambúrguer (Sanduba, 01/01, pedido do dono): quem põe um hambúrguer na sacola vê as batatas do cadastro.
 * Nada aqui é lista fixa: batata nova, preço novo ou batata pausada em Produtos muda a janela sozinha.
 */
type Item = Pick<Product, 'name' | 'description'>;
const plain = (text?: string | null) => (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "Pão de batata" e "batata palha" não são a porção de batata. */
const FRIES = /batata|fritas/;
const mentionsFries = (text?: string | null) => FRIES.test(plain(text).replace(/pao de batatas?|batatas? palha|pure de batatas?/g, ''));

/** Hambúrguer que não vem com batata (a Barca do Del e o Combo Minis já vêm) e sem batata nos adicionais. */
export const asksForFries = (burger: Item, categoryName?: string) =>
  plain(categoryName).includes('hamburguer') && !mentionsFries(burger.description) && !splitExtras(burger.name).extras.some(mentionsFries);

/** Batatas à venda agora, da mais barata para a mais cara. */
export const friesOptions = (products: Product[], categoryName: (id: string) => string | undefined, canSell: (p: Product) => boolean): Product[] =>
  products.filter((p) => p.active && p.price > 0 && /batata|porc/.test(plain(categoryName(p.category_id))) && (mentionsFries(p.name) || mentionsFries(p.description)) && canSell(p))
    .sort((a, b) => a.price - b.price);
