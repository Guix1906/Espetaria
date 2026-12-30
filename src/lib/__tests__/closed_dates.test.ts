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

it('na quinta e na sexta o robô só tem o aviso fixo da volta no sábado', () => {
  const text = 'Olá! Hoje a Espetaria Sabor da Carne está fechada. Voltamos a abrir no *sábado, 02/01, às 18h*.';
  const notice = (iso: string, override?: string) => bot.closedDateNotice(at(iso), 'Espetaria Sabor da Carne', override);
  for (const t of ['2026-12-31T00:01', '2026-12-31T19:00', '2027-01-01T10:00', '2027-01-01T23:59']) expect(notice(t)).toBe(text);
  for (const t of ['2026-12-30T23:59', '2027-01-02T00:01', '2027-01-02T19:00', '2027-01-06T19:00']) expect(notice(t)).toBeNull();
  expect(notice('2026-12-31T19:00', '2026-12-31')).toBeNull();
});

it('robô avisa os dias fechados e para de avisar depois', () => {
  const store = { name: 'Loja', address: null, phone: null, pixKey: null, isOpen: false, menuUrl: null, storeInfo: '', zones: [], products: [] };
  expect(bot.buildContextBlock({ ...store, now: at('2026-12-29T19:00') }, [], null)).toContain('31/12/2026 e 01/01/2027');
  expect(bot.buildContextBlock({ ...store, now: at('2027-01-02T19:00') }, [], null)).not.toContain('dias sem atendimento');
});
