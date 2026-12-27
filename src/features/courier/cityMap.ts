import type { Map as CityMap, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './courier.css';
import { CityGraph, SHOP, type CityData } from './cityGraph';

/**
 * Mapa da cidade no estilo dos aplicativos de entrega. Tudo sai do nosso site (public/mapa, dados do OpenStreetMap):
 * sem chave, sem cobrança por uso e sem mandar a posição de ninguém para outro serviço.
 */
let loading: Promise<{ city: CityData; graph: CityGraph }> | undefined;
export const loadCity = () => (loading ??= fetch('/mapa/lago-da-pedra.json').then((r) => { if (!r.ok) throw new Error('mapa'); return r.json() as Promise<CityData>; })
  .then((city) => ({ city, graph: new CityGraph(city) })).catch((e) => { loading = undefined; throw e; }));

const EMPTY = { type: 'FeatureCollection', features: [] };
const byClass = (...v: number[]) => ['match', ['get', 'c'], 3, v[3], 2, v[2], 1, v[1], v[0]];
const roadWidth = (x: number) => ['interpolate', ['exponential', 1.6], ['zoom'], 12, byClass(0.3 + x * 0.3, 0.7 + x * 0.5, 1.6 + x, 2.4 + x), 15, byClass(1.6 + x, 5 + x * 1.6, 7.5 + x * 1.6, 9.5 + x * 1.6), 18, byClass(9 + x * 2, 27 + x * 3, 36 + x * 3, 44 + x * 3)];
const width = (a: number, b: number, c: number) => ['interpolate', ['exponential', 1.6], ['zoom'], 12, a, 15, b, 18, c];

const PLACES: Record<string, [string, string]> = {
  hospital: ['#d6404e', 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z'], escola: ['#8a7a5c', 'M12 5L2 10l10 5 8-4v6h2v-7zM6 13.5V17c1.5 1.8 3.6 2.5 6 2.5s4.5-.7 6-2.5v-3.5l-6 3z'],
  mercado: ['#2f7fc1', 'M4 9h16l-1.8 10H5.8zM8 9l3-5h2l3 5h-2.3L12 6.2 10.3 9z'], loja: ['#2f7fc1', 'M6 8h12l1 12H5zM9 8a3 3 0 016 0h-1.6a1.4 1.4 0 00-2.8 0z'],
  posto: ['#d07a1f', 'M6 4h8v16H6zM8 6.5v4h4v-4zM15 9l3-2 1.5 2v8a1.7 1.7 0 01-3.4 0v-3H15z'], predio: ['#6f7480', 'M12 3l9 5v2H3V8zM5 11.5h2.5V18H5zM10.7 11.5h2.6V18h-2.6zM16.5 11.5H19V18h-2.5zM3 19h18v2H3z'],
  onibus: ['#2f7fc1', 'M5 5h14v12h-1.5v2h-2.3v-2H8.8v2H6.5v-2H5zM7 7.5v4.5h10V7.5z'], praca: ['#3f9150', 'M12 3l6 8h-3l4 5h-5.8v5h-2.4v-5H5l4-5H6z'],
};
function placeIcon([color, path]: [string, string]) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 52;
  const x = canvas.getContext('2d')!;
  const disc = (r: number, fill: string) => { x.beginPath(); x.arc(26, 26, r, 0, 7); x.fillStyle = fill; x.fill(); };
  disc(23, '#fff'); disc(20, color);
  x.translate(12.5, 12.5); x.scale(1.125, 1.125); x.fillStyle = '#fff'; x.fill(new Path2D(path), 'evenodd');
  return x.getImageData(0, 0, 52, 52);
}

function style(city: CityData): StyleSpecification {
  const source = (data: unknown) => ({ type: 'geojson', data }), round = { 'line-cap': 'round', 'line-join': 'round' };
  const names = (id: string, offset?: number) => ({ id, type: 'symbol', source: 'roads', minzoom: 14, filter: offset ? ['==', ['get', 'n'], ''] : ['has', 'n'],
    layout: { 'text-font': ['r'], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 11.5, 17, 15], 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'symbol-spacing': 260, 'text-max-angle': 35, 'text-padding': 6, 'symbol-sort-key': ['-', 0, ['get', 'c']], ...(offset ? { 'text-offset': [0, offset] } : {}) },
    paint: { 'text-color': ['match', ['get', 'c'], 3, '#7a5a17', '#635b52'], 'text-halo-color': 'rgba(255,255,255,.95)', 'text-halo-width': 1.8 } });
  return {
    version: 8, glyphs: 'letra://{fontstack}/{range}',
    sources: { roads: source(city.roads), areas: source(city.areas), poi: source(city.poi), streams: source(city.streams), ahead: source(EMPTY) },
    layers: [
      { id: 'fundo', type: 'background', paint: { 'background-color': '#f3f1ec' } },
      { id: 'areas', type: 'fill', source: 'areas', paint: { 'fill-color': ['match', ['get', 'a'], 'agua', '#a6d3ee', 'brejo', '#d5e8dc', 'verde', '#c6e5bd', 'saude', '#f9dcdc', 'ensino', '#efe5cd', '#e2ddd3'] } },
      { id: 'riachos', type: 'line', source: 'streams', layout: round, paint: { 'line-color': '#a6d3ee', 'line-width': width(1, 2.5, 8) } },
      { id: 'borda', type: 'line', source: 'roads', filter: ['>', ['get', 'c'], 0], layout: { ...round, 'line-sort-key': ['get', 'c'] }, paint: { 'line-color': ['match', ['get', 'c'], 3, '#e6b95c', 2, '#dfcfa8', '#d9d3c7'], 'line-width': roadWidth(1) } },
      { id: 'vielas', type: 'line', source: 'roads', minzoom: 13.5, filter: ['==', ['get', 'c'], 0], layout: round, paint: { 'line-color': '#fbfaf7', 'line-width': width(0.6, 2, 10) } },
      { id: 'ruas', type: 'line', source: 'roads', filter: ['>', ['get', 'c'], 0], layout: { ...round, 'line-sort-key': ['get', 'c'] }, paint: { 'line-color': ['match', ['get', 'c'], 3, '#ffdf94', 2, '#fff3cf', '#ffffff'], 'line-width': roadWidth(0) } },
      { id: 'faltaBorda', type: 'line', source: 'ahead', layout: round, paint: { 'line-color': '#ffffff', 'line-width': width(7, 10, 17) } },
      { id: 'falta', type: 'line', source: 'ahead', layout: round, paint: { 'line-color': '#b3202f', 'line-width': width(4, 6.5, 12) } },
      names('nomes'), names('nomesRota', 1.15),
      { id: 'lugares', type: 'symbol', source: 'poi', minzoom: 13.2, filter: ['any', ['==', ['get', 'r'], 1], ['>=', ['zoom'], 15.3]],
        layout: { 'text-font': ['b'], 'text-size': 12.5, 'icon-image': ['get', 'k'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 17, 0.52], 'text-field': ['get', 'n'], 'text-anchor': 'top', 'text-offset': [0, 1.05], 'text-max-width': 9, 'text-optional': true, 'symbol-sort-key': ['get', 'r'] },
        paint: { 'text-color': ['match', ['get', 'k'], 'hospital', '#b02a38', 'praca', '#2f7a40', 'posto', '#a35c10', ['mercado', 'loja', 'onibus'], '#24659b', '#6d624c'], 'text-halo-color': 'rgba(255,255,255,.95)', 'text-halo-width': 1.6 } },
    ],
  } as unknown as StyleSpecification;
}

