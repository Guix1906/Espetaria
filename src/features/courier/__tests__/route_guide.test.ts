import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CityGraph, makePath, SHOP, toLatLng, toPoint, type CityData, type Point } from '../cityGraph';
import { CourierMotion } from '../courierMotion';
import { guideFor, nextTurn } from '../routeGuide';

const path = (points: Point[], names: string[] = []) => makePath(points, names);
const city = JSON.parse(readFileSync('public/mapa/lago-da-pedra.json', 'utf8')) as CityData;

describe('aviso de virada na rota do entregador', () => {
  it('diz o lado, os metros e a rua', () => {
    // Norte = z negativo: sobe 200 m e entra para leste (direita)
    expect(nextTurn(path([[0, 0], [0, -200], [150, -200]], ['Rua A', 'Rua B']))).toEqual({ distance: 200, side: 'right', street: 'Rua B' });
    expect(nextTurn(path([[0, 0], [0, -200], [-150, -200]], ['Rua A', 'Beco B']))).toEqual({ distance: 200, side: 'left', street: 'Beco B' });
    expect(guideFor(path([[0, 0], [0, -200], [-150, -200]], ['Rua A', 'Beco B']), false)).toEqual({ icon: 'left', title: '200 m', detail: 'Vire à esquerda no Beco B' });
    expect(guideFor(path([[0, 0], [0, -20], [150, -20]], ['Rua A', '']), false)).toEqual({ icon: 'right', title: 'Agora', detail: 'Vire à direita' });
  });

  it('rua torta não é virada; esquina arredondada é uma só', () => {
    expect(nextTurn(path([[0, 0], [5, -60], [16, -118], [32, -175], [54, -230]]))).toBeNull();
    const round = nextTurn(path([[0, 0], [0, -100], [3, -106], [9, -109], [120, -109]], ['A', 'A', 'B', 'B']));
    expect(round?.side).toBe('right');
    expect(round?.street).toBe('B');
    expect(Math.abs(round!.distance - 104)).toBeLessThan(8);
  });

  it('sem virada, segue; perto, chegou; casa não marcada não finge ser exata', () => {
    expect(guideFor(path([[0, 0], [0, -1240]]), false)).toMatchObject({ icon: 'ahead', title: 'Siga 1,2 km', detail: 'até a entrega' });
    expect(guideFor(path([[0, 0], [0, -20]]), false)?.title).toBe('Você chegou');
    expect(guideFor(path([[0, 0], [0, -20]]), true)?.title).toBe('Você está na rua');
    expect(guideFor(null, false)).toBeNull();
  });

  it('nas ruas de verdade: a rota sai da loja, orienta até a casa e se refaz quando ele entra em outra rua', () => {
    const graph = new CityGraph(city), start = graph.snap(toPoint(SHOP))!;
    for (const target of [[600, 300], [-500, 450], [350, -700]] as Point[]) {
      const house = graph.snap(target, 200)!.point;
      const ride = new CourierMotion(graph, 2);
      ride.setHome(house);
      ride.update(SHOP, 1000);
      expect(guideFor(ride.route, false)).not.toBeNull();
      const way = graph.route(start, graph.snap(house, 200)!)!;
      // Anda pela rota: o que falta só diminui e termina em "Você chegou"
      let time = 1000, last = Infinity;
      for (const p of way.points) { time += 4000; ride.update(toLatLng(p), time); expect(ride.route!.length).toBeLessThanOrEqual(last + 15); last = ride.route!.length; }
      expect(guideFor(ride.route, false)?.icon).toBe('arrived');
      // Desviou uns 250 m: continua havendo caminho até a casa
      const away = graph.snap([house[0] + 180, house[1] + 180], 300)!.point;
      ride.restart(); ride.update(toLatLng(away), time + 4000);
      expect(ride.route!.length).toBeGreaterThan(100);
      expect(guideFor(ride.route, false)).not.toBeNull();
    }
  });
});
