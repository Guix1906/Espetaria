import { describe, expect, it } from 'vitest';
import type { Point } from '../cityGraph';
import { toCourier } from '../courierApi';
import { queueText, tripOrder } from '../courierTrip';

const at: Record<string, Point | null> = { longe: [0, 900], perto: [0, 200], meio: [0, 500], semLugar: null, semRua: null };

describe('saída do motoboy', () => {
  it('vai da casa mais perto para a próxima; sem lugar conhecido fica no fim, na ordem do pedido', () => {
    expect(tripOrder(['semLugar', 'longe', 'perto', 'semRua', 'meio'], (k) => at[k]!)).toEqual(['perto', 'meio', 'longe', 'semLugar', 'semRua']);
  });
  it('conta a partir da última casa, não da loja', () => {
    const spots: Record<string, Point> = { a: [100, 0], b: [-150, 0], c: [260, 0] };
    expect(tripOrder(['b', 'c', 'a'], (k) => spots[k]!)).toEqual(['a', 'c', 'b']);
  });
  it('lista vazia e sem mapa não quebram', () => {
    expect(tripOrder([], () => null)).toEqual([]);
    expect(tripOrder(['x', 'y'], () => null)).toEqual(['x', 'y']);
  });
  it('o cliente sabe quantas faltam, sem saber de quem', () => {
    expect(queueText('João', 1)).toContain('A sua é a próxima dele');
    expect(queueText('', 3)).toBe('O entregador já saiu com o seu pedido. Faltam 3 entregas antes da sua.');
    expect(toCourier({ state: 'WAITING', before: 2 }, 0)?.before).toBe(2);
    expect(toCourier({ state: 'GOING' }, 0)?.before).toBe(0);
  });
});
