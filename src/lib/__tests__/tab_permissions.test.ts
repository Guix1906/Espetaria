import { describe, expect, it } from 'vitest';
import { canCloseTabs } from '../tabPermissions';

describe('mesa só fecha no caixa', () => {
  it('caixa, gerente e dono podem receber e encerrar', () => {
    expect(canCloseTabs('MASTER')).toBe(true);
    expect(canCloseTabs('GERENTE')).toBe(true);
    expect(canCloseTabs('CAIXA')).toBe(true);
  });

  it('garçom e demais perfis não podem', () => {
    expect(canCloseTabs('GARCOM')).toBe(false);
    expect(canCloseTabs('COZINHA')).toBe(false);
    expect(canCloseTabs(undefined)).toBe(false);
  });
});
