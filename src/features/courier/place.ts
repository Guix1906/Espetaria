import { CITY, gap, toPoint, type CityGraph, type LatLng } from './cityGraph';

/** Até onde o GPS ainda parece ser da casa: a rua escrita passa a menos disso do cliente. */
const NEAR_STREET = 400;
const NEAR_CITY = 9000;

/**
 * O cliente está mesmo no endereço que escreveu? Quem pede do trabalho não pode mandar o motoboy para lá:
 * o mapa fica na rua escrita e a tela avisa. Rua que não está no mapa: vale o GPS, e ele confere.
 */
export function gpsVerdict(here: LatLng, street: string, graph: Pick<CityGraph, 'streetGap'>, accuracy = 0): { use: boolean; note: string } {
  const at = toPoint(here);
  if (gap(at, [0, 0]) > NEAR_CITY) return { use: false, note: 'Você parece estar fora da cidade. Arraste o mapa até a casa da entrega.' };
  const away = graph.streetGap(street, at);
  if (away !== null && away > NEAR_STREET) return { use: false, note: 'Você não parece estar nesse endereço. Deixamos o mapa na rua que você escreveu: ajuste até a casa.' };
  return { use: true, note: accuracy > 60 ? 'A localização veio imprecisa. Confira e ajuste arrastando o mapa.' : 'Confira se o alfinete está na sua casa.' };
}

/** Rota no Google Maps: até a casa marcada ou, sem ela, pelo endereço escrito. */
export function directionsUrl(to: { dest: LatLng | null; street: string; number: string; neighborhood: string }): string {
  const place = to.dest ? `${to.dest.lat},${to.dest.lng}` : [to.street, to.number, to.neighborhood, CITY].map((v) => v.trim()).filter(Boolean).join(', ');
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}&travelmode=driving`;
}
