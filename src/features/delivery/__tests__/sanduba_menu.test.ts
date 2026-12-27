import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DeliveryOrder } from '../../../types/domain';
import { LOW_RES_PHOTOS, PIZZA_CUTOUTS, goodPhoto, groupFamilies, isCompactCategory, pizzaBackground, pizzaImage, pizzaToppings, splitPizzaName, topPicks } from '../sanduba/art';
import { sceneFor } from '../sanduba/SandubaOrderStatus';
import { SCENES } from '../sanduba/scenes';

const dir = 'public/menu-sanduba';
/** Largura do WebP, lida do cabeçalho do arquivo. */
function webpWidth(file: string): number {
  const b = readFileSync(file);
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return b.readUInt16LE(26) & 0x3fff;
  if (kind === 'VP8L') return (b.readUInt32LE(21) & 0x3fff) + 1;
  return b.readUIntLE(24, 3) + 1;
}

describe('fotos do cardápio do Sanduba', () => {
  it('a lista de fotos ruins bate com os arquivos: trocou a foto, tem que sair da lista', () => {
    const small = readdirSync(dir).filter((f) => f.endsWith('.webp') && webpWidth(`${dir}/${f}`) < 500).map((f) => f.replace('.webp', ''));
    expect([...LOW_RES_PHOTOS].sort()).toEqual(small.sort());
  });
  it('todo recorte de pizza existe nos dois tamanhos', () => {
    for (const name of PIZZA_CUTOUTS) {
      expect(existsSync(`${dir}/pizza/${name}.webp`), name).toBe(true);
      expect(existsSync(`${dir}/pizza/s/${name}.webp`), name).toBe(true);
    }
  });
  it('foto borrada não aparece; foto nova enviada pelo painel aparece', () => {
    expect(goodPhoto({ image_url: '/menu-sanduba/combo-galera.webp' })).toBeNull();
    expect(goodPhoto({ image_url: '/menu-sanduba/tradicional.webp' })).toBe('/menu-sanduba/tradicional.webp');
    expect(goodPhoto({ image_url: 'https://x.supabase.co/storage/texas.webp' })).toBe('https://x.supabase.co/storage/texas.webp');
    expect(goodPhoto({ image_url: null })).toBeNull();
  });
  it('pizza usa o recorte, a foto nova ou a massa desenhada', () => {
    expect(pizzaImage({ image_url: '/menu-sanduba/lampiao.webp' }, true)).toBe('/menu-sanduba/pizza/s/lampiao.webp');
    expect(pizzaBackground({ name: 'Nova', image_url: 'https://x/nova.webp' })).toBe('url("https://x/nova.webp")');
    expect(pizzaBackground({ name: 'Chocolate com Banana', image_url: '/menu-sanduba/chocolate-com-banana.webp' })).toContain('/menu-sanduba/chocolate-com-banana.webp');
    expect(pizzaBackground({ name: 'Chocolate Novo', image_url: null })).toContain('radial-gradient');
  });
});

describe('abas do cardápio do Sanduba', () => {
  it('junta os tipos de pizza, hambúrguer e combo sem perder nenhum grupo', () => {
    const names = ['Pizzas Premium', 'Pizzas Tradicionais', 'Pizzas Doces', 'Hambúrgueres', 'Hambúrgueres Especiais', 'Combos', 'Combos Casados (Refri Grátis)', 'Batatas e Porções', 'Esfirras', 'Bebidas'];
    const families = groupFamilies(names.map((name) => ({ name })));
    expect(families.map((f) => f.name)).toEqual(['Pizzas', 'Hambúrgueres', 'Combos', 'Batatas e Porções', 'Esfirras', 'Bebidas']);
    expect(families.flatMap((f) => f.groups.map((g) => g.name))).toEqual(names);
  });
  it('separa tamanho e sabores no nome da pizza', () => {
    expect(splitPizzaName('Pizza Grande: Lampião + Churrasco')).toEqual({ title: 'Pizza Grande', detail: '1/2 Lampião, 1/2 Churrasco' });
    expect(splitPizzaName('Pizza Fatia 25 cm: Camarão')).toEqual({ title: 'Pizza Fatia 25 cm', detail: 'Camarão' });
    expect(splitPizzaName('Texas')).toEqual({ title: 'Texas', detail: null });
  });
});

describe('lista mais curta e mais pedidos', () => {
  it('na lista a pizza mostra só o que a diferencia', () => {
    expect(pizzaToppings('Massa semi-italiana, molho, mussarela, carne seca, queijo coalho e mel.')).toBe('Carne seca, queijo coalho e mel.');
    expect(pizzaToppings('Massa semi-italiana, molho e quatro queijos.')).toBe('Quatro queijos.');
    expect(pizzaToppings('Molho artesanal, mussarela, presunto e milho.')).toBe('Presunto e milho.');
    expect(pizzaToppings('Molho, mussarela e abacaxi.')).toBe('Mussarela e abacaxi.');
    expect(pizzaToppings('Massa semi-italiana, mussarela, chocolate e banana.')).toBe('Mussarela, chocolate e banana.');
    expect(pizzaToppings('Sem queijo. Massa semi-italiana, molho artesanal de tomate, muita calabresa fatiada e orégano.')).toBe('Sem queijo. Muita calabresa fatiada e orégano.');
    expect(pizzaToppings('Camarão temperado com queijo derretido.')).toBe('Camarão temperado com queijo derretido.');
    expect(pizzaToppings(null)).toBe('');
  });
  it('só bebida, paleta e sorvete ficam na lista compacta', () => {
    expect(['Bebidas', 'Paletas e Picolés', 'Sorvetes', 'Pizzas Doces', 'Massas', 'Combos'].filter(isCompactCategory)).toEqual(['Bebidas', 'Paletas e Picolés', 'Sorvetes']);
  });
  it('mais pedidos: na ordem das vendas, sem bebida nem esgotado, e só com quatro itens ou mais', () => {
    const groups = [{ name: 'Hambúrgueres', items: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })) }, { name: 'Bebidas', items: [{ id: 'refri' }] }];
    const ids = (list: string[], out = '') => topPicks(list, groups, (p) => p.id !== out).map((t) => t.product.id);
    expect(ids(['refri', 'c', 'a', 'sumiu', 'e', 'b'])).toEqual(['c', 'a', 'e', 'b']);
    expect(ids(['c', 'a', 'e', 'b'], 'a')).toEqual([]);
    expect(ids([])).toEqual([]);
  });
});

describe('desenho de cada etapa do pedido', () => {
  const order = (status: string, order_type = 'DELIVERY') => ({ status, order_type, notes: null, items: [], created_at: '2026-12-22T21:00:00Z' }) as unknown as DeliveryOrder;
  it('entrega', () => {
    expect(['AWAITING_PAYMENT', 'CONFIRMED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED'].map((s) => sceneFor(order(s)))).toEqual(['received', 'confirmed', 'preparing', 'ready', 'onWay', 'done']);
  });
  it('retirada não passa pela moto', () => {
    expect(['CONFIRMED', 'PREPARING', 'READY', 'DELIVERED'].map((s) => sceneFor(order(s, 'PICKUP')))).toEqual(['confirmed', 'preparing', 'ready', 'done']);
  });
  it('todo desenho é um SVG completo', () => {
    for (const scene of Object.values(SCENES)) expect(scene.art()).toMatch(/^<svg[\s\S]+<\/svg>$/);
  });
});
