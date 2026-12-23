import { describe, expect, it, vi } from 'vitest';

vi.stubEnv('VITE_BRAND', 'pontox');
const { isWithinStoreHours, storeClosedText } = await import('../storeHours');

// 22/12/2026 é terça-feira; horário de Brasília
const at = (day: number, hour: number) => new Date(`2026-12-${day}T${String(hour).padStart(2, '0')}:00:00-03:00`);

describe('folga do Sanduba do Del: terça', () => {
  it('terça fechado o dia todo; quarta abre normalmente', () => {
    expect(isWithinStoreHours(at(22, 19))).toBe(false);
    expect(isWithinStoreHours(at(23, 19))).toBe(true);
    expect(isWithinStoreHours(at(23, 10))).toBe(false);
  });
  it('avisa o dia certo de volta', () => {
    expect(storeClosedText(at(23, 10))).toBe('abre hoje às 18h');
    expect(storeClosedText(at(21, 23))).toBe('abre quarta às 18h');
    expect(storeClosedText(at(22, 12))).toBe('abre amanhã às 18h');
  });
});
