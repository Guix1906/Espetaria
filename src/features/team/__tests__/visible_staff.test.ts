import { describe, expect, it } from 'vitest';
import { withoutRemoved } from '../visibleStaff';

describe('Equipe sem os excluídos', () => {
  const active = { id: 'a', is_active: true, has_login: true };
  const paused = { id: 'b', is_active: false, has_login: true };
  const removed = { id: 'c', is_active: false, has_login: false };
  const unknown = { id: 'd', is_active: false, has_login: undefined };

  it('tira o excluído e mantém o desativado, que pode voltar', () => {
    expect(withoutRemoved([active, paused, removed], false).map((m) => m.id)).toEqual(['a', 'b']);
  });
  it('inativo ainda não conferido espera o carregamento, mas não some se a conferência falhar', () => {
    expect(withoutRemoved([active, unknown], true).map((m) => m.id)).toEqual(['a']);
    expect(withoutRemoved([active, unknown], false).map((m) => m.id)).toEqual(['a', 'd']);
  });
});
