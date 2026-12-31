import { afterEach, describe, expect, it, vi } from 'vitest';
import { BELL_SECONDS, renderBell } from '../../../lib/deskBell';
import { isNewForStore, readSeen, ringingOrders, saveSeen } from '../chimeOrders';

const order = (over = {}) => ({ id: 'a', status: 'PREPARING' as const, notes: null, source: 'CARDAPIO', ...over });

describe('sininho de pedido novo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('toca para entrega e retirada do cliente que ainda vão ser preparadas', () => {
    expect(isNewForStore(order())).toBe(true);
    expect(isNewForStore(order({ status: 'PENDING', source: null }))).toBe(true);
    // Só depois de pago; o que a operadora lançou ela já sabe; pronto, saiu ou cancelado não é novo
    for (const over of [{ status: 'AWAITING_PAYMENT' }, { source: 'PAINEL' }, { status: 'READY' }, { status: 'OUT_FOR_DELIVERY' }, { status: 'DELIVERED' }, { status: 'CANCELLED' }, { notes: 'CONSUMIR NO LOCAL - mesa 3' }]) {
      expect(isNewForStore(order(over) as never), JSON.stringify(over)).toBe(false);
    }
  });

  it('cada pedido toca uma vez: o que já tocou não volta, o que faltou toca', () => {
    expect(ringingOrders([order(), order({ id: 'b' })], new Set(['a'])).map((o) => o.id)).toEqual(['b']);
  });

  it('o visto fica no aparelho: recarregar a tela não toca de novo, nem perde o que ninguém viu', () => {
    const box = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) });
    expect(readSeen()).toBeNull();
    saveSeen(new Set(['a']));
    expect(ringingOrders([order(), order({ id: 'b' })], readSeen()!).map((o) => o.id)).toEqual(['b']);
    saveSeen(new Set(Array.from({ length: 500 }, (_, i) => `p${i}`)));
    expect(readSeen()!.size).toBe(200);
    expect(readSeen()!.has('p499')).toBe(true);
  });

  it('o som é forte, sem estourar, e tem os dois toques', () => {
    const rate = 8000, wave = renderBell(rate);
    expect(wave.length).toBe(Math.ceil(BELL_SECONDS * rate));
    const peak = (from: number, to: number) => wave.slice(from * rate, to * rate).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(0, 2)).toBeCloseTo(0.9, 2);
    expect(peak(0, 0.05)).toBeGreaterThan(peak(0.22, 0.27));
    expect(peak(0.28, 0.35)).toBeGreaterThan(peak(0.22, 0.27));
    expect(Math.abs(wave.at(-1)!)).toBeLessThan(0.05);
  });
});
