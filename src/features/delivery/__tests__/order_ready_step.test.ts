import { describe, expect, it } from 'vitest';
import type { DeliveryOrder } from '../../../types/domain';
import { buildSteps, statusTitle } from '../OrderStatusView';

const order = (status: string, order_type = 'DELIVERY') => ({ status, order_type, created_at: '2026-12-21T23:00:00Z', notes: null }) as unknown as DeliveryOrder;
const currentTitle = (o: DeliveryOrder, showReady: boolean) => {
  const { steps, current } = buildSteps(o, showReady);
  return steps[current]!.title;
};

describe('etapa "Pronto" no celular do cliente', () => {
  it('Sanduba: a entrega mostra Pronto e segue para Saiu e Entregue', () => {
    expect(statusTitle(order('READY'), true)).toBe('Pronto');
    expect(currentTitle(order('READY'), true)).toBe('Pronto');
    expect(currentTitle(order('OUT_FOR_DELIVERY'), true)).toBe('Saiu para entrega');
    expect(currentTitle(order('DELIVERED'), true)).toBe('Entregue');
  });

  it('Sabor da Carne: a entrega continua Em preparo até sair', () => {
    expect(statusTitle(order('READY'), false)).toBe('Em preparo');
    expect(currentTitle(order('READY'), false)).toBe('Em preparo');
    expect(currentTitle(order('OUT_FOR_DELIVERY'), false)).toBe('Saiu para entrega');
  });

  it('retirada não ganha etapa repetida', () => {
    expect(buildSteps(order('READY', 'PICKUP'), true).steps.filter((s) => s.title === 'Pronto')).toHaveLength(1);
  });
});
