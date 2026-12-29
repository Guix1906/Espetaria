import { describe, expect, it } from 'vitest';
import { bagText, chargeText, dayTotals, phoneLinks } from '../driverMoney';

const cash = { total: 141, payment: 'DINHEIRO', paid: false, change_for: 150 };
describe('entregador: dinheiro e contato', () => {
  it('diz se é para cobrar, como e quanto levar de troco', () => {
    expect(chargeText(cash)).toEqual({ collect: true, title: 'Cobrar R$ 141,00 em dinheiro', detail: 'Troco para R$ 150,00: leve R$ 9,00.' });
    expect(chargeText({ ...cash, change_for: null }).detail).toBe('Sem troco.');
    expect(chargeText({ ...cash, change_for: 141 }).detail).toBe('Sem troco.');
    expect(chargeText({ ...cash, payment: 'CARTAO_ENTREGA' })).toMatchObject({ collect: true, detail: 'Leve a maquininha.' });
    expect(chargeText({ ...cash, paid: true })).toMatchObject({ collect: false, title: 'Já está pago' });
    expect(chargeText({ ...cash, payment: 'PIX' })).toMatchObject({ collect: false, detail: 'Pergunte à loja antes de sair.' });
  });
  it('soma o troco e lembra da maquininha antes de sair com várias', () => {
    expect(bagText([cash, { ...cash, total: 45, change_for: 50 }, { ...cash, payment: 'CARTAO_ENTREGA' }])).toBe('Leve R$ 14,00 de troco e a maquininha.');
    expect(bagText([{ ...cash, paid: true }])).toBeNull();
  });
  it('acerto do dia: pago pelo site não entra', () => {
    const d = { id: 'a', order_number: 1, customer: 'Ana', neighborhood: 'Centro', at: null, total: 30, payment: 'DINHEIRO', online: false };
    expect(dayTotals([d, { ...d, total: '20.50' }, { ...d, payment: 'CARTAO_ENTREGA', total: 40 }, { ...d, payment: 'CREDITO', online: true, total: 99 }])).toEqual({ count: 4, cash: 50.5, card: 40 });
  });
  it('telefone vira ligação e WhatsApp, com ou sem 55', () => {
    expect(phoneLinks('99 90000-0000', 7)?.call).toBe('tel:+5599900000000');
    expect(phoneLinks('5599900000000', 7)?.whats).toContain('https://wa.me/5599900000000?text=');
    expect(phoneLinks('', 7)).toBeNull();
  });
});
