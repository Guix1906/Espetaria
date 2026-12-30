import { gap, makePath, toPoint, type CityGraph, type LatLng, type Path, type Point, type Snap } from './cityGraph';

/** Média de uma moto dentro da cidade, com esquinas: 24 km/h. */
const CITY_SPEED = 6.6;
/**
 * Folga entre a moto da tela e a última leitura, em segundos de viagem. As leituras chegam a cada 4 s com atraso variável:
 * andando um pouco atrás, a moto nunca fica sem caminho e não dá trancos (antes ela acelerava e freava a cada leitura).
 */
const BUFFER = 5;
/** GPS parado balança alguns metros: abaixo disto a moto não sai do lugar. */
const JITTER = 12;

export const along = (path: Path, s: number): { point: Point; index: number } => {
  let left = Math.max(0, Math.min(s, path.length));
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1]!, b = path.points[i]!, d = gap(a, b);
    if (left <= d || i === path.points.length - 1) { const t = d ? Math.min(1, left / d) : 0; return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], index: i - 1 }; }
    left -= d;
  }
  return { point: path.points[0]!, index: 0 };
};

/**
 * Leva a moto de uma leitura do GPS até a outra pelas ruas, sem pular, e mede o que falta até a casa.
 * Só conta: quem desenha é o CourierMap.
 */
export class CourierMotion {
  /** Trecho entre onde a moto aparece e a última leitura do GPS. */
  private lead: Path | null = null;
  private s = 0;
  private speed = 0;
  /** Velocidade média de verdade, em m/s, tirada das leituras. */
  private cruise = 0;
  private lastAt = 0;
  private look = 0;
  private here: Snap | null = null;
  private home: { snap: Snap | null; point: Point } | null = null;
  private rest: Path | null = null;
  heading = 0;
  /** Vira true quando a moto é posta direto num lugar novo (primeira leitura ou volta depois de muito tempo sem sinal). */
  jumped = false;

  /** `buffer`: a tela do motoboy recebe o próprio GPS sem atraso e pode andar mais colada nele. */
  constructor(private graph: CityGraph, private buffer = BUFFER) {}

  setHome(point: Point | null) {
    this.home = point && { snap: this.graph.snap(point, 200), point };
    this.measure();
  }

  /** Esquece onde estava: a próxima leitura põe a moto direto no lugar, sem deslizar desde a loja. */
  restart() { this.lead = null; this.rest = null; this.here = null; this.lastAt = 0; this.cruise = 0; }

  update(position: LatLng, now: number) {
    const raw = toPoint(position), snap = this.expected(raw) ?? this.graph.snap(raw, 45), target = snap?.point ?? raw;
    const since = this.lastAt ? (now - this.lastAt) / 1000 : 0;
    if (!this.lead) this.lastAt = now;
    if (!this.lead) { this.place(target, snap); this.jumped = true; return; }
    const end = this.lead.points[this.lead.points.length - 1]!;
    if (gap(end, target) < JITTER) { if (since > 12) this.lastAt = now; return; }
    this.lastAt = now;
    const current = along(this.lead, this.s).point, straight = gap(current, target);
    const from = this.graph.snap(current, 45);
    const way = from && snap ? this.graph.route(from, snap, false) : makePath([current, target]);
    // Volta grande demais para poucos segundos: foi falha do GPS ou ficou sem sinal; põe a moto no lugar
    if (!way || straight > 1200 || way.length > straight * 3 + 120) { this.place(target, snap); this.jumped = true; return; }
    // Só o trecho novo conta para a velocidade: a mesma leitura repetida ou atrasada não vira arrancada
    const fresh = Math.max(0, way.length - (this.lead.length - this.s)), pace = Math.min(25, fresh / Math.max(2, since || 4));
    this.cruise = this.cruise ? this.cruise + (pace - this.cruise) * 0.35 : pace;
    this.lead = makePath([current, ...way.points], [way.names[0] ?? '', ...way.names]);
    this.s = 0;
    this.here = snap;
    this.measure();
  }

