import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextStep, orderFlags, readyWait } from '../orderBoard';
import { flushSteps, hasPendingSteps, startStep, undoGroup, undoStep, UNDO_MS, usePendingSteps } from '../pendingSteps';

describe('toque com Desfazer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { flushSteps(); vi.useRealTimers(); });

  it('só grava depois do prazo, uma vez', () => {
    const commit = vi.fn();
    expect(startStep('a', 'Saindo', commit)).toBe(true);
    expect(startStep('a', 'Saindo', commit)).toBe(false);
    vi.advanceTimersByTime(UNDO_MS - 1);
    expect(commit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(usePendingSteps.getState().steps).toEqual({});
  });

  it('desfez: nada é gravado', () => {
    const commit = vi.fn();
    startStep('b', 'Saindo', commit);
    vi.advanceTimersByTime(1000);
    undoStep('b');
    vi.advanceTimersByTime(UNDO_MS * 2);
    expect(commit).not.toHaveBeenCalled();
    expect(hasPendingSteps()).toBe(false);
  });

  it('clique duplo não desfaz sem querer, e o toque atrasado no Desfazer não vira a etapa seguinte', () => {
    const commit = vi.fn();
    startStep('c', 'Saindo', commit);
    vi.advanceTimersByTime(200);
    undoStep('c');
    vi.advanceTimersByTime(UNDO_MS);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(startStep('c', 'Entregue', commit)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(startStep('c', 'Entregue', commit)).toBe(true);
  });

  it('várias saindo juntas: dá para desfazer uma ou todas', () => {
    const done: string[] = [];
    ['1', '2', '3'].forEach((k) => startStep(k, 'Saindo', () => done.push(k), 'saida'));
    startStep('mesa', 'Pronto', () => done.push('mesa'));
    vi.advanceTimersByTime(1000);
    undoStep('2');
    expect(Object.keys(usePendingSteps.getState().steps).sort()).toEqual(['1', '3', 'mesa']);
    undoGroup('saida');
    vi.advanceTimersByTime(UNDO_MS);
    expect(done).toEqual(['mesa']);
  });

  it('fechou a janela no meio: grava na hora', () => {
    const commit = vi.fn();
    startStep('d', 'Saindo', commit);
    flushSteps();
    expect(commit).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(UNDO_MS);
    expect(commit).toHaveBeenCalledTimes(1);
  });
});

describe('informações do cartão', () => {
  const order = (x = {}) => ({ status: 'READY', order_type: 'DELIVERY', notes: null, payment_method: 'DINHEIRO', paid_at: null, cash_change_for: 100, total: 55, ...x }) as never;

  it('troco só quando vai precisar levar', () => {
    expect(orderFlags(order()).change).toBe('Troco p/ 100');
    expect(orderFlags(order({ cash_change_for: 52.5, total: 50 })).change).toBe('Troco p/ 52,50');
    for (const x of [{ cash_change_for: null }, { cash_change_for: 55 }, { paid_at: '2027-01-01' }, { payment_method: 'PIX' }]) expect(orderFlags(order(x)).change).toBeNull();
  });

  it('recado só na entrega (na retirada a observação é marca do sistema)', () => {
    expect(orderFlags(order({ notes: ' Ligar ao chegar ' })).message).toBe('Ligar ao chegar');
    expect(orderFlags(order({ notes: 'CONSUMIR NO LOCAL', order_type: 'PICKUP' })).message).toBeNull();
    expect(orderFlags(order({ notes: '  ' })).message).toBeNull();
  });

  it('pronto esperando: âmbar com 10 min, vermelho com 20', () => {
    const now = Date.parse('2027-01-01T21:30:00Z');
    const ago = (m: number) => new Date(now - m * 60000).toISOString();
    expect([9, 10, 19, 20].map((m) => readyWait(ago(m), now)?.level)).toEqual(['ok', 'soon', 'soon', 'late']);
    expect(readyWait(null, now)).toBeNull();
  });

  it('próxima etapa de cada pedido', () => {
    const to = (x: object) => nextStep(order(x))?.to;
    expect(to({ status: 'PREPARING' })).toBe('READY');
    expect(to({})).toBe('OUT_FOR_DELIVERY');
    expect(to({ order_type: 'PICKUP' })).toBe('DELIVERED');
    expect(to({ status: 'OUT_FOR_DELIVERY' })).toBe('DELIVERED');
    expect(nextStep(order({ status: 'AWAITING_PAYMENT' }))).toBeNull();
  });
});
