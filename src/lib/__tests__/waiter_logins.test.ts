import { describe, expect, it } from 'vitest';
import { MANAGER_OPTION, waiterChoices } from '../waiterLogins';

const lucas = { name: 'Lucas', login: 'loja+lucas@x.com' };
const maria = { name: 'Maria', login: 'loja+maria@x.com' };
const first = { name: 'Ana', login: 'loja@x.com' };

describe('entrada do garçom com e-mail compartilhado', () => {
  it('e-mail só de garçons: escolhe o nome; um garçom só entra direto', () => {
    expect(waiterChoices('loja@x.com', [first, lucas])).toEqual([first, lucas]);
    expect(waiterChoices(' LOJA@x.com ', [first])).toEqual([]);
  });
  it('mesmo e-mail do dono: mostra os garçons (mesmo sendo um só) e a opção da gerência', () => {
    expect(waiterChoices('loja@x.com', [lucas])).toEqual([lucas, { name: MANAGER_OPTION, login: 'loja@x.com' }]);
    expect(waiterChoices('loja@x.com', [lucas, maria]).map((l) => l.name)).toEqual(['Lucas', 'Maria', MANAGER_OPTION]);
  });
  it('e-mail sem garçom: entra direto', () => {
    expect(waiterChoices('dono@x.com', [])).toEqual([]);
  });
});
