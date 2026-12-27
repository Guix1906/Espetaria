import { describe, expect, it } from 'vitest';
import { LATE_PRINT_MS, lateOrderIds, trackWaiting } from '../latePrints';

const job = (id: string, order_id = id) => ({ id, order_id });

describe('cupom que não saiu na impressora', () => {
  it('só avisa depois de 1 minuto parado, contado neste aparelho', () => {
    const seen = trackWaiting(new Map(), [job('a')], 1000);
    expect(lateOrderIds(seen, [job('a')], 1000 + LATE_PRINT_MS - 1)).toEqual([]);
    expect(lateOrderIds(seen, [job('a')], 1000 + LATE_PRINT_MS)).toEqual(['a']);
  });

  it('cupom que imprimiu some do aviso e recomeça a contagem se voltar', () => {
    let seen = trackWaiting(new Map(), [job('a')], 0);
    seen = trackWaiting(seen, [], 30_000);
    expect(seen.size).toBe(0);
    seen = trackWaiting(seen, [job('a')], LATE_PRINT_MS);
    expect(lateOrderIds(seen, [job('a')], LATE_PRINT_MS + 10)).toEqual([]);
  });

  it('churrasqueira e cozinha do mesmo pedido viram um aviso só', () => {
    const waiting = [job('grill', 'p1'), job('cozinha', 'p1')];
    expect(lateOrderIds(trackWaiting(new Map(), waiting, 0), waiting, LATE_PRINT_MS)).toEqual(['p1']);
  });
});
