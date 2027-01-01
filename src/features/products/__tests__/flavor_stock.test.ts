import { describe, expect, it } from 'vitest';
import { menuFlavors, productFlavors } from '../../../lib/productAvailability';
import { addFlavor, allFlavors, flavorGroups, flavorProblem, goneFlavor, isFlavorOn, isJuiceOn, removeFlavor, stillSelling, syncCombos, toggleFlavor, toggleJuice, toggleProduct, type FlavorChange } from '../flavorStock';

const p = (id: string, name: string, description: string | null, extra = {}) => ({ id, name, description, available: true, active: true, tracks_stock: false, flavor_list: null as string[] | null, ...extra });
const menu = () => [
  p('lata', 'Refrigerante Lata 350 ml', 'Sabores: Coca-Cola, Guaraná Zero, Jesus'),
  p('mini', 'Refrigerante Mini', 'Sabores: Guaraná'),
  p('copo', 'Suco no Copo', 'Sabores: Acerola, Caju, Goiaba'),
  p('jarra', 'Jarra de Suco', 'Sabores: Acerola, Cajá, Goiaba'),
  p('caja', 'Suco de Cajá no Copo', 'Sabor: Cajá'),
  p('agua', 'Água Mineral 500 ml', null),
  p('combo', 'Combo Texas', 'Texas (pão, 2 carnes) + batata.\nBebida: Refrigerante Mini, Suco de Goiaba, Suco de Caju'),
];
type Menu = ReturnType<typeof menu>;
const run = (list: Menu, change: FlavorChange) => list.map((x) => ({ ...x, ...change.updates.find((u) => u.id === x.id) })) as Menu;
const get = (list: Menu, id: string) => list.find((x) => x.id === id)!;

