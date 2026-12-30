import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CityGraph, gap, type CityData, type Point } from '../cityGraph';
import { toCourier } from '../courierApi';
import { canRefreshDriver, queueText, testRide, tripOrder } from '../courierTrip';

const at: Record<string, Point | null> = { longe: [0, 900], perto: [0, 200], meio: [0, 500], semLugar: null, semRua: null };

describe('página do entregador se atualiza sozinha', () => {
  const d = (state: string, mine = true) => ({ state, mine });
  it('só parado: nunca com entrega na mão, na fila, gravando ou com escolha feita', () => {
    expect(canRefreshDriver([], false, 0)).toBe(true);
    expect(canRefreshDriver([d('NONE', false), d('DONE'), d('GOING', false)], false, 0)).toBe(true);
    expect(canRefreshDriver([d('GOING')], false, 0)).toBe(false);
    expect(canRefreshDriver([d('DONE'), d('WAITING')], false, 0)).toBe(false);
    expect(canRefreshDriver([], true, 0)).toBe(false);
    expect(canRefreshDriver([], false, 1)).toBe(false);
    expect(canRefreshDriver(null, false, 0)).toBe(false);
  });
});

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
  it('motoboy de teste: sai da loja, vai pelas ruas, para na porta e vai embora', () => {
    const graph = new CityGraph(JSON.parse(readFileSync('public/mapa/lago-da-pedra.json', 'utf8')) as CityData);
    const house = graph.street('R. Maraja')!, ride = testRide(graph, [0, 0], house, [0, 0]);
    expect(gap(ride(0), [0, 0])).toBeLessThan(1);
    let arrived = 0; while (gap(ride(arrived), house) > 1 && arrived < 2000) arrived++;
    expect(arrived).toBeLessThan(600);
    for (let s = 1; s < arrived; s++) expect(gap(ride(s - 1), ride(s))).toBeLessThan(10);
    expect(gap(ride(arrived + 45), house)).toBeLessThan(1);
    expect(gap(ride(arrived + 80), house)).toBeGreaterThan(120);
  });
  it('o cliente sabe quantas faltam, sem saber de quem', () => {
    expect(queueText('João', 1)).toContain('A sua é a próxima dele');
    expect(queueText('', 3)).toBe('O entregador já saiu com o seu pedido. Faltam 3 entregas antes da sua.');
    expect(toCourier({ state: 'WAITING', before: 2 }, 0)?.before).toBe(2);
    expect(toCourier({ state: 'GOING' }, 0)?.before).toBe(0);
  });
});
