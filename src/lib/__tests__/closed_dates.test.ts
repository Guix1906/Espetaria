import { describe, expect, it } from 'vitest';
import { CLOSED_DATES, isWithinStoreHours, storeClosedText } from '../storeHours';

const at = (iso: string) => new Date(`${iso}:00-03:00`);
const botPath = '../../../supabase/functions/whatsapp-bot/logic';
const bot = await import(/* @vite-ignore */ botPath);

describe.each([
  ['site', { CLOSED_DATES, isWithinStoreHours, storeClosedText }],
  ['robô', bot],
])('Sabor da Carne fechada em 31/12 e 01/01 (%s)', (_name, m) => {
  it('não abre na quinta nem na sexta; terça e sábado abrem', () => {
    expect(m.CLOSED_DATES).toEqual(['2026-12-31', '2027-01-01']);
    expect(m.isWithinStoreHours(at('2026-12-29T19:00'))).toBe(true);
    expect(m.isWithinStoreHours(at('2026-12-31T19:00'))).toBe(false);
    expect(m.isWithinStoreHours(at('2027-01-01T19:00'))).toBe(false);
    expect(m.isWithinStoreHours(at('2027-01-02T19:00'))).toBe(true);
    expect(m.isWithinStoreHours(at('2027-01-07T19:00'))).toBe(true);
  });
  it('diz o dia certo da volta', () => {
    expect(m.storeClosedText(at('2026-12-29T23:30'))).toBe('abre sábado às 18h');
    expect(m.storeClosedText(at('2026-12-30T12:00'))).toBe('abre sábado às 18h');
    expect(m.storeClosedText(at('2026-12-31T19:00'))).toBe('abre sábado às 18h');
    expect(m.storeClosedText(at('2027-01-01T19:00'))).toBe('abre amanhã às 18h');
    expect(m.storeClosedText(at('2027-01-02T10:00'))).toBe('abre hoje às 18h');
  });
  it('"Abrir delivery hoje mesmo assim" continua valendo', () => {
    expect(m.isWithinStoreHours(at('2026-12-31T19:00'), '2026-12-31')).toBe(true);
  });
});

it('robô avisa os dias fechados e para de avisar depois', () => {
  const store = { name: 'Loja', address: null, phone: null, pixKey: null, isOpen: false, menuUrl: null, storeInfo: '', zones: [], products: [] };
  expect(bot.buildContextBlock({ ...store, now: at('2026-12-29T19:00') }, [], null)).toContain('31/12/2026 e 01/01/2027');
  expect(bot.buildContextBlock({ ...store, now: at('2027-01-02T19:00') }, [], null)).not.toContain('dias sem atendimento');
});
