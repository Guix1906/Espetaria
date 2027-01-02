import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { asksForFries, friesOptions } from '../sanduba/fries';
import { FriesSheet } from '../sanduba/FriesSheet';

const product = (id: string, name: string, price: number, category_id: string, description = '', more = {}) => ({ id, name, price, category_id, description, active: true, available: true, image_url: null, ...more }) as never;

describe('batata depois do prato', () => {
  it('pergunta em hambúrguer, pizza, hot dog, esfirra...; não no que já vem com batata nem em bebida', () => {
    expect(asksForFries({ name: 'Texas', description: 'Pão, 2 carnes, ovo e bacon.' }, 'Hambúrgueres')).toBe(true);
    expect(asksForFries({ name: 'Duplo Caramelado', description: null }, 'Hambúrgueres Caramelizados')).toBe(true);
    // Pão de batata e batata palha não contam como porção
    expect(asksForFries({ name: 'Costela', description: 'Pão de batata, carne de costela 180 g.' }, 'Hambúrgueres')).toBe(true);
    expect(asksForFries({ name: 'Meu Tudão', description: 'Pão, 3 carnes, batata palha e maionese.' }, 'Hambúrgueres Especiais')).toBe(true);
    expect(asksForFries({ name: 'Combo Minis', description: '3 mini hambúrgueres, batata palha e batata.' }, 'Hambúrgueres Especiais')).toBe(false);
    expect(asksForFries({ name: 'Barca do Del', description: '3 mini hambúrgueres, batata com cheddar.' }, 'Hambúrgueres Especiais')).toBe(false);
    expect(asksForFries({ name: 'Combo Texas', description: 'Texas + batata.' }, 'Combos')).toBe(false);
    for (const category of ['Pizzas Tradicionais', 'Esfirras', 'Refeições', 'Massas']) expect(asksForFries({ name: 'Item', description: null }, category)).toBe(true);
    expect(asksForFries({ name: 'Dog Tradicional', description: 'Pão, salsicha e batata palha.' }, 'Hot Dogs')).toBe(true);
    // Batata na cobertura da pizza não é a porção
    expect(asksForFries({ name: 'Pizza Família: Alcatra com Fritas', description: 'Massa, alcatra e batata frita.' }, 'Pizzas Premium')).toBe(true);
    for (const category of ['Bebidas', 'Paletas e Picolés', 'Sorvetes', 'Batatas e Porções']) expect(asksForFries({ name: 'Item', description: null }, category)).toBe(false);
    expect(asksForFries({ name: 'Texas', description: null }, undefined)).toBe(false);
  });

  it('já pôs batata nos adicionais: não pergunta de novo', () => {
    expect(asksForFries({ name: 'Texas (+ Bacon, Batata 100 g)', description: null }, 'Hambúrgueres')).toBe(false);
    expect(asksForFries({ name: 'Texas (+ Bacon)', description: null }, 'Hambúrgueres')).toBe(true);
  });

  it('mostra só as batatas à venda, da mais barata para a mais cara', () => {
    const products = [
      product('a', 'Batata Nordestina', 50, 'b'), product('b', 'Alcatra com Fritas', 40, 'b', 'Batata, alcatra.'), product('c', 'Porção de Cebola Empanada', 30, 'b', 'Cebolas empanadas.'),
      product('d', 'Porção de Batata Simples', 25, 'b'), product('e', 'Batata P', 15, 'b', '', { available: false }), product('f', 'Batatão do Del Médio', 80, 'b', 'Fritas e cheddar.'),
      product('g', 'Alcatra com Fritas', 25, 'z', 'Massa, alcatra e batata frita.'), product('h', 'Batata antiga', 10, 'b', '', { active: false }),
    ];
    const names: Record<string, string> = { b: 'Batatas e Porções', z: 'Pizzas Premium' };
    expect(friesOptions(products, (id) => names[id], (p) => p.available).map((p) => p.id)).toEqual(['d', 'b', 'a', 'f']);
  });

  it('a janela diz o que já entrou e deixa seguir sem', () => {
    const html = renderToStaticMarkup(<FriesSheet dish="Texas" options={[product('d', 'Porção de Batata Simples', 25, 'b', 'Batata frita, 200 g.')]} onClose={() => {}} onAdd={() => null} />).replace(/\u00a0/g, ' ');
    for (const text of ['Quer batata junto?', 'Texas já está na sacola.', '>Batata Simples<', 'R$ 25,00', 'Seguir sem batata']) expect(html).toContain(text);
  });
});