  /** Perto do caminho até a casa, a leitura vale nele: o erro do GPS não joga a moto para a pista ou a rua ao lado. */
  private expected(raw: Point): Snap | null {
    let best: Point | null = null, near = 22;
    for (const path of [this.lead, this.rest]) for (let i = 1; path && i < path.points.length; i++) {
      const a = path.points[i - 1]!, b = path.points[i]!, d = gap(a, b);
      if (!d) continue;
      const t = Math.max(0, Math.min(1, ((raw[0] - a[0]) * (b[0] - a[0]) + (raw[1] - a[1]) * (b[1] - a[1])) / (d * d)));
      const p: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], away = gap(raw, p);
      if (away < near) { near = away; best = p; }
    }
    return best && this.graph.snap(best, 5);
  }

  private place(point: Point, snap: Snap | null) {
    this.lead = makePath([point, point]);
    this.s = 0; this.speed = 0; this.cruise = 0; this.look = 0; this.here = snap;
    this.measure();
  }

  private measure() {
    if (!this.lead || !this.home) { this.rest = null; return; }
    const at = this.lead.points[this.lead.points.length - 1]!;
    const way = this.here && this.home.snap ? this.graph.route(this.here, this.home.snap) : null;
    this.rest = way ?? makePath([at, this.home.point]);
  }

  /** Avança o desenho; dt em segundos. */
  step(dt: number) {
    if (!this.lead) return;
    const left = this.lead.length - this.s;
    // Ritmo constante; só ajusta de leve para manter a folga, e freia macio quando o caminho acaba
    const ahead = this.cruise > 0.5 ? left / this.cruise : 0, trim = Math.max(0.75, Math.min(1.5, 1 + (ahead - this.buffer) * 0.07));
    const want = Math.min(this.cruise > 0.5 ? this.cruise * (ahead > 16 ? ahead / 8 : trim) : left / 4, left / 0.9);
    this.speed += (want - this.speed) * (1 - Math.exp(-dt * (want < this.speed ? 2.6 : 1.1)));
    this.s = Math.min(this.lead.length, this.s + Math.max(0, this.speed) * dt);
    if (left < 1) return;
    const a = along(this.lead, this.s - 2).point, b = along(this.lead, this.s + 5).point;
    if (gap(a, b) <= 0.5) return;
    const to = (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180 / Math.PI + 360) % 360;
    // Na esquina a moto vira, não troca de lado de uma vez; na primeira vez já nasce apontada para a rua
    const turn = ((to - this.heading + 540) % 360) - 180;
    this.heading = this.look ? (this.heading + turn * (1 - Math.exp(-dt * 5)) + 360) % 360 : to;
    this.look = 1;
  }

  get position(): Point | null { return this.lead && along(this.lead, this.s).point; }
  get street(): string {
    if (!this.lead) return '';
    const name = this.lead.names[along(this.lead, this.s).index];
    return name || this.rest?.names[0] || '';
  }
  /** Nomes das ruas do caminho, sem repetir. */
  get streets(): string[] { return this.rest ? [...new Set([...(this.lead?.names ?? []), ...this.rest.names].filter(Boolean))].sort() : []; }
  /** Linha do que falta: de onde a moto aparece até a casa. */
  get ahead(): Point[] {
    if (!this.lead) return [];
    const { point, index } = along(this.lead, this.s);
    return [point, ...this.lead.points.slice(index + 1), ...(this.rest?.points.slice(1) ?? [])];
  }
  /** Caminho da última leitura do GPS até a casa (refeito a cada leitura): é dele que sai o "vire à direita". */
  get route(): Path | null { return this.rest; }
  /** Metros até a casa pelas ruas; null = sem casa para medir. */
  get remaining(): number | null { return this.lead && this.rest ? this.lead.length - this.s + this.rest.length : null; }
}

export const minutesFor = (meters: number) => Math.max(1, Math.round(meters / CITY_SPEED / 60));
/** 1240 → "1,2" km; 143 → "140" m. */
export function distanceText(meters: number): { value: string; unit: 'km' | 'm' } {
  if (meters >= 950) return { value: (meters / 1000).toFixed(1).replace('.', ','), unit: 'km' };
  return { value: String(Math.max(10, Math.round(meters / 10) * 10)), unit: 'm' };
}