let lettersReady = false;
/** Cria o mapa e só devolve quando ele está pronto para desenhar. */
export async function createCityMap(container: HTMLElement, center = SHOP, zoom = 14) {
  const [{ city, graph }, mod] = await Promise.all([loadCity(), import('maplibre-gl')]);
  const M = (mod as unknown as { default?: typeof mod }).default ?? mod;
  if (!lettersReady) {
    lettersReady = true;
    // A cidade só usa letras do primeiro bloco (0-255): os outros voltam vazios, sem ir à internet
    M.addProtocol('letra', async ({ url }) => {
      const [, font, range] = /letra:\/\/(\w)\/(\d+)/.exec(url) ?? [];
      return { data: range === '0' ? await fetch(`/mapa/letra-${font}.pbf`).then((r) => r.arrayBuffer()) : new ArrayBuffer(0) };
    });
  }
  const map: CityMap = new M.Map({
    container, attributionControl: false, center: [center.lng, center.lat], zoom, minZoom: 11.5, maxZoom: 18.5, maxPitch: 60, fadeDuration: 150,
    // Tela de celular com 3x de pontos desenharia mais que o dobro sem diferença visível
    pixelRatio: Math.min(2, window.devicePixelRatio || 1),
    maxBounds: [[-45.25, -4.68], [-45.01, -4.46]], style: style(city),
  });
  map.touchZoomRotate.disableRotation();
  map.dragRotate.disable();
  // Soltou o dedo: desliza só um pouco, sem jogar a moto para fora da tela
  map.dragPan.enable({ linearity: 0.25, maxSpeed: 500, deceleration: 4000 });
  for (const [name, icon] of Object.entries(PLACES)) map.addImage(name, placeIcon(icon), { pixelRatio: 2 });
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('mapa')), 20000);
    map.once('load', () => { window.clearTimeout(timer); resolve(); });
  });
  return { map, graph, M };
}
export type CityMapKit = Awaited<ReturnType<typeof createCityMap>>;
