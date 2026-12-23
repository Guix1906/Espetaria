import { describe, expect, it } from 'vitest';
import { sectionAt } from '../CategoryRail';

const tops = [{ id: 'top', top: -900 }, { id: 'pizzas', top: -200 }, { id: 'lanches', top: 150 }, { id: 'bebidas', top: 800 }];

describe('cardápio corrido do garçom', () => {
  it('marca a categoria que está no topo da lista', () => {
    expect(sectionAt(tops, 180, false)).toBe('lanches');
    expect(sectionAt(tops, 100, false)).toBe('pizzas');
  });
  it('antes da primeira marca a primeira; no fim da página, a última', () => {
    expect(sectionAt([{ id: 'top', top: 400 }, { id: 'pizzas', top: 900 }], 180, false)).toBe('top');
    expect(sectionAt(tops, 180, true)).toBe('bebidas');
    expect(sectionAt([], 180, true)).toBeNull();
  });
});