describe('sabores em falta', () => {
  it('desmarcou: sai da descrição (o que todos leem) e continua na lista para voltar na mesma posição', () => {
    let m = run(menu(), toggleFlavor(menu(), 'lata', 'Guaraná Zero', false));
    expect(get(m, 'lata').description).toBe('Sabores: Coca-Cola, Jesus');
    expect(allFlavors(get(m, 'lata'))).toEqual(['Coca-Cola', 'Guaraná Zero', 'Jesus']);
    m = run(m, toggleFlavor(m, 'lata', 'Guaraná Zero', true));
    expect(get(m, 'lata').description).toBe('Sabores: Coca-Cola, Guaraná Zero, Jesus');
  });

  it('faltou o último: o produto fica em falta, e volta só com o que for marcado', () => {
    let m = menu();
    for (const f of ['Coca-Cola', 'Guaraná Zero', 'Jesus']) m = run(m, toggleFlavor(m, 'lata', f, false));
    expect(get(m, 'lata').available).toBe(false);
    expect(productFlavors(get(m, 'lata').description).length).toBeGreaterThan(0);
    m = run(m, toggleFlavor(m, 'lata', 'Coca-Cola', true));
    expect([get(m, 'lata').available, get(m, 'lata').description]).toEqual([true, 'Sabores: Coca-Cola']);
  });

  it('suco é pela fruta: copo, jarra e combo juntos, só onde a fruta existe', () => {
    let m = run(menu(), toggleJuice(menu(), 'Goiaba', false));
    expect(get(m, 'copo').description).toBe('Sabores: Acerola, Caju');
    expect(get(m, 'jarra').description).toBe('Sabores: Acerola, Cajá');
    expect(get(m, 'combo').description).toBe('Texas (pão, 2 carnes) + batata.\nBebida: Refrigerante Mini, Suco de Caju');
    expect(isJuiceOn(m, 'Goiaba')).toBe(false);
    m = run(m, toggleJuice(m, 'Goiaba', true));
    expect(m.map((x) => x.description)).toEqual(menu().map((x) => x.description));
    m = run(m, toggleJuice(m, 'Cajá', false));
    expect([get(m, 'caja').available, get(m, 'copo').description]).toEqual([false, 'Sabores: Acerola, Caju, Goiaba']);
  });

  it('refrigerante mini em falta sai do combo; combo nunca fica sem opção nem é ligado por aqui', () => {
    let m = run(menu(), toggleFlavor(menu(), 'mini', 'Guaraná', false));
    expect(menuFlavors(get(m, 'combo'), [])).toEqual(['Suco de Goiaba', 'Suco de Caju']);
    m = run(m, toggleJuice(m, 'Goiaba', false));
    const last = toggleJuice(m, 'Caju', false);
    expect(last.stuck).toEqual(['Combo Texas']);
    expect(get(run(m, last), 'combo').description).toContain('Bebida: Suco de Caju');
    const paused = menu().map((x) => (x.id === 'combo' ? { ...x, available: false } : x));
    expect(get(run(paused, toggleJuice(paused, 'Goiaba', false)), 'combo').available).toBe(false);
  });

  it('sem sabor, a caixinha é o produto', () => {
    expect(get(run(menu(), toggleProduct(menu(), 'agua', false)), 'agua').available).toBe(false);
  });

  it('incluir, recusar repetido ou com vírgula, e tirar da lista', () => {
    const lata = get(menu(), 'lata');
    expect(flavorProblem(lata, 'coca-cola')).toMatch(/já está/);
    expect(flavorProblem(lata, 'Fanta, Uva')).toMatch(/um sabor por vez/);
    expect(flavorProblem(lata, 'Fanta Uva')).toBeNull();
    let m = run(menu(), addFlavor(menu(), 'lata', ' Fanta Uva '));
    expect(get(m, 'lata').description).toBe('Sabores: Coca-Cola, Guaraná Zero, Jesus, Fanta Uva');
    m = run(m, toggleFlavor(m, 'lata', 'Jesus', false));
    m = run(m, removeFlavor(m, 'lata', 'Jesus'));
    expect(allFlavors(get(m, 'lata'))).toEqual(['Coca-Cola', 'Guaraná Zero', 'Fanta Uva']);
  });

  it('sabor escrito depois na descrição entra na lista como "tem"', () => {
    const edited = { ...get(menu(), 'lata'), flavor_list: ['Coca-Cola', 'Jesus'], description: 'Sabores: Coca-Cola, Sprite' };
    expect(allFlavors(edited)).toEqual(['Coca-Cola', 'Jesus', 'Sprite']);
    expect(['Coca-Cola', 'Jesus', 'Sprite'].map((f) => isFlavorOn(edited, f))).toEqual([true, false, true]);
  });

  it('no produto, copo e jarra são separados; o combo segue o copo e a tela avisa quem continua vendendo', () => {
    const m = run(menu(), toggleFlavor(menu(), 'copo', 'Goiaba', false));
    expect([get(m, 'copo').description, get(m, 'jarra').description]).toEqual(['Sabores: Acerola, Caju', 'Sabores: Acerola, Cajá, Goiaba']);
    expect(get(m, 'combo').description).toContain('Bebida: Refrigerante Mini, Suco de Caju');
    expect(stillSelling(m, 'copo', 'Goiaba')).toEqual(['Jarra de Suco']);
    const jarra = run(menu(), toggleFlavor(menu(), 'jarra', 'Goiaba', false));
    expect(get(jarra, 'combo').description).toBe(get(menu(), 'combo').description);
    expect(stillSelling(menu(), 'lata', 'Coca-Cola')).toEqual([]);
  });

  it('suco ou refrigerante pausado ou excluído em Produtos sai dos combos e volta junto', () => {
    const set = (list: Menu, id: string, active: boolean) => { const next = list.map((x) => (x.id === id ? { ...x, active } : x)); return run(next, syncCombos(next)); };
    expect(syncCombos(menu()).updates).toEqual([]);
    let m = set(menu(), 'copo', false);
    expect(menuFlavors(get(m, 'combo'), [])).toEqual(['Refrigerante Mini']);
    m = set(m, 'copo', true);
    expect(get(m, 'combo').description).toBe(get(menu(), 'combo').description);
    expect(menuFlavors(get(set(m, 'mini', false), 'combo'), [])).toEqual(['Suco de Goiaba', 'Suco de Caju']);
    const gone = menu().filter((x) => x.id !== 'copo');
    // Sem o copo, só a jarra de goiaba ativa segura o suco de goiaba
    expect(menuFlavors(get(run(gone, syncCombos(gone)), 'combo'), [])).toEqual(['Refrigerante Mini', 'Suco de Goiaba']);
  });

  it('bebida sem sabor nenhum ganha o primeiro', () => {
    let m = run(menu(), addFlavor(menu(), 'agua', 'Citrus'));
    m = run(m, addFlavor(m, 'agua', 'Tônica'));
    expect([get(m, 'agua').description, allFlavors(get(m, 'agua'))]).toEqual(['Sabores: Citrus, Tônica', ['Citrus', 'Tônica']]);
  });

  it('grupos da tela e sacola do cliente', () => {
    const g = flavorGroups(menu(), (x) => x.id !== 'combo');
    expect(g.juices).toEqual(['Acerola', 'Cajá', 'Caju', 'Goiaba']);
    expect(g.flavored.map((x) => x.id)).toEqual(['lata', 'mini']);
    expect(g.plain.map((x) => x.id)).toEqual(['agua']);
    const m = run(menu(), toggleFlavor(menu(), 'lata', 'Jesus', false));
    expect(goneFlavor(get(m, 'lata'), 'Jesus, bem gelado')).toBe('Jesus');
    expect(goneFlavor(get(m, 'lata'), 'Coca-Cola')).toBeNull();
    expect(goneFlavor(get(m, 'agua'), 'com gelo')).toBeNull();
  });
});
