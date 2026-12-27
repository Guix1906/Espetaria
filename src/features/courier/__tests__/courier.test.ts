import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CityGraph, SHOP, gap, toLatLng, toPoint, type CityData, type Point } from '../cityGraph';
import { CourierMotion, distanceText, minutesFor } from '../courierMotion';

const city = JSON.parse(readFileSync('public/mapa/lago-da-pedra.json', 'utf8')) as CityData;
const graph = new CityGraph(city);
const shop = graph.snap([0, 0])!;
const maraja = graph.street('R. Maraja')!;

describe('ruas de Lago da Pedra', () => {
  it('a loja encaixa na Rua Antônio Coelho', () => {
    expect(shop.distance).toBeLessThan(15);
  });
  it('acha a rua mesmo sem acento, abreviada ou em caixa alta', () => {
    expect(maraja).not.toBeNull();
    expect(graph.street('RUA MARAJÁ')).toEqual(maraja);
    expect(graph.street('Rua que não existe')).toBeNull();
    expect(graph.street('')).toBeNull();
  });
  it('mede pelas ruas: sempre maior que a linha reta e sem exagero', () => {
    const way = graph.route(shop, graph.snap(maraja)!)!;
    const straight = gap(shop.point, maraja);
    expect(way.length).toBeGreaterThan(straight);
    expect(way.length).toBeLessThan(straight * 2);
    expect(way.names).toHaveLength(way.points.length - 1);
    expect(way.points[0]).toEqual(shop.point);
  });
  it('mesmo trecho de rua: vai direto', () => {
    const a = graph.snap([0, 0])!, b = graph.snap([a.point[0] + 6, a.point[1] + 8])!;
    expect(graph.route(a, b)!.length).toBeLessThan(40);
  });
  it('ponto fora da cidade não encaixa em rua', () => {
    expect(graph.snap([90000, 90000])).toBeNull();
  });
  it('converte ida e volta sem perder a posição', () => {
    const p = toLatLng([350, -720]);
    expect(gap(toPoint(p), [350, -720])).toBeLessThan(0.01);
    expect(toPoint(SHOP)).toEqual([0, -0]);
  });
});

describe('moto no mapa', () => {
  const way = graph.route(shop, graph.snap(maraja)!)!;
  const at = (s: number): Point => { let left = s; for (let i = 1; i < way.points.length; i++) { const a = way.points[i - 1]!, b = way.points[i]!, d = gap(a, b); if (left <= d) return [a[0] + (b[0] - a[0]) * left / d, a[1] + (b[1] - a[1]) * left / d]; left -= d; } return way.points.at(-1)!; };
  const ride = (noise: number) => {
    const m = new CourierMotion(graph); m.setHome(maraja);
    let biggest = 0, back = 0, last = Infinity, before: Point | null = null, seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * noise;
    for (let t = 0; t < way.length / 8 + 12; t += 1 / 30) {
      if (Math.abs(t / 4 - Math.round(t / 4)) < 1 / 240) { const p = at(Math.min(way.length, t * 8)); m.update(toLatLng([p[0] + rnd(), p[1] + rnd()]), 1000 + t * 1000); }
      m.step(1 / 30);
      const p = m.position!; if (before) biggest = Math.max(biggest, gap(before, p)); before = p;
      if (m.remaining! > last + 40) back++; last = m.remaining!;
    }
    return { m, biggest, back };
  };
  it('faz o caminho inteiro deslizando, sem pular, e chega', () => {
    const { m, biggest, back } = ride(6);
    expect(biggest).toBeLessThan(3);
    expect(back).toBe(0);
    expect(m.remaining!).toBeLessThan(25);
  });
  it('leitura repetida e atrasada (rede do celular) não vira tranco: a velocidade fica constante', () => {
    const m = new CourierMotion(graph); m.setHome(maraja);
    const speeds: number[] = []; let before: Point | null = null, seen = 0;
    // O motoboy manda a cada 4 s; o cliente pergunta a cada 4,3 s, com atraso de rede variável
    let ask = 0;
    for (let t = 0; t < 90; t += 1 / 60) {
      if (t >= ask) { seen = Math.max(0, Math.floor((t - 0.6) / 4) * 4); m.update(toLatLng(at(seen * 9)), 1000 + seen * 1000); ask += 4.3 + (Math.floor(ask) % 3) * 0.4; }
      m.step(1 / 60);
      const p = m.position!; if (before && t > 20 && m.remaining! > 150) speeds.push(gap(before, p) * 60); before = p;
    }
    const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    expect(speeds.length).toBeGreaterThan(500);
    expect(mean).toBeGreaterThan(7); expect(mean).toBeLessThan(11);
    expect(Math.min(...speeds)).toBeGreaterThan(mean * 0.55);
    expect(Math.max(...speeds)).toBeLessThan(mean * 1.6);
  });
  it('parado, o balanço do GPS não mexe a moto', () => {
    const m = new CourierMotion(graph); m.update(toLatLng([0, 0]), 1000);
    const first = m.position!;
    for (let i = 1; i < 10; i++) { m.update(toLatLng([i % 2 ? 5 : -5, i % 3 ? 4 : -4]), 1000 + i * 4000); for (let k = 0; k < 60; k++) m.step(1 / 30); }
    expect(gap(first, m.position!)).toBeLessThan(1);
  });
  it('volta de uma falha longa direto no lugar novo', () => {
    const m = new CourierMotion(graph); m.update(toLatLng([0, 0]), 1000); m.jumped = false;
    m.update(toLatLng(maraja), 200000);
    expect(m.jumped).toBe(true);
    expect(gap(m.position!, graph.snap(maraja)!.point)).toBeLessThan(1);
  });
  it('antes da posição mede da loja; a primeira leitura põe a moto no lugar certo, sem deslizar desde a loja', () => {
    const m = new CourierMotion(graph); m.setHome(maraja); m.update(SHOP, 1000);
    expect(m.remaining!).toBeGreaterThan(gap(shop.point, maraja) - 50);
    m.restart(); m.jumped = false;
    expect(m.position).toBeNull();
    const middle = at(way.length / 2); m.update(toLatLng(middle), 2000);
    expect(m.jumped).toBe(true);
    expect(gap(m.position!, middle)).toBeLessThan(20);
  });
  it('sem casa marcada não inventa distância', () => {
    const m = new CourierMotion(graph); m.update(toLatLng([0, 0]), 1000);
    expect(m.remaining).toBeNull();
  });
  it('textos', () => {
    expect(distanceText(1240)).toEqual({ value: '1,2', unit: 'km' });
    expect(distanceText(143)).toEqual({ value: '140', unit: 'm' });
    expect(distanceText(3)).toEqual({ value: '10', unit: 'm' });
    expect(minutesFor(2000)).toBe(5);
    expect(minutesFor(20)).toBe(1);
  });
});
