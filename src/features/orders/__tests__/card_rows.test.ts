import { describe, expect, it } from 'vitest';
import { cardLines, splitRows } from '../cardRows';

describe('duas fileiras em produção', () => {
  it('os mais novos ficam em cima e cada cartão vai para a fileira mais curta', () => {
    const card = (id: string, lines: number) => ({ id, lines });
    const rows = splitRows([card('novo', 9), card('b', 5), card('c', 5), card('antigo', 5)], 2);
    expect(rows.map((r) => r.map((c) => c.id))).toEqual([['novo', 'antigo'], ['b', 'c']]);
  });

  it('não perde nem repete cartão', () => {
    const cards = Array.from({ length: 23 }, (_, i) => ({ id: i, lines: 5 + (i % 7) }));
    expect(splitRows(cards, 2).flat().map((c) => c.id).sort((a, b) => a - b)).toEqual(cards.map((c) => c.id));
    expect(splitRows([], 2)).toEqual([[], []]);
  });

  it('pizza de nome comprido, acréscimo e entrega contam mais', () => {
    const small = { product_name: 'Batata G' };
    expect(cardLines({ items: [small], delivery: false })).toBe(5);
    expect(cardLines({ items: [small], delivery: true })).toBe(7);
    expect(cardLines({ items: [{ product_name: 'Pizza Família: Calabresa + Frango + Portuguesa' }], delivery: false })).toBe(6);
    expect(cardLines({ items: [{ ...small, addedAt: '2027-01-02T21:00:00Z' }], delivery: false })).toBe(6);
  });
});
