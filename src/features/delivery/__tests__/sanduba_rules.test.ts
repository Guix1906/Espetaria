import { describe, expect, it } from 'vitest';
import { hasNoDoneness, itemKind, itemMinimum, listText, missingMinimums, mustWriteFlavor, sheetText } from '../sanduba/itemRules';
import { matchesSearch, searchWords } from '../sanduba/search';

const MENU = [
  { name: 'Pizza de Camarão', description: 'Camarão temperado com queijo derretido.', category: 'Pizzas Premium' },
  { name: 'Chocolate com Banana', description: 'Massa semi-italiana, mussarela, chocolate e banana.', category: 'Pizzas Doces' },
  { name: 'Hambúrguer + Alcatra', description: 'Pão de batata, salada e alcatra.', category: 'Hambúrgueres' },
  { name: 'Texas', description: 'Pão, 2 carnes, ovo.', category: 'Hambúrgueres' },
  { name: 'Trio Ternura', description: 'Tradicional + X Burguer (pão, carne) + batata + guaraná 1 L.', category: 'Combos Casados (Refri Grátis)' },
  { name: 'Dog do Del', description: 'Pão, carne, molho, 1 salsicha.', category: 'Hot Dogs' },
  { name: 'Esfirra de Carne', description: 'Massa aberta com mussarela e carne.', category: 'Esfirras' },
  { name: 'Água Mineral 500 ml', description: null, category: 'Bebidas' },
  { name: 'Refrigerante Lata 350 ml', description: 'Sabores: Coca-Cola, Guaraná', category: 'Bebidas' },
];
const find = (q: string) => MENU.filter((p) => matchesSearch(p, searchWords(q))).map((p) => p.name);

describe('busca do cardápio do Sanduba', () => {
  it('acha sem acento, sem hífen e no plural', () => {
    expect(find('camarao')).toEqual(['Pizza de Camarão']);
    expect(find('CAMARÃO')).toEqual(['Pizza de Camarão']);
    expect(find('agua')).toEqual(['Água Mineral 500 ml']);
    expect(find('guarana')).toEqual(['Trio Ternura', 'Refrigerante Lata 350 ml']);
    expect(find('coca cola')).toEqual(['Refrigerante Lata 350 ml']);
    expect(find('coca')).toEqual(['Refrigerante Lata 350 ml']);
    expect(find('esfirras')).toEqual(['Esfirra de Carne']);
  });
  it('entende o jeito comum de escrever e a categoria', () => {
    expect(find('hamburger')).toContain('Texas');
    expect(find('esfiha de carne')).toEqual(['Esfirra de Carne']);
    expect(find('cachorro quente')).toEqual(['Dog do Del']);
    expect(find('pizza doce')).toEqual(['Chocolate com Banana']);
    expect(find('x-burguer')).toEqual(['Trio Ternura']);
    expect(find('x burguer')).toEqual(['Trio Ternura']);
  });
  it('vazio mostra tudo e o que não existe não acha nada', () => {
    expect(find('  ')).toHaveLength(MENU.length);
    expect(find('sushi')).toEqual([]);
  });
});

describe('perguntas escritas na descrição', () => {
  const tradicional = { description: 'Pão, salada, carne (gado ou frango) e ovo.\nCarne: Gado, Frango' };
  const combo = { description: 'Tradicional (pão, salada, carne de gado ou frango) + batata.\nCarne: Gado, Frango\nBebida: Refrigerante Mini, Suco de Caju' };
  it('linha Carne ou Arroz vira pergunta; texto corrido não', () => {
    expect(itemKind(tradicional)).toEqual({ label: 'Carne', options: ['Gado', 'Frango'] });
    expect(itemKind(combo)?.options).toEqual(['Gado', 'Frango']);
    expect(itemKind({ description: 'Churrasco de picanha.\nArroz: Temperado, Branco, Baião' })?.options).toEqual(['Temperado', 'Branco', 'Baião']);
    expect(itemKind({ description: 'Pão, carne, molho e queijo.' })).toBeNull();
    expect(itemKind({ description: null })).toBeNull();
    expect(hasNoDoneness('Frango')).toBe(true);
    expect(hasNoDoneness('Gado')).toBe(false);
  });
  it('a janela não repete as opções e a lista resume', () => {
    expect(sheetText(combo.description)).toBe('Tradicional (pão, salada, carne de gado ou frango) + batata.');
    expect(listText(combo.description)).toBe('Tradicional (pão, salada, carne de gado ou frango) + batata. Bebida à escolha.');
    expect(listText('Sabores: Coca-Cola, Guaraná')).toBe('Sabores: Coca-Cola, Guaraná');
    expect(sheetText('Sabores: Coca-Cola, Guaraná')).toBe('');
    expect(listText(null)).toBe('');
  });
  it('sorvete sem lista de sabores exige o texto', () => {
    expect(mustWriteFlavor({ description: 'O melhor sorvete do Brasil. Diga o sabor na observação.' })).toBe(true);
    expect(sheetText('O melhor sorvete do Brasil. Diga o sabor na observação.')).toBe('O melhor sorvete do Brasil.');
    expect(listText('Diga o sabor na observação.')).toBe('Sabor à escolha.');
    expect(mustWriteFlavor({ description: 'Sabores: Limão, Pequi' })).toBe(false);
  });
});

describe('mínimo de 3', () => {
  const esfirra = (id: string) => ({ id, name: `Esfirra ${id}`, category_id: 'esf', description: 'Massa aberta. (Delivery: mínimo de 3 un.)' });
  const mini = { id: 'mini', name: 'Mini Burguer', category_id: 'ham', description: 'Pão, carne. Pedido mínimo de 3 unidades.' };
  const texas = { id: 'texas', name: 'Texas', category_id: 'ham', description: 'Pão, 2 carnes.' };
  const all = [esfirra('A'), esfirra('B'), mini, texas];
  const check = (cart: { product: typeof mini; quantity: number }[]) => missingMinimums(cart, all, (id) => (id === 'esf' ? 'Esfirras' : 'Hambúrgueres'));
  it('lê a regra do cadastro', () => {
    expect(itemMinimum(esfirra('A'))).toEqual({ min: 3, deliveryOnly: true });
    expect(itemMinimum(mini)).toEqual({ min: 3, deliveryOnly: false });
    expect(itemMinimum(texas)).toBeNull();
  });
  it('soma sabores diferentes de esfirra e avisa o que falta', () => {
    expect(check([{ product: esfirra('A'), quantity: 1 }, { product: esfirra('B'), quantity: 1 }])).toEqual([{ deliveryOnly: true, text: 'Esfirras: mínimo de 3 para entrega, pode misturar os sabores. Falta 1.' }]);
    expect(check([{ product: esfirra('A'), quantity: 1 }, { product: esfirra('B'), quantity: 2 }])).toEqual([]);
    expect(check([{ product: mini, quantity: 1 }, { product: texas, quantity: 5 }])).toEqual([{ deliveryOnly: false, text: 'Mini Burguer: mínimo de 3. Faltam 2.' }]);
    expect(check([{ product: texas, quantity: 1 }])).toEqual([]);
  });
});
