import { gap, makePath, type CityGraph, type Point } from './cityGraph';
import { along } from './courierMotion';

/**
 * Ordem da saída: da loja para a casa mais perto, dela para a próxima mais perto.
 * Quem não tem lugar conhecido (casa não marcada e rua fora do mapa) vai para o fim, na ordem do pedido.
 */
export function tripOrder<T>(items: T[], spot: (item: T) => Point | null, start: Point = [0, 0]): T[] {
  const left = items.map((item) => ({ item, at: spot(item) })), known = left.filter((x) => x.at), order: T[] = [];
  let here = start;
  while (known.length) {
    let best = 0;
    for (let i = 1; i < known.length; i++) if (gap(here, known[i]!.at!) < gap(here, known[best]!.at!)) best = i;
    const [next] = known.splice(best, 1);
    order.push(next!.item); here = next!.at!;
  }
  return [...order, ...left.filter((x) => !x.at).map((x) => x.item)];
}

const TEST_SPEED = 9, TEST_STOP = 50;
/**
 * Motoboy de teste: vai pelas ruas até a casa, fica 50 s na porta e segue de volta para a loja
 * (o bastante para o banco trocar de entrega sozinho). Devolve onde ele está em cada segundo.
 */
export function testRide(graph: CityGraph, from: Point, house: Point, shop: Point): (seconds: number) => Point {
  const way = (a: Point, b: Point) => {
    const start = graph.snap(a, 400), end = graph.snap(b, 400), road = start && end ? graph.route(start, end) : null;
    return road ? makePath([a, ...road.points, b]) : makePath([a, b]);
  };
  const going = way(from, house), back = way(house, shop), arrives = going.length / TEST_SPEED;
  return (s) => (s <= arrives ? along(going, s * TEST_SPEED).point : s <= arrives + TEST_STOP ? house : along(back, (s - arrives - TEST_STOP) * TEST_SPEED).point);
}

/**
 * Hora boa para a página do entregador se atualizar sozinha (30/12): nunca com entrega na mão, saída sendo gravada ou
 * escolha feita na lista, que se perderia.
 */
export const canRefreshDriver = (list: { mine: boolean; state: string }[] | null, busy: boolean, changed: number) =>
  !!list && !busy && changed === 0 && !list.some((d) => d.mine && (d.state === 'GOING' || d.state === 'WAITING'));

/** O que o cliente lê enquanto o motoboy atende outra casa. `before` = entregas antes da dele. */
export function queueText(driver: string, before: number): string {
  const who = driver || 'O entregador';
  return before > 1 ? `${who} já saiu com o seu pedido. Faltam ${before} entregas antes da sua.` : `${who} está terminando outra entrega. A sua é a próxima dele.`;
}
