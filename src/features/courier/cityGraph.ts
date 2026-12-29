/** Ruas da cidade como malha de caminhos: encaixa um ponto do GPS na rua e mede a distância PELAS RUAS (sem internet nem serviço pago). */
export interface LatLng { lat: number; lng: number }
/** Metros a partir da loja: x para leste, z para o sul. */
export type Point = [number, number];
export interface RoadFeature { geometry: { coordinates: [number, number][] }; properties: { c: number; n?: string; o?: 1 | -1 } }
export interface CityData { roads: { features: RoadFeature[] }; areas: unknown; poi: unknown; streams: unknown }
export interface Path { points: Point[]; /** Rua de cada trecho (points[i] → points[i + 1]). */ names: string[]; length: number }
interface Edge { a: number; b: number; len: number; c: number; name: string; oneway: number }
export interface Snap { edge: number; t: number; point: Point; distance: number }

/** Rua Antônio Coelho, em frente à loja. */
export const SHOP: LatLng = { lat: -4.5692568, lng: -45.1307268 };
export const CITY = 'Lago da Pedra, MA';
const LAT_M = 111320;
const LNG_M = LAT_M * Math.cos((SHOP.lat * Math.PI) / 180);
export const toPoint = (p: LatLng): Point => [(p.lng - SHOP.lng) * LNG_M, -(p.lat - SHOP.lat) * LAT_M];
export const toLatLng = ([x, z]: Point): LatLng => ({ lat: SHOP.lat - z / LAT_M, lng: SHOP.lng + x / LNG_M });
export const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const CELL = 80;
/** Avenida é preferida; beco e estrada de serviço, só se precisar. */
const COST = [1.6, 1, 0.9, 0.82];
const WRONG_WAY = 4;
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(rua|r|avenida|av|travessa|tv|beco|praca|de|da|do|dos|das|e)\b/g, ' ').replace(/\s+/g, ' ').trim();

export class CityGraph {
  private nodes: Point[] = [];
  private edges: Edge[] = [];
  private links: number[][] = [];
  private grid = new Map<string, number[]>();
  private streets = new Map<string, number[]>();

  constructor(city: Pick<CityData, 'roads'>) {
    const ids = new Map<string, number>();
    const node = (c: [number, number]) => {
      const key = c.join();
      let id = ids.get(key);
      if (id === undefined) { id = this.nodes.push(toPoint({ lng: c[0], lat: c[1] })) - 1; ids.set(key, id); this.links.push([]); }
      return id;
    };
    for (const road of city.roads.features) {
      const { c, n = '', o = 0 } = road.properties;
      for (let i = 1; i < road.geometry.coordinates.length; i++) {
        const a = node(road.geometry.coordinates[i - 1]!), b = node(road.geometry.coordinates[i]!);
        if (a === b) continue;
        const id = this.edges.push({ a, b, len: gap(this.nodes[a]!, this.nodes[b]!), c, name: n, oneway: o }) - 1;
        this.links[a]!.push(id); this.links[b]!.push(id);
        const [p, q] = [this.nodes[a]!, this.nodes[b]!];
        for (let x = Math.floor(Math.min(p[0], q[0]) / CELL); x <= Math.floor(Math.max(p[0], q[0]) / CELL); x++)
          for (let z = Math.floor(Math.min(p[1], q[1]) / CELL); z <= Math.floor(Math.max(p[1], q[1]) / CELL); z++) {
            const key = `${x}:${z}`;
            const cell = this.grid.get(key);
            if (cell) cell.push(id); else this.grid.set(key, [id]);
          }
        const street = plain(n);
        if (street) { const list = this.streets.get(street); if (list) list.push(id); else this.streets.set(street, [id]); }
      }
    }
  }

