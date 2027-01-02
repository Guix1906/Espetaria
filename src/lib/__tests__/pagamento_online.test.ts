import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { isMercadoPagoUrl } from '../../features/delivery/DeliveryTrackingModal';
import { mpStatusText } from '../../features/settings/OnlinePaymentCard';

let pay: any;
beforeAll(async () => {
  pay = await import(/* @vite-ignore */ resolve(__dirname, '../../../supabase/functions/pagamento-online/logic.ts'));
});

const order = { id: '11111111-2222-3333-4444-555555555555', order_number: 77, total: 45.5, status: 'AWAITING_PAYMENT', customer_name: 'Ana', phone: '99999999999', created_at: '2026-12-20T22:00:00Z' };
const paid = { id: 9, status: 'approved', external_reference: order.id, transaction_amount: 45.5, currency_id: 'BRL', payment_type_id: 'credit_card', payment_method_id: 'visa' };

describe('Pagamento online do Sanduba do Del', () => {
  it('só libera pagamento aprovado, do pedido certo, no valor certo e em real', () => {
    expect(pay.outcomeOf(paid, order)).toBe('release');
    for (const wrong of [{ status: 'pending' }, { status: 'in_process' }, { status: 'rejected' }, { external_reference: 'outro' }, { transaction_amount: 45 }, { currency_id: 'ARS' }, { id: undefined }]) {
      expect(pay.outcomeOf({ ...paid, ...wrong }, order)).toBe('ignore');
    }
    expect(pay.outcomeOf({ ...paid, status: 'refunded' }, order)).toBe('refund');
    expect(pay.outcomeOf({ ...paid, status: 'charged_back' }, order)).toBe('refund');
  });

  it('devolução: só do pagamento deste pedido, e nunca duas vezes', () => {
    const step = (p: object, refund: string | null = null) => pay.refundStep({ ...paid, ...p }, order.id, refund);
    expect(step({})).toBe('send');
    expect(step({}, 'in_process')).toBe('wait');
    expect(step({}, 'approved')).toBe('done');
    expect(step({}, 'rejected')).toBe('send');
    expect(step({ status: 'refunded' })).toBe('done');
    expect(step({ status: 'pending' })).toBe('invalid');
    expect(step({ external_reference: 'outro' })).toBe('invalid');
    expect(step({ external_reference: 'outro', status: 'refunded' })).toBe('invalid');
  });

  it('grava crédito, débito ou PIX', () => {
    expect(pay.methodOf(paid)).toBe('CREDITO');
    expect(pay.methodOf({ ...paid, payment_type_id: 'debit_card' })).toBe('DEBITO');
    expect(pay.methodOf({ payment_type_id: 'bank_transfer', payment_method_id: 'pix' })).toBe('PIX');
    expect(pay.methodOf({ payment_type_id: 'account_money' })).toBe('CARTAO_ONLINE');
  });

  it('Financeiro: bandeira, final e líquido do cartão; no PIX só o líquido', () => {
    expect(pay.detailOfPayment({ ...paid, payment_method_id: 'debmaster', payment_type_id: 'debit_card', card: { last_four_digits: '4242' }, transaction_details: { net_received_amount: 43.2 } })).toEqual({ provider_id: '9', brand: 'Mastercard', last4: '4242', net: 43.2 });
    expect(pay.detailOfPayment({ ...paid, payment_type_id: 'bank_transfer', payment_method_id: 'pix', card: {}, transaction_details: { net_received_amount: 45.05 } })).toEqual({ provider_id: '9', brand: null, last4: null, net: 45.05 });
    expect(pay.detailOfPayment(paid)).toEqual({ provider_id: '9', brand: 'Visa', last4: null, net: null });
  });

  it('página do cartão: valor do pedido, sem boleto/PIX/parcelas, vence junto com o pedido', () => {
    const p = pay.buildPreference(order, { notificationUrl: 'https://x/fn', appUrl: 'https://loja.app/', minutes: 30, storeName: 'Sanduba do Del' });
    expect(p.items[0]).toMatchObject({ unit_price: 45.5, quantity: 1, currency_id: 'BRL' });
    expect(p.back_urls.success).toBe(`https://loja.app/?pedido=${order.id}`);
    expect(p).toMatchObject({ binary_mode: true, external_reference: order.id, expiration_date_to: '2026-12-20T19:30:00.000-03:00' });
    expect(p.payment_methods).toEqual({ excluded_payment_types: [{ id: 'ticket' }, { id: 'bank_transfer' }, { id: 'atm' }], installments: 1 });
  });

  it('prazo nunca fica abaixo do mínimo do PIX', () => {
    expect([undefined, 15, 45].map(pay.payMinutes)).toEqual([30, 30, 45]);
  });

  it('só abre endereço do Mercado Pago', () => {
    expect(isMercadoPagoUrl('https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=1')).toBe(true);
    for (const bad of ['http://www.mercadopago.com.br/x', 'https://mercadopago.com.br.golpe.com', 'https://xmercadopago.com', 'javascript:alert(1)', undefined]) expect(isMercadoPagoUrl(bad)).toBe(false);
  });

  it('só deixa ligar com a chave funcionando', () => {
    expect(mpStatusText({ configured: false }).ok).toBe(false);
    expect(mpStatusText({ configured: true, valid: false }).ok).toBe(false);
    expect(mpStatusText({ failed: true }).ok).toBe(false);
    expect(mpStatusText({ configured: true, database: false }).ok).toBe(false);
    expect(mpStatusText({ configured: true, valid: true }).ok).toBe(true);
  });
});
