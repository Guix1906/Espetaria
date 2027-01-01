import { describe, expect, it } from 'vitest';
import type { DeliveryOrder, MenuExtras, PizzaSize, Product } from '../../../types/domain';
import { canReopen, customerMessage, editCart, editForm, editOrderPayload, isEditableOrder, isHandMarkedPix, paidProblem } from '../staffOrder';

const product = (id: string, name: string, price: number, category = 'lanches') => ({ id, name, price, category_id: category, active: true, available: true, allows_doneness: false }) as unknown as Product;
const menu = [product('texas', 'Texas', 40), product('cam', 'Pizza de Camarão', 20, 'pizzas'), product('mb', 'Pizza Maria Bonita', 18, 'pizzas')];
const sizes: PizzaSize[] = [{ id: 'familia', label: 'Família', max_flavors: 3, active: true, prices: { pizzas: 95 } }];
const extras: MenuExtras = { products: ['texas'], items: [{ id: 'bacon', name: 'Bacon', price: 5, active: true }] };
const line = (id: string, product_id: string, product_name: string, unit_price: number, quantity = 1) => ({ id, delivery_order_id: 'p1', product_id, product_name, unit_price, quantity, doneness: null, notes: null, sector: 'KITCHEN' });
const order = (change: Partial<DeliveryOrder> = {}) => ({
  id: 'p1', order_number: 50, version: 3, order_type: 'DELIVERY', customer_name: 'Cliente Inventado', phone: '5599900000000',
  address_street: 'Rua A', address_number: '10', address_neighborhood: 'Centro', address_complement: null, address_reference: null,
  delivery_fee: 4, subtotal: 138, total: 142, payment_method: 'DINHEIRO', cash_change_for: 150, status: 'PREPARING', notes: null, paid_at: null,
  items: [line('a', 'texas', 'Texas (+ Bacon)', 43), line('b', 'cam', 'Pizza Família: Camarão + Maria Bonita', 95)], ...change,
}) as unknown as DeliveryOrder;

describe('editar pedido em produção', () => {
  it('só enquanto está em produção', () => {
    expect(isEditableOrder(order())).toBe(true);
    for (const status of ['AWAITING_PAYMENT', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'] as const) expect(isEditableOrder(order({ status }))).toBe(false);
  });

  it('abre com os dados do pedido', () => {
    expect(editForm(order())).toMatchObject({ type: 'DELIVERY', phone: '(99) 90000-0000', name: 'Cliente Inventado', neighborhood: 'Centro', payment: 'DINHEIRO', changeFor: '150' });
    expect(editForm(order({ order_type: 'PICKUP', payment_method: 'CARTAO_ONLINE', paid_at: '2026-12-29T20:00:00Z' }))).toMatchObject({ type: 'PICKUP', payment: 'PIX_OK' });
  });

  it('item que não mudou vai com o id e mantém o preço combinado; mudar a opção vira item novo', () => {
    const cart = editCart(order(), menu, sizes, extras);
    expect(cart.map((i) => i.product.price)).toEqual([43, 95]);
    expect(cart[0]!.product.extras).toEqual([{ id: 'bacon', qty: 1 }]);
    expect(cart[1]!.product.pizza).toEqual({ size: 'familia', flavors: ['cam', 'mb'] });
    const changed = [{ ...cart[0]!, quantity: 2 }, { ...cart[1]!, product: { ...cart[1]!.product, name: 'Pizza Família: Camarão', pizza: { size: 'familia', flavors: ['cam'] } } }, { ...cart[0]!, id: 'novo' }];
    const payload = editOrderPayload(order(), editForm(order()), changed);
    expect(payload.items.map((i) => (i as { id?: string }).id)).toEqual(['a', undefined, undefined]);
    expect(payload.items[0]!.quantity).toBe(2);
    expect(payload).not.toHaveProperty('idempotency_key');
  });

  it('entrega vira retirada sem mandar endereço', () => {
    const payload = editOrderPayload(order(), { ...editForm(order()), type: 'PICKUP' }, editCart(order(), menu, sizes, extras));
    expect(payload).toMatchObject({ order_type: 'PICKUP', payment_method: 'DINHEIRO', cash_change_for: 150 });
    expect(payload).not.toHaveProperty('address_street');
  });

  it('o que saiu do cardápio não reabre as opções', () => {
    const cart = editCart(order(), [menu[0]!], sizes, { ...extras, items: [] });
    expect(cart.map(canReopen)).toEqual([false, false]);
    expect(editCart(order(), menu, sizes, extras).map(canReopen)).toEqual([true, true]);
  });

  it('pedido pago não muda de valor', () => {
    expect(paidProblem(order(), 200)).toBeNull();
    const paid = order({ paid_at: '2026-12-29T20:00:00Z' });
    expect(paidProblem(paid, 142)).toBeNull();
    expect(paidProblem(paid, 100)).toContain('R$ 142,00');
  });

  it('PIX marcado pela equipe pode virar dinheiro com troco; o do Mercado Pago nao', () => {
    const manual = order({ payment_method: 'PIX', cash_change_for: null, paid_at: '2026-12-29T20:00:00Z' });
    expect(isHandMarkedPix(manual)).toBe(true);
    expect(paidProblem(manual, 100, 'DINHEIRO')).toBeNull();
    expect(paidProblem(manual, 100, 'PIX_OK')).toContain('R$ 142,00');
    expect(editOrderPayload(manual, { ...editForm(manual), payment: 'DINHEIRO', changeFor: '150' }, editCart(manual, menu, sizes, extras))).toMatchObject({ payment_method: 'DINHEIRO', pix_received: false, cash_change_for: 150 });
    const online = { ...manual, pix_provider_id: '900' } as DeliveryOrder;
    expect(isHandMarkedPix(online)).toBe(false);
    expect(paidProblem(online, 100, 'DINHEIRO')).toContain('R$ 142,00');
  });
  it('avisa o cliente do novo total', () => {
    expect(customerMessage(editForm(order()), { order_number: 50, total: 100, awaiting_payment: false, duplicate: false }, null, true)).toBe('Olá, Cliente! Seu pedido #50 no Sanduba do Del foi alterado como combinado. O total agora é R$ 100,00.');
  });
});