  /** Rua mais perto do ponto; null = longe de qualquer rua do mapa. */
  snap(p: Point, max = 120): Snap | null {
    let best: Snap | null = null;
    const reach = Math.ceil(max / CELL), cx = Math.floor(p[0] / CELL), cz = Math.floor(p[1] / CELL);
    for (let x = cx - reach; x <= cx + reach; x++) for (let z = cz - reach; z <= cz + reach; z++) for (const id of this.grid.get(`${x}:${z}`) ?? []) {
      const e = this.edges[id]!, a = this.nodes[e.a]!, b = this.nodes[e.b]!;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (e.len * e.len)));
      const point: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], distance = gap(p, point);
      if (distance <= max && (!best || distance < best.distance)) best = { edge: id, t, point, distance };
    }
    return best;
  }

  /** Caminho pelas ruas entre dois pontos encaixados. null = não há ligação. `oneWays` = false só para ligar duas leituras do GPS. */
  route(from: Snap, to: Snap, oneWays = true): Path | null {
    const A = this.edges[from.edge]!, B = this.edges[to.edge]!;
    const way = (e: Edge, forward: boolean) => (oneWays && e.oneway && (e.oneway === 1) !== forward ? WRONG_WAY : 1) * (COST[e.c] ?? 1);
    const direct = from.edge === to.edge ? Math.abs(to.t - from.t) * A.len * way(A, to.t >= from.t) : Infinity;
    const cost = new Map<number, number>(), prev = new Map<number, number>(), done = new Set<number>();
    const heap: [number, number][] = [];
    const push = (n: number, d: number) => { heap.push([d, n]); let i = heap.length - 1; while (i) { const up = (i - 1) >> 1; if (heap[up]![0] <= heap[i]![0]) break; [heap[up], heap[i]] = [heap[i]!, heap[up]!]; i = up; } };
    const pop = () => { const top = heap[0]!, last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { let k = i; for (const j of [2 * i + 1, 2 * i + 2]) if (j < heap.length && heap[j]![0] < heap[k]![0]) k = j; if (k === i) break; [heap[k], heap[i]] = [heap[i]!, heap[k]!]; i = k; } } return top; };
    const offer = (n: number, d: number, edge: number) => { if (d < (cost.get(n) ?? Infinity)) { cost.set(n, d); prev.set(n, edge); push(n, d); } };
    offer(A.a, from.t * A.len * way(A, false), -1); offer(A.b, (1 - from.t) * A.len * way(A, true), -1);
    let end = -1, total = direct;
    while (heap.length) {
      const [d, n] = pop();
      if (d >= total) break;
      if (done.has(n)) continue;
      done.add(n);
      if (n === B.a) { const c = d + to.t * B.len * way(B, true); if (c < total) { total = c; end = n; } }
      if (n === B.b) { const c = d + (1 - to.t) * B.len * way(B, false); if (c < total) { total = c; end = n; } }
      for (const id of this.links[n]!) { const e = this.edges[id]!, next = e.a === n ? e.b : e.a; if (!done.has(next)) offer(next, d + e.len * way(e, e.a === n), id); }
    }
    if (total === Infinity) return null;
    const points: Point[] = [to.point], names: string[] = [];
    if (end >= 0) {
      let n = end;
      points.push(this.nodes[n]!); names.push(B.name);
      for (let id = prev.get(n)!; id >= 0; id = prev.get(n)!) { const e = this.edges[id]!; n = e.a === n ? e.b : e.a; points.push(this.nodes[n]!); names.push(e.name); }
    }
    points.push(from.point); names.push(A.name);
    points.reverse(); names.reverse();
    return makePath(points, names);
  }

  /** Metros do ponto até a rua com este nome (qualquer trecho dela); null = rua fora do mapa. */
  streetGap(name: string, p: Point): number | null {
    const wanted = plain(name);
    const ids = wanted.length < 3 ? undefined : this.streets.get(wanted);
    if (!ids) return null;
    return Math.min(...ids.map((id) => {
      const e = this.edges[id]!, a = this.nodes[e.a]!, b = this.nodes[e.b]!;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (e.len * e.len)));
      return gap(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }));
  }

  /** Meio da rua com este nome (cliente que não marcou a casa): serve só para uma distância aproximada. */
  street(name: string): Point | null {
    const wanted = plain(name);
    if (wanted.length < 3) return null;
    const ids = this.streets.get(wanted);
    if (!ids) return null;
    let left = ids.reduce((s, id) => s + this.edges[id]!.len, 0) / 2;
    for (const id of ids) { const e = this.edges[id]!; if (left <= e.len) { const a = this.nodes[e.a]!, b = this.nodes[e.b]!, t = left / e.len; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; } left -= e.len; }
    return null;
  }
}

/** Junta os pontos repetidos e mede. */
export function makePath(points: Point[], names: string[] = []): Path {
  const out: Point[] = [points[0]!], labels: string[] = [];
  let length = 0;
  for (let i = 1; i < points.length; i++) { const d = gap(points[i - 1]!, points[i]!); if (d < 0.01) continue; out.push(points[i]!); labels.push(names[i - 1] ?? ''); length += d; }
  if (out.length === 1) { out.push(points[points.length - 1]!); labels.push(names[0] ?? ''); }
  return { points: out, names: labels, length };
}
