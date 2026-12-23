import { menuFlavors } from '../../../lib/productAvailability';
import { productFlavors } from '../../../lib/productAvailability';
import { describe, expect, it } from 'vitest';
import type { Product } from '../../../types/domain';
import { categoryOf, comboNotes, parseComboNotes, sheetLines } from '../PublicMenuApp';

const drink = (name: string, description?: string) => categoryOf({ type: 'BEBIDA', name, description } as Product);

describe('grupos de bebidas do cardápio', () => {
  it('bebida com álcool na descrição não fica em Sem álcool', () => {
    expect(drink('Lagoa azul', 'Vodka Smirnoff, curaçau blue, limão taiti e Sprite')).toBe('Drinks e doses');
    expect(drink('Caipiveja', 'Cerveja, vodka Smirnoff, limão taiti')).toBe('Drinks e doses');
  });
  it('mantém cervejas e bebidas sem álcool', () => {
    expect(drink('Skol 600ml')).toBe('Cervejas');
    expect(drink('Refrigerante lata')).toBe('Sem álcool');
    expect(drink('Soda italiana morango')).toBe('Sem álcool');
  });
});

describe('observação do combo', () => {
  it('junta arroz, o que saiu e o texto do cliente', () => {
    expect(comboNotes('Baião de Dois', ['Farofa', 'Purê'], ' pouco sal ')).toBe('Baião de Dois, Sem farofa, Sem purê, pouco sal');
    expect(comboNotes(null, [], '')).toBe('');
  });
});

describe('editar item da sacola', () => {
  it('recupera arroz, o que saiu e a observação', () => {
    expect(parseComboNotes('Baião de Dois, Sem farofa, pouco sal', ['Baião de Dois'])).toEqual({ rice: 'Baião de Dois', removed: ['Farofa'], notes: 'pouco sal' });
    expect(parseComboNotes('', [])).toEqual({ rice: null, removed: [], notes: '' });
  });
});

describe('sabores do produto', () => {
  it('lê os sabores da descrição', () => {
    expect(productFlavors('Sabores: Coca-Cola, Guaraná e Fanta')).toEqual(['Coca-Cola', 'Guaraná', 'Fanta']);
    expect(productFlavors('Lata 350ml gelada')).toEqual([]);
    expect(productFlavors('Texas (pão, 2 carnes) + batata.\nBebida: Refrigerante Mini, Suco de Caju')).toEqual(['Refrigerante Mini', 'Suco de Caju']);
    expect(productFlavors('Hambúrguer acompanhado de batata e bebida.')).toEqual([]);
    expect(productFlavors(null)).toEqual([]);
  });
});

describe('sabores de suco no cardápio', () => {
  const juices = ['Goiaba', 'Caju'];
  it('usa a lista do dia nos sucos, menos quando o nome já diz o sabor', () => {
    expect(menuFlavors({ name: 'Sucos' }, juices)).toEqual(juices);
    expect(menuFlavors({ name: 'Jarra de suco' }, juices)).toEqual(juices);
    expect(menuFlavors({ name: 'Suco de maracujá' }, juices)).toEqual([]);
    expect(menuFlavors({ name: 'Picanha' }, juices)).toEqual([]);
  });
});

describe('escolha por unidade no cardápio', () => {
  it('dois Completos com arroz diferente viram duas linhas, com o ponto e o que foi tirado', () => {
    expect(sheetLines(2, ['Baião de Dois', 'Arroz Branco'], 'AO_PONTO', ['Farofa'], 'pouco sal')).toEqual([
      { qty: 1, doneness: 'AO_PONTO', notes: 'Baião de Dois, Sem farofa, pouco sal' },
      { qty: 1, doneness: 'AO_PONTO', notes: 'Arroz Branco, Sem farofa, pouco sal' },
    ]);
  });
  it('mesma escolha soma; sem escolha fica uma linha', () => {
    expect(sheetLines(3, ['Arroz Branco', 'Arroz Branco', 'Sem arroz'], null, [], '')).toEqual([
      { qty: 2, doneness: null, notes: 'Arroz Branco' },
      { qty: 1, doneness: null, notes: 'Sem arroz' },
    ]);
    expect(sheetLines(2, [], 'BEM_PASSADA', [], '')).toEqual([{ qty: 2, doneness: 'BEM_PASSADA', notes: '' }]);
  });
});
