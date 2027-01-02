import { describe, expect, it } from 'vitest';
import { isLandscapePhone } from '../landscapePhone';

const phone = { width: 390, height: 844, touch: true, landscape: true };

describe('celular deitado vira tela de notebook', () => {
  it('só celular, e só deitado', () => {
    expect(isLandscapePhone(phone)).toBe(true);
    // Android troca largura e altura ao girar; iPhone não
    expect(isLandscapePhone({ ...phone, width: 844, height: 390 })).toBe(true);
    expect(isLandscapePhone({ ...phone, landscape: false })).toBe(false);
  });
  it('tablet e computador ficam como estão', () => {
    expect(isLandscapePhone({ ...phone, width: 1024, height: 768 })).toBe(false);
    expect(isLandscapePhone({ ...phone, width: 1366, height: 768, touch: false })).toBe(false);
    expect(isLandscapePhone({ ...phone, width: 1366, height: 768 })).toBe(false);
  });
});
