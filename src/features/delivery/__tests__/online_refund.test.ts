import { describe, expect, it } from 'vitest';
import type { DeliveryOrder } from '../../../types/domain';
import { cancelledByCustomer, justRefunded } from '../chimeOrders';
import { cancelledTooLate, refundsOnCancel } from '../onlineRefund';
import { splitRefunds } from '../RefundNotices';

const was = (status: string, paid = true) => new Map([['a', { status, paid }]]);

const PAID = '2027-01-01T22:00:00.000Z';
const at = (min: number, sec = 0) => new Date(Date.parse(PAID) + min * 60000 + sec * 1000).toISOString();
const order = (x: object = {}) => ({ id: 'a', order_number: 7, customer_name: 'Ana', total: 30, status: 'CANCELLED', paid_at: PAID, pix_provider_id: '9', cancelled_at: at(20), ...x }) as unknown as DeliveryOrder;

describe('cancelamento com devolução (1 hora do pagamento)', () => {
  it('antes de 1 hora volta; completou 1 hora, não', () => {
    expect(refundsOnCancel(order(), Date.parse(at(59, 59)))).toBe(true);
    expect(refundsOnCancel(order(), Date.parse(at(60)))).toBe(false);
    expect(refundsOnCancel(order({ pix_provider_id: null }), Date.parse(at(5)))).toBe(false);
    expect(cancelledTooLate(order({ cancelled_at: at(59, 59) }))).toBe(false);
    expect(cancelledTooLate(order({ cancelled_at: at(60) }))).toBe(true);
    // Pagou depois que o pedido já tinha vencido: alguém precisa devolver
    expect(cancelledTooLate(order({ cancelled_at: at(-5) }))).toBe(false);
  });

  it('painel: não manda devolver à mão o que já está voltando nem o que passou de 1 hora', () => {
    const list = [order({ id: 'vai' }), order({ id: 'falhou' }), order({ id: 'vencido', cancelled_at: at(-5) }), order({ id: 'tarde', cancelled_at: at(98) }), order({ id: 'pronto' })];
    const { going, manual } = splitRefunds(list, { vai: 'PENDING', falhou: 'FAILED', pronto: 'DONE' });
    expect(going.map((o) => o.id)).toEqual(['vai']);
    expect(manual.map((o) => o.id)).toEqual(['falhou', 'vencido']);
  });

  it('avisa a loja uma vez quando o cliente cancela', () => {
    const gone = order({ cancel_reason: 'Cancelado pelo cliente' });
    expect(cancelledByCustomer([gone], was('PREPARING'))).toHaveLength(1);
    expect(cancelledByCustomer([gone], was('CANCELLED'))).toHaveLength(0);
    expect(cancelledByCustomer([gone], new Map())).toHaveLength(0);
    // Mercado Pago confirmou: avisa uma vez que o dinheiro voltou
    expect(justRefunded([order({ paid_at: null })], was('CANCELLED'))).toHaveLength(1);
    expect(justRefunded([order({ paid_at: null })], was('CANCELLED', false))).toHaveLength(0);
    expect(justRefunded([order()], was('CANCELLED'))).toHaveLength(0);
    expect(justRefunded([order({ status: 'PREPARING', paid_at: null })], was('PREPARING'))).toHaveLength(0);
    expect(cancelledByCustomer([order({ cancel_reason: 'Faltou pão' })], was('PREPARING'))).toHaveLength(0);
  });
});
