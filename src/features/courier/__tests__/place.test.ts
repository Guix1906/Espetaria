import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toCourier } from '../courierApi';
import { CityGraph, SHOP, toLatLng } from '../cityGraph';
import { directionsUrl, gpsVerdict } from '../place';

const at = (x: number, z: number) => toLatLng([x, z]);
const line = (n: string, a: [number, number], b: [number, number]) => ({ geometry: { coordinates: [a, b].map(([x, z]) => { const p = at(x, z); return [p.lng, p.lat] as [number, number]; }) }, properties: { c: 1, n } });
/** Uma avenida de 2 km e uma rua curta. */
const graph = new CityGraph({ roads: { features: [line('Avenida Comprida', [0, 0], [2000, 0]), line('Rua Curta', [0, 900], [100, 900])] } });

describe('casa do cliente ao enviar o pedido', () => {
  it('na rua que escreveu: usa a localização e só confere', () => {
    expect(gpsVerdict(at(50, 880), 'Rua Curta', graph)).toMatchObject({ use: true, note: expect.stringContaining('Confira') });
    // Ponta da avenida: longe do meio dela, mas ainda nela
    expect(gpsVerdict(at(1990, 30), 'av. comprida', graph).use).toBe(true);
    expect(gpsVerdict(at(50, 880), 'Rua Curta', graph, 200).note).toContain('imprecisa');
  });

  it('pedindo do trabalho ou de outra cidade: não manda o motoboy para lá', () => {
    expect(gpsVerdict(at(1500, 0), 'Rua Curta', graph)).toMatchObject({ use: false, note: expect.stringContaining('não parece estar nesse endereço') });
    expect(gpsVerdict({ lat: SHOP.lat + 0.5, lng: SHOP.lng }, 'Rua Curta', graph)).toMatchObject({ use: false, note: expect.stringContaining('fora da cidade') });
  });

  it('rua que não está no mapa: vale a localização, e o cliente confere', () => {
    expect(gpsVerdict(at(700, 300), 'Rua Que Ninguém Mapeou', graph).use).toBe(true);
    expect(graph.streetGap('Rua Que Ninguém Mapeou', [0, 0])).toBeNull();
  });

  it('Google Maps abre na casa marcada ou, sem ela, no endereço escrito', () => {
    const to = { street: 'Rua Exemplo', number: '10', neighborhood: 'Centro' };
    expect(directionsUrl({ ...to, dest: { lat: -4.5, lng: -45.1 } })).toContain('destination=-4.5%2C-45.1&');
    expect(decodeURIComponent(directionsUrl({ ...to, dest: null }))).toContain('destination=Rua Exemplo, 10, Centro, Lago da Pedra, MA&');
  });

  it('casa conhecida de pedido feito só pelo número: marcada, mas sem mostrar o ponto', () => {
    expect(toCourier({ dest_lat: null, dest_lng: null, marked: true, state: 'NONE' }, 0)).toMatchObject({ dest: null, marked: true });
    expect(toCourier({ dest_lat: -4.5, dest_lng: -45.1, state: 'NONE' }, 0)).toMatchObject({ marked: true });
    expect(toCourier({ state: 'NONE' }, 0)).toMatchObject({ dest: null, marked: false });
  });

  it('banco: ninguém lê as casas de fora e o arquivo não traz dado de cliente', () => {
    const sql = readFileSync(resolve(__dirname, '../../../../supabase/pontox/033_casa_do_cliente_no_mapa.sql'), 'utf8');
    expect(sql).toContain('REVOKE ALL ON pontox.customer_places FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('CASE WHEN NOT c.dest_hidden THEN c.dest_lat END');
    expect(sql).not.toMatch(/\d{10,}/);
  });
});
