import { describe, expect, it } from 'vitest';
import { brandFromNotes, brandNote } from '../../../lib/cardBrand';
import { isUsableDate } from '../../../components/ui/PeriodPicker';
import { detailOf, filterOperations, groupByDay, operationFromDelivery, operationFromPayment, operationTotals, operationsCsvRows, paymentText, type DeliveryInput, type PaymentInput } from '../operations';

const NOW = Date.parse('2026-12-27T23:00:00Z');
const delivery = (x: Partial<DeliveryInput> = {}): DeliveryInput => ({ id: 'd1', order_number: 40, order_type: 'DELIVERY', status: 'PREPARING', customer_name: 'Ana Souza', phone: '99981112222', created_at: '2026-12-27T22:30:00Z', total: 50, payment_method: 'PIX', ...x });
const op = (x: Partial<DeliveryInput> = {}, detail = {}) => operationFromDelivery(delivery(x), detail, NOW);
const payment = (x: Partial<PaymentInput> = {}): PaymentInput => ({ id: 'p1', tab_id: 't1', amount: 80, method: 'CREDITO', status: 'PAID', notes: 'Bandeira: Visa • Recebido pelo garçom Lucas', paid_at: '2026-12-27T22:40:00Z', ...x });

describe('situação de cada operação', () => {
  it('pago, a receber, aguardando, vencido, cancelado e devolver', () => {
    expect(op({ paid_at: '2026-12-27T22:31:00Z', pix_provider_id: '9' })).toMatchObject({ status: 'PAID', online: true, at: '2026-12-27T22:31:00Z', providerId: '9' });
    expect(op({ payment_method: 'DINHEIRO' })).toMatchObject({ status: 'PENDING', online: false });
    expect(op({ payment_method: 'DINHEIRO', status: 'DELIVERED', delivered_at: '2026-12-27T22:55:00Z' })).toMatchObject({ status: 'PAID', online: false, at: '2026-12-27T22:55:00Z' });
    expect(op({ status: 'AWAITING_PAYMENT', pix_provider_id: '9' })).toMatchObject({ status: 'WAITING', online: true, providerId: null });
    expect(op({ status: 'AWAITING_PAYMENT', created_at: '2026-12-27T20:00:00Z' }).status).toBe('EXPIRED');
    expect(op({ status: 'CANCELLED', updated_by: 'PIX_AUTOMATICO' })).toMatchObject({ status: 'EXPIRED', online: true });
    expect(op({ status: 'CANCELLED', cancel_reason: 'Desistiu' })).toMatchObject({ status: 'CANCELLED', detail: 'Desistiu' });
    expect(op({ status: 'CANCELLED', paid_at: '2026-12-27T22:31:00Z', pix_provider_id: '9' }).status).toBe('REFUND_DUE');
    // Cancelado depois de 1 hora do pagamento: a loja não devolve (regra do dono, 01/01)
    expect(op({ status: 'CANCELLED', paid_at: '2026-12-27T22:31:00Z', cancelled_at: '2026-12-27T23:31:00Z', pix_provider_id: '9' }).status).toBe('KEPT');
    expect(op({ status: 'CANCELLED', paid_at: '2026-12-27T22:31:00Z', cancelled_at: '2026-12-27T23:30:59Z', pix_provider_id: '9' }).status).toBe('REFUND_DUE');
    // Dinheiro anulado no Financeiro não tem o que devolver no Mercado Pago
    expect(op({ status: 'CANCELLED', paid_at: '2026-12-27T22:31:00Z', payment_method: 'DINHEIRO' }).status).toBe('CANCELLED');
    expect(op({ status: 'CANCELLED', pix_provider_id: '9' }, { refunded: true }).status).toBe('REFUNDED');
  });

  it('pagamento de mesa: pedido, bandeira e quem recebeu; estornado vira cancelado', () => {
    const o = operationFromPayment(payment(), { customer_name: 'Joana' }, { number: 5 }, [13, 12, 12], 'Caixa Maria');
    expect(o).toMatchObject({ number: '#12, #13', customer: 'Joana', place: 'Mesa 05', staff: 'Caixa Maria', brand: 'Visa', status: 'PAID', online: false });
    expect(paymentText(o)).toBe('Crédito · Visa');
    expect(operationFromPayment(payment({ status: 'CANCELLED' }), { customer_name: 'Mesa 5' }, { number: 5 }, [], null)).toMatchObject({ status: 'CANCELLED', customer: null, number: '—' });
  });
});

