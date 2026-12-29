import { describe, expect, it } from 'vitest';
import { PHONE_MAX_LENGTH, maskPhone, recoverSavedPhone } from '../customerPhone';
import { isValidWhatsApp } from '../PublicMenuApp';

const typed = (text: string) => [...text].reduce((value, key) => (value.length < PHONE_MAX_LENGTH ? maskPhone(value + key) : value), '');
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe('WhatsApp do cardápio', () => {
  it('número preenchido pelo celular com +55 chega inteiro', () => {
    for (const raw of ['+55 99 90000-0001', '+55 (99) 90000-0001', '5599900000001', '099900000001', '(99) 90000-0001']) {
      expect(raw.length).toBeLessThanOrEqual(PHONE_MAX_LENGTH);
      expect(maskPhone(raw)).toBe('(99) 90000-0001');
      expect(isValidWhatsApp(maskPhone(raw))).toBe(true);
    }
  });

  it('digitado tecla por tecla dá o mesmo número, com ou sem 55', () => {
    expect(typed('99900000001')).toBe('(99) 90000-0001');
    expect(typed('5599900000001')).toBe('(99) 90000-0001');
    expect(typed('+55 99 90000-0001')).toBe('(99) 90000-0001');
  });

  it('cliente do DDD 55 de verdade continua valendo', () => {
    expect(maskPhone('55900000001')).toBe('(55) 90000-0001');
    expect(maskPhone('+55 55 90000-0001')).toBe('(55) 90000-0001');
    expect(typed('55900000001')).toBe('(55) 90000-0001');
  });

  it('número cortado que ficou salvo é pedido de novo uma vez só', () => {
    const storage = memory();
    expect(recoverSavedPhone('(55) 99900-0000', storage)).toBe('');
    expect(recoverSavedPhone('(55) 99900-0000', storage)).toBe('(55) 99900-0000');
    expect(recoverSavedPhone('(99) 90000-0001', memory())).toBe('(99) 90000-0001');
    expect(recoverSavedPhone('', memory())).toBe('');
  });
});
