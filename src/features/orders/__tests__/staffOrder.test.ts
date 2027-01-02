import { describe, expect, it } from 'vitest';
import type { CartItem } from '../../../stores/useCartStore';
import { EMPTY_FORM, customerMessage, maskPhoneInput, missingField, orderTotals, parseMoney, paymentOptions, staffOrderPayload, type StaffOrderForm } from '../staffOrder';

const item = (price: number, quantity = 1, extra: object = {}) => ({ id: 'i', product: { id: 'p1', name: 'Texas', price, ...extra }, quantity, doneness: null, notes: 'sem cebola' }) as unknown as CartItem;
const form = (extra: Partial<StaffOrderForm> = {}): StaffOrderForm => ({ ...EMPTY_FORM, phone: '(99) 90000-0001', name: 'Ana Exemplo', street: 'Rua A', number: '10', neighborhood: 'Centro', payment: 'DINHEIRO', ...extra });
const check = (f: StaffOrderForm, items = [item(32)]) => missingField(f, items, orderTotals(items, 2), ['Centro'], 16);

describe('pedido lançado no painel', () => {
  it('avisa o que falta, na ordem da tela', () => {
    expect(check(form(), [])).toMatch(/item/);
    expect(check(form({ phone: '9999' }))).toMatch(/WhatsApp/);
    expect(check(form({ name: '' }))).toMatch(/nome/);
    expect(check(form({ neighborhood: 'Outro' }))).toMatch(/bairro/);
    expect(check(form({ number: '' }))).toMatch(/número/);
    expect(check(form(), [item(10)])).toMatch(/mínimo.*16,00/);
    expect(check(form({ payment: null }))).toMatch(/pagamento/);
    expect(check(form({ changeFor: '20' }))).toMatch(/troco/);
    expect(check(form({ changeFor: '50' }))).toBeNull();
  });

  it('sem WhatsApp também lança; número pela metade não', () => {
    for (const type of ['DELIVERY', 'PICKUP', 'LOCAL'] as const) expect(check(form({ type, phone: '' }))).toBeNull();
    expect(check(form({ phone: '(99) 9840' }))).toMatch(/apague o número/);
    expect(staffOrderPayload(form({ phone: '' }), [item(32)], 'k').phone).toBe('');
  });

  it('retirada não pede endereço nem mínimo; consumo no local também não pede pagamento', () => {
    expect(check(form({ type: 'PICKUP', street: '', number: '', neighborhood: '' }), [item(8)])).toBeNull();
    expect(check(form({ type: 'LOCAL', street: '', number: '', neighborhood: '', payment: null }), [item(8)])).toBeNull();
  });

  it('monta o pedido: PIX recebido entra pago, PIX por link espera', () => {
    const paid = staffOrderPayload(form({ payment: 'PIX_OK' }), [item(32, 2, { pizza: { size: 'grande', flavors: ['p1'] } })], 'chave-123');
    expect(paid).toMatchObject({ order_type: 'DELIVERY', phone: '99900000001', payment_method: 'PIX', pix_received: true, cash_change_for: null, address_neighborhood: 'Centro' });
    expect(paid.items[0]).toMatchObject({ product_id: 'p1', quantity: 2, notes: 'sem cebola', pizza: { size: 'grande' } });
    expect(staffOrderPayload(form({ payment: 'PIX_LINK' }), [item(32)], 'k')).toMatchObject({ payment_method: 'PIX', pix_received: false });
    expect(staffOrderPayload(form({ payment: 'CARD_LINK' }), [item(32)], 'k')).toMatchObject({ payment_method: 'CARTAO_ONLINE', pix_received: false, cash_change_for: null });
    expect(staffOrderPayload(form({ changeFor: '50,00' }), [item(32)], 'k')).toMatchObject({ payment_method: 'DINHEIRO', cash_change_for: 50 });
    const local = staffOrderPayload(form({ type: 'LOCAL' }), [item(32)], 'k', 5);
    expect(local).not.toHaveProperty('payment_method');
    expect(local).not.toHaveProperty('address_street');
    expect(local).not.toHaveProperty('cashback');
  });

  it('pedido novo com pagamento online: PIX e cartao so pelo link', () => {
    const ids = (o: Partial<Parameters<typeof paymentOptions>[0]>) => paymentOptions({ type: 'DELIVERY', editing: false, online: true, card: true, ...o }).map((p) => p.id);
    expect(ids({})).toEqual(['PIX_LINK', 'CARD_LINK', 'DINHEIRO', 'CARTAO_ENTREGA']);
    expect(ids({ card: false })).toEqual(['PIX_LINK', 'DINHEIRO', 'CARTAO_ENTREGA']);
    expect(ids({ online: false })).toEqual(['DINHEIRO', 'CARTAO_ENTREGA', 'PIX_OK']);
    expect(ids({ editing: true })).toEqual(['DINHEIRO', 'CARTAO_ENTREGA', 'PIX_OK']);
  });
  it('telefone, dinheiro e total', () => {
    expect(maskPhoneInput('5599984099309')).toBe('(99) 98409-9309');
    expect(maskPhoneInput('9998')).toBe('(99) 98');
    expect(parseMoney('1.250,50')).toBe(1250.5);
    expect(parseMoney('')).toBeNull();
    expect(orderTotals([item(22), item(6, 2)], 5, 5.04)).toEqual({ subtotal: 34, fee: 5, cashback: 5.04, total: 33.96 });
  });

  it('mensagem para o cliente leva o link certo', () => {
    const base = { order_number: 12, total: 34, duplicate: false };
    expect(customerMessage(form(), { ...base, awaiting_payment: true }, 'https://x')).toContain('pague por aqui: https://x');
    expect(customerMessage(form(), { ...base, awaiting_payment: false }, null)).toBe('Olá, Ana! Seu pedido #12 no Sanduba do Del ficou em R$ 34,00. Já está em preparo.');
  });
});
