import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeliveryOrder } from '../../../types/domain';
import { RefundBanners, type RefundRow } from '../RefundNotices';

const NOW = Date.parse('2027-01-02T01:00:00Z');
const order = { id: 'a', order_number: 7, customer_name: 'Ana', total: 30, status: 'CANCELLED', paid_at: '2027-01-02T00:30:00Z', cancelled_at: '2027-01-02T00:50:00Z', pix_provider_id: '9' } as unknown as DeliveryOrder;
const row = (x: Partial<RefundRow> = {}): RefundRow => ({ order_id: 'a', status: 'PENDING', amount: 30, done_at: null, order: { order_number: 7, customer_name: 'Ana' }, ...x });
const html = (orders: DeliveryOrder[], rows: RefundRow[]) => renderToStaticMarkup(<RefundBanners orders={orders} rows={rows} now={NOW} />);

describe('faixas de devolução na aba Delivery', () => {
  it('voltando, devolvido e o que precisa de gente', () => {
    expect(html([order], [row()])).toContain('Não devolva à mão');
    expect(html([order], [row({ status: 'FAILED' })])).toContain('Devolver pagamento no Mercado Pago');
    const done = html([], [row({ status: 'DONE', done_at: '2027-01-02T00:55:00Z' })]);
    expect(done).toContain('Devolvido ao cliente');
    expect(done).toContain('#7 Ana');
  });
  it('acabou de cancelar: nunca pisca "devolva à mão"', () => {
    const fresh = { ...order, cancelled_at: '2027-01-02T00:59:30Z' } as DeliveryOrder;
    expect(html([fresh], [])).toContain('Não devolva à mão');
    expect(html([order], [])).toContain('Devolver pagamento no Mercado Pago');
  });
  it('devolvido some depois de 2 horas', () => {
    expect(html([], [row({ status: 'DONE', done_at: '2027-01-01T22:59:00Z' })])).toBe('');
  });
});