describe('bandeira do cartão', () => {
  it('vai e volta pela observação do pagamento; PIX não tem bandeira', () => {
    expect(brandFromNotes(`${brandNote('MASTERCARD')} • Itens: 1x Texas`)).toBe('MASTERCARD');
    expect(brandFromNotes('Recebido: R$ 50,00')).toBeNull();
    expect(operationFromPayment(payment({ method: 'PIX' }), undefined, undefined, [], null).brand).toBeNull();
  });
  it('online: só vale o registro do pagamento que ficou no pedido', () => {
    const logs = [
      { action: 'PAGAMENTO_ONLINE_DETALHE', new_data: { provider_id: '1', brand: 'Elo', last4: '1111', net: 40 } },
      { action: 'PAGAMENTO_ONLINE_DETALHE', new_data: { provider_id: '2', brand: 'Mastercard', last4: '4242', net: 47.5 } },
      { action: 'PAGAMENTO_ONLINE_DEVOLVIDO', new_data: { provider_id: '1' } },
    ];
    expect(detailOf(logs, '2')).toEqual({ brand: 'Mastercard', last4: '4242', net: 47.5 });
    expect(detailOf(logs, null)).toEqual({});
    expect(paymentText(op({ payment_method: 'CREDITO', paid_at: '2026-12-27T22:31:00Z', pix_provider_id: '2' }, detailOf(logs, '2')))).toBe('Crédito online · Mastercard · final 4242');
  });
});

describe('datas escolhidas à mão', () => {
  it('ano ainda sendo digitado não dispara a busca', () => {
    expect(['0002-12-27', '0202-12-27', '', '2026-12'].some(isUsableDate)).toBe(false);
    expect(isUsableDate('2026-12-27')).toBe(true);
  });
});

describe('totais, dias, busca e planilha', () => {
  const list = [
    op({ paid_at: '2026-12-27T22:31:00Z', pix_provider_id: '900100', total: 0.1 }, { net: 0.09 }), op({ id: 'd2', order_number: 41, status: 'DELIVERED', payment_method: 'DINHEIRO', delivered_at: '2026-12-27T22:50:00Z', total: 0.2 }),
    op({ id: 'd3', order_number: 42, status: 'CANCELLED', total: 99 }), op({ id: 'd4', order_number: 43, payment_method: 'CARTAO_ENTREGA', total: 30 }),
    operationFromPayment(payment({ amount: 80, paid_at: '2026-12-26T22:40:00Z' }), { customer_name: '=José' }, { number: 5 }, [12], 'Caixa Maria'),
  ];
  it('só o que foi pago entra no total, sem erro de centavos', () => {
    const t = operationTotals(list);
    expect(t).toMatchObject({ paid: 80.3, paidCount: 3, open: 30, openCount: 1, lost: 99, lostCount: 1, net: null });
    expect(t.byMethod).toEqual([{ method: 'CREDITO', count: 1, total: 80 }, { method: 'DINHEIRO', count: 1, total: 0.2 }, { method: 'PIX', count: 1, total: 0.1 }]);
    expect(operationTotals(list.slice(0, 1)).net).toBe(0.09);
  });
  it('agrupa por dia, do mais novo para o mais antigo', () => {
    expect(groupByDay(list).map((d) => [d.rows.length, d.paid])).toEqual([[4, 0.3], [1, 80]]);
  });
  it('busca por número exato, nome sem acento, telefone e número do Mercado Pago', () => {
    const find = (search: string) => filterOperations(list, { method: '', status: '', search }).map((o) => o.number);
    expect(find('#12')).toEqual(['#12']);
    expect(find('4')).toEqual([]);
    expect(find('jose')).toEqual(['#12']);
    expect(find('900100')).toEqual(['#40']);
    expect(find('8111')).toHaveLength(4);
    expect(filterOperations(list, { method: 'PIX', status: 'PAID', search: '' })).toHaveLength(1);
  });
  it('planilha não deixa nome virar fórmula', () => {
    expect(operationsCsvRows(list)[4]![3]).toBe("'=José");
  });
});
