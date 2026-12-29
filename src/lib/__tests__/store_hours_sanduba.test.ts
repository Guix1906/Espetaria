import { describe, expect, it, vi } from 'vitest';

vi.stubEnv('VITE_BRAND', 'pontox');
const { isWithinStoreHours, storeClosedText } = await import('../storeHours');

// 22/12/2026 é terça-feira; horário de Brasília
const at = (day: number, hour: number, minute = 0) => new Date(`2026-12-${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-03:00`);

describe('Sanduba do Del: 18h30 às 23h, folga na quinta', () => {
  it('quinta fechado o dia todo; terça e quarta abrem', () => {
    expect(isWithinStoreHours(at(24, 19))).toBe(false);
    expect(isWithinStoreHours(at(22, 19))).toBe(true);
    expect(isWithinStoreHours(at(23, 18, 29))).toBe(false);
    expect(isWithinStoreHours(at(23, 18, 30))).toBe(true);
    expect(isWithinStoreHours(at(23, 22, 59))).toBe(true);
    expect(isWithinStoreHours(at(23, 23))).toBe(false);
    expect(isWithinStoreHours(at(23, 19))).toBe(true);
    expect(isWithinStoreHours(at(23, 10))).toBe(false);
  });
  it('avisa o dia certo de volta', () => {
    expect(storeClosedText(at(23, 10))).toBe('abre hoje às 18h30');
    expect(storeClosedText(at(23, 18, 10))).toBe('abre hoje às 18h30');
    expect(storeClosedText(at(23, 19))).toBe('atendimento hoje até 23h');
    expect(storeClosedText(at(23, 23, 40))).toBe('abre sexta às 18h30');
    expect(storeClosedText(at(24, 12))).toBe('abre amanhã às 18h30');
  });
});
