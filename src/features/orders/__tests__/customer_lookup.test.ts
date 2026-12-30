import { describe, expect, it } from 'vitest';
import { addressLine, fieldsOf, filledBy, isFilled, searchTerm, withoutFilled } from '../customerLookup';
import { EMPTY_FORM } from '../staffOrder';

const person = (over = {}) => ({ phone: '99900000001', name: 'José Exemplo', street: 'Rua Um', number: '10', neighborhood: 'Centro', complement: 'Casa', reference: null, ...over });

describe('clientes guardados no Lançar pedido', () => {
  it('procura com 3 letras ou 4 números', () => {
    expect(['jo', '(99) 9', '', '..'].map(searchTerm)).toEqual([null, null, null, null]);
    expect(searchTerm(' José ')).toBe('José');
    expect(searchTerm('(99) 90000-0001')).toBe('99900000001');
    expect(searchTerm('+55 99 90000-0001')).toBe('99900000001');
  });

  it('o que já está na tela não aparece; outro endereço da mesma pessoa aparece', () => {
    const form = { ...EMPTY_FORM, ...fieldsOf(person()), phone: '(99) 90000-0001' };
    expect(isFilled(person(), form)).toBe(true);
    expect(isFilled(person({ street: 'Rua do Trabalho' }), form)).toBe(false);
    expect(isFilled(person({ street: null, number: null }), form)).toBe(true);
    expect(addressLine(person())).toBe('Rua Um, 10 · Centro');
    expect(addressLine(person({ street: null }))).toBeNull();
  });

  it('telefone corrigido: sai o que era do outro cliente, fica o que ela digitou', () => {
    const typed = { ...EMPTY_FORM, complement: 'Portão verde' };
    const after = { ...typed, name: 'José Exemplo', street: 'Rua Um', number: '10', neighborhood: 'Centro' };
    const filled = filledBy(typed, after);
    expect(withoutFilled(after, filled)).toEqual(typed);
    expect(withoutFilled({ ...after, number: '12' }, filled)).toEqual({ ...typed, number: '12' });
  });
});
