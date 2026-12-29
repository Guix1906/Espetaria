import { useCallback, useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useLivePolling } from '../../lib/useLivePolling';
import type { LatLng } from './cityGraph';

/** Funções do banco em supabase/pontox/025_motoboy_no_mapa.sql (só Sanduba do Del). */
export interface Courier {
  dest: LatLng | null;
  /** A loja já tem a casa. Pedido feito só pelo número (endereço salvo): sem o ponto aqui, por privacidade. */
  marked: boolean;
  state: 'NONE' | 'WAITING' | 'GOING' | 'DONE';
  driver: string;
  /** Na fila: quantas entregas ele faz antes desta. */
  before: number;
  /** Última posição, só enquanto a entrega deste cliente está a caminho. */
  position: LatLng | null;
  /** Quando a posição foi medida, no relógio deste aparelho. */
  seenAt: number;
}
export const COURIER_MS = 4000;

const point = (lat: unknown, lng: unknown): LatLng | null => (typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null);
export function toCourier(data: unknown, now: number): Courier | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  return {
    dest: point(d.dest_lat, d.dest_lng), marked: d.marked === true || point(d.dest_lat, d.dest_lng) !== null, state: (d.state as Courier['state']) ?? 'NONE', driver: String(d.driver ?? ''), before: Number(d.before ?? 0),
    position: point(d.lat, d.lng), seenAt: now - Number(d.age ?? 0) * 1000,
  };
}

/** Situação do entregador deste pedido: consulta seguida só com o pedido na rua. */
export function useCourier(orderId: string, enabled: boolean, live: boolean) {
  const [courier, setCourier] = useState<Courier | null>(null);
  const load = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const { data, error } = await supabase.rpc('get_courier', { p_order_id: orderId });
    if (!error) setCourier(toCourier(data, Date.now()));
  }, [orderId]);
  useEffect(() => { if (enabled) void load(); }, [enabled, live, load]);
  useLivePolling(load, COURIER_MS, enabled && live && isSupabaseConfigured);
  return { courier, reload: load };
}

/** Guarda a casa marcada no mapa. Insiste sozinho, porque o pedido já foi enviado e o cliente seguiu em frente. */
export async function saveDestination(orderId: string, home: LatLng, tries = 4): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  for (let i = 0; ; i++) {
    const { error } = await supabase.rpc('set_delivery_destination', { p_order_id: orderId, p_lat: home.lat, p_lng: home.lng });
    if (!error) return null;
    if (error.code === 'P0001' || i >= tries - 1) return error.message;
    await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
  }
}

/* ---------- motoboy ---------- */

export interface DriverDelivery {
  id: string; order_number: number; status: string; customer: string; street: string; number: string; neighborhood: string;
  complement: string | null; reference: string | null; notes: string | null; dest_lat: number | null; dest_lng: number | null;
  state: Courier['state']; other_driver: string | null;
  /** Está com este celular; seq = ordem na saída; pick = já vem marcado para sair. */
  mine: boolean; seq: number; pick: boolean;
  /** Desde a 040: dinheiro, sacola e contato. */
  phone?: string | null; total?: number; payment?: string; paid?: boolean; change_for?: number | null; items?: { q: number; n: string }[];
  /** Só nos que a cozinha ainda prepara: quando o cliente pediu. */
  at?: string;
}
const KEYS = { name: 'sanduba.motoboy.nome', device: 'sanduba.motoboy.aparelho' };
const read = (key: string) => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* sem armazenamento */ } };
export const savedDriverName = () => read(KEYS.name);
export const saveDriverName = (name: string) => write(KEYS.name, name);
let device = '';
/** Identifica o celular: se a página recarregar no meio da entrega, ela continua. */
export function driverDevice() {
  device ||= read(KEYS.device);
  if (!device) { device = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''); write(KEYS.device, device); }
  return device;
}

export interface DriverCall { data: unknown; error: string | null; offline: boolean }
export async function driverCall(fn: 'driver_deliveries' | 'driver_day' | 'driver_start_trip' | 'driver_start' | 'driver_report' | 'driver_finish', token: string, args: Record<string, unknown> = {}): Promise<DriverCall> {
  try {
    const { data, error } = await supabase.rpc(fn, { p_token: token, p_device: driverDevice(), ...args });
    // Sem código = nem chegou ao banco
    return { data, error: error?.message ?? null, offline: !!error && !error.code };
  } catch { return { data: null, error: 'Sem internet.', offline: true }; }
}

/** Fila de envio da posição: manda só a mais nova, uma de cada vez. */
export function usePositionSender(token: string, active: boolean, onEnded: () => void) {
  const [sentAt, setSentAt] = useState(0);
  const latest = useRef<{ lat: number; lng: number; heading: number | null; at: number } | null>(null);
  const sending = useRef(false);
  const ended = useRef(onEnded); ended.current = onEnded;
  const push = useCallback((p: GeolocationPosition) => { latest.current = { lat: p.coords.latitude, lng: p.coords.longitude, heading: Number.isFinite(p.coords.heading) ? p.coords.heading : null, at: Date.now() }; }, []);
  useEffect(() => {
    if (!active) { latest.current = null; setSentAt(0); return; }
    let alive = true;
    const send = async () => {
      const p = latest.current;
      // Leitura velha não vale como "agora": o celular parou de medir
      if (!p || sending.current || Date.now() - p.at > 20000) return;
      sending.current = true;
      const { data, error } = await driverCall('driver_report', token, { p_lat: p.lat, p_lng: p.lng, p_heading: p.heading });
      sending.current = false;
      if (!alive) return;
      if (!error) { setSentAt(Date.now()); if (data === false) ended.current(); }
    };
    const first = window.setTimeout(send, 1200), timer = window.setInterval(send, COURIER_MS);
    return () => { alive = false; window.clearTimeout(first); window.clearInterval(timer); };
  }, [active, token]);
  return { push, sentAt };
}
