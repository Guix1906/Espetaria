import { gap, type Point } from './cityGraph';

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

/** O que o cliente lê enquanto o motoboy atende outra casa. `before` = entregas antes da dele. */
export function queueText(driver: string, before: number): string {
  const who = driver || 'O entregador';
  return before > 1 ? `${who} já saiu com o seu pedido. Faltam ${before} entregas antes da sua.` : `${who} está terminando outra entrega. A sua é a próxima dele.`;
}
