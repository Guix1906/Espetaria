import { describe, expect, it } from 'vitest';
import { isOnBoardProduction } from '../../../lib/productionStatus';

describe('quadro da Sabor da Carne: quando a mesa sai de Em produção', () => {
  const now = Date.parse('2026-12-27T23:00:00Z');
  const item = (minutes: number, sector = 'GRILL', status = 'IN_PREPARATION') => ({ sector, status, created_at: new Date(now - minutes * 60000).toISOString() }) as never;

  it('espeto na brasa segura a mesa por até 30 min, como na tela da churrasqueira', () => {
    expect(isOnBoardProduction(item(5), false, now)).toBe(true);
    expect(isOnBoardProduction(item(30), false, now)).toBe(true);
    expect(isOnBoardProduction(item(31), false, now)).toBe(false);
  });

  it('conta pedida, espeto pronto, bebida e porção não ficam em produção', () => {
    expect(isOnBoardProduction(item(5), true, now)).toBe(false);
    expect(isOnBoardProduction(item(5, 'GRILL', 'READY'), false, now)).toBe(false);
    expect(isOnBoardProduction(item(5, 'BAR', 'RECEIVED'), false, now)).toBe(false);
    expect(isOnBoardProduction(item(5, 'KITCHEN', 'RECEIVED'), false, now)).toBe(false);
  });
});
