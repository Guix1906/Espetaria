import { gap, type Path, type Point } from './cityGraph';

export type Side = 'left' | 'right' | 'back';
/** Próxima virada do caminho; street vazia = rua sem nome no mapa. */
export interface Turn { distance: number; side: Side; street: string }
/** O que o motoboy lê em cima do mapa. */
export interface Guide { icon: Side | 'ahead' | 'arrived'; title: string; detail: string }

/** Trecho olhado antes e depois da esquina, em metros: rua torta ou desenhada em pedacinhos não vira "vire". */
const LOOK = 14;
const TURN = 42;
const BACK = 150;
/** Mais perto que isto, já é para virar. */
const NOW = 30;
const ARRIVED = 30;

const at = (path: Path, s: number): { point: Point; name: string } => {
  let left = Math.max(0, Math.min(s, path.length));
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1]!, b = path.points[i]!, d = gap(a, b);
    if (left <= d || i === path.points.length - 1) { const t = d ? Math.min(1, left / d) : 0; return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], name: path.names[i - 1] ?? '' }; }
    left -= d;
  }
  return { point: path.points[0]!, name: path.names[0] ?? '' };
};
const heading = (a: Point, b: Point) => Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180 / Math.PI;
/** Graus virados naquele ponto do caminho: positivo = direita. */
const bend = (path: Path, s: number) => {
  const here = at(path, s).point, before = at(path, s - LOOK).point, after = at(path, s + LOOK).point;
  if (gap(before, here) < 2 || gap(here, after) < 2) return 0;
  return ((heading(here, after) - heading(before, here) + 540) % 360) - 180;
};

/** Primeira virada do caminho até a casa; null = é só seguir. */
export function nextTurn(path: Path): Turn | null {
  let s = 0;
  const corners: { s: number; angle: number }[] = [];
  for (let i = 1; i < path.points.length - 1; i++) { s += gap(path.points[i - 1]!, path.points[i]!); corners.push({ s, angle: bend(path, s) }); }
  const first = corners.findIndex((c) => Math.abs(c.angle) >= TURN);
  if (first < 0) return null;
  // Esquina desenhada com vários pontos: vale o ponto onde vira mais
  let best = corners[first]!;
  for (let i = first + 1; i < corners.length && corners[i]!.s - corners[first]!.s <= LOOK; i++) if (Math.abs(corners[i]!.angle) > Math.abs(best.angle)) best = corners[i]!;
  return { distance: best.s, side: Math.abs(best.angle) >= BACK ? 'back' : best.angle > 0 ? 'right' : 'left', street: at(path, best.s + LOOK).name };
}

const meters = (m: number) => (m >= 950 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
const onStreet = (street: string) => (street ? ` ${/^(beco|largo)/i.test(street) ? 'no' : 'na'} ${street}` : '');
const ORDER: Record<Side, string> = { left: 'Vire à esquerda', right: 'Vire à direita', back: 'Faça o retorno' };

/** Texto do aviso. `approximate`: a casa não foi marcada, a rota vai até o meio da rua. */
export function guideFor(path: Path | null, approximate: boolean): Guide | null {
  if (!path) return null;
  if (path.length <= ARRIVED) return approximate ? { icon: 'arrived', title: 'Você está na rua', detail: 'Confira o número da casa' } : { icon: 'arrived', title: 'Você chegou', detail: 'A entrega é aqui' };
  const turn = nextTurn(path);
  if (!turn) return { icon: 'ahead', title: `Siga ${meters(path.length)}`, detail: approximate ? 'até a rua da entrega' : 'até a entrega' };
  return { icon: turn.side, title: turn.distance <= NOW ? 'Agora' : meters(turn.distance), detail: `${ORDER[turn.side]}${onStreet(turn.street)}` };
}
