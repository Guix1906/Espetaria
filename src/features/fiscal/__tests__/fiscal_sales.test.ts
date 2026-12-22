import { describe, expect, it } from 'vitest';
import { filterFiscalSales, fiscalCsvRows, fiscalTotals, reviewBatch, saleFromDelivery, saleFromTab, type FiscalSale } from '../fiscalSales';
import { tabsForRole } from '../../../components/layout/navigation';

const item = { product_id: 'p1', name: 'X-Burguer', quantity: 2, unitPrice: 20 };
const tab = { id: 't1', customer_name: 'Ana', opened_at: '2026-12-19T20:00:00Z', closed_at: '2026-12-19T21:00:00Z', service_fee: 4, discount: 0 };
const order = { id: 'd1', order_number: 12, order_type: 'DELIVERY' as const, customer_name: 'João', created_at: '2026-12-19T22:00:00Z', status: 'DELIVERED' as const, notes: null, payment_method: 'PIX' as const, delivery_fee: 5, total: 45, paid_at: null };

describe('Vendas para nota fiscal', () => {
  it('mesa com pagamento dividido é uma venda só, com as duas formas', () => {
    const sale = saleFromTab(tab, { number: 5 }, [item], [{ method: 'PIX', amount: 20 }, { method: 'DINHEIRO', amount: 14 }, { method: 'PIX', amount: 10 }])!;
    expect(sale).toMatchObject({ code: 'Mesa 05', type: 'Mesa', total: 44, issues: [] });
    expect(sale.payments).toEqual([{ method: 'PIX', amount: 30 }, { method: 'DINHEIRO', amount: 14 }]);
  });

  it('mesa sem pagamento válido e PIX ainda não pago não são vendas', () => {
    expect(saleFromTab(tab, { number: 5 }, [item], [])).toBeNull();
    expect(saleFromDelivery({ ...order, status: 'AWAITING_PAYMENT' }, [item])).toBeNull();
  });

  it('aponta o que falta para a nota', () => {
    expect(saleFromDelivery(order, [item])!.issues).toEqual([]);
    expect(saleFromDelivery({ ...order, status: 'PREPARING', payment_method: 'CARTAO_ENTREGA' }, [item])!.issues).toHaveLength(2);
    expect(saleFromTab(tab, { number: 5 }, [item], [{ method: 'PIX', amount: 40 }])!.issues).toEqual(['Valor pago diferente da soma dos itens']);
    expect(saleFromDelivery({ ...order, status: 'CANCELLED' }, [])!.issues).toEqual([]);
  });

  it('cancelado não soma; filtros e busca sem acento', () => {
    const list = [
      saleFromDelivery(order, [item]), saleFromDelivery({ ...order, id: 'd2', order_number: 13, status: 'CANCELLED' }, [item]),
      saleFromDelivery({ ...order, id: 'd3', order_number: 14, order_type: 'PICKUP', payment_method: 'CARTAO_ENTREGA', customer_name: 'Bia' }, [item]),
    ] as FiscalSale[];
    expect(fiscalTotals(list)).toEqual({ value: 90, count: 2, issued: 0, ready: 1, withIssues: 1, cancelled: 1 });
    const all = { channel: 'DELIVERY' as const, type: '', method: '', situation: 'ALL' as const, search: '' };
    expect(filterFiscalSales(list, { ...all, search: 'joao' })).toHaveLength(1);
    expect(filterFiscalSales(list, { ...all, situation: 'CANCELLED' }).map((s) => s.code)).toEqual(['#13']);
    const note = { status: 'issued', environment: 1 } as FiscalSale['note'];
    expect(filterFiscalSales(list.map((s) => ({ ...s, note })), all)).toHaveLength(3);
    expect(filterFiscalSales(list, { ...all, type: 'Retirada' })).toHaveLength(1);
    expect(filterFiscalSales(list, { ...all, situation: 'READY' }).map((s) => s.code)).toEqual(['#12']);
    expect(filterFiscalSales(list, { ...all, channel: 'SALAO' })).toEqual([]);
  });

  it('lote lista produtos sem categoria e a planilha não vira fórmula', () => {
    const sale = saleFromDelivery({ ...order, customer_name: '=1+1' }, [item])!;
    expect(reviewBatch([sale], {}).productsWithoutCategory).toEqual(['X-Burguer']);
    expect(reviewBatch([sale], { p1: 'cat' }).productsWithoutCategory).toEqual([]);
    expect(fiscalCsvRows([sale])[0]![2]).toBe("'=1+1");
  });

  it('a tela não aparece na Sabor da Carne (marca padrão)', () => {
    expect(tabsForRole('MASTER')).not.toContain('fiscal');
    expect(tabsForRole('GERENTE')).not.toContain('fiscal');
  });
});
