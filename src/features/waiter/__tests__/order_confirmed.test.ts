import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetOutboxForTests, usePendingOrders } from '../../../lib/orderOutbox';
import { useCartStore } from '../../../stores/useCartStore';
import { orderConfirmed } from '../orderConfirmed';

const pending = (waiting = false) => usePendingOrders.setState({ pending: [{ id: 'x', tableId: 'mesa', label: 'Mesa 07', waiting }] });
const settle = () => usePendingOrders.setState({ pending: [] });

afterEach(() => { useCartStore.setState({ tableCarts: {} }); resetOutboxForTests(); vi.useRealTimers(); });

describe('aviso de pedido enviado depois de voltar para as mesas (30/12)', () => {
  it('só confirma quando o banco recebeu', async () => {
    pending();
    let done = false;
    const sent = orderConfirmed('mesa').then((ok) => { done = true; return ok; });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(done).toBe(false);
    settle();
    expect(await sent).toBe(true);
  });

  it('recusado pelo banco (itens de volta ao carrinho) não diz que foi enviado', async () => {
    pending();
    const sent = orderConfirmed('mesa');
    settle();
    void Promise.resolve().then(() => useCartStore.setState({ tableCarts: { mesa: [{ id: 'c1', product: { id: 'p', name: 'Suco', price: 8 }, quantity: 1, doneness: null, notes: null }] } } as never));
    expect(await sent).toBe(false);
  });

  it('sem internet não confirma', async () => {
    vi.useFakeTimers();
    pending(true);
    const sent = orderConfirmed('mesa', 1000);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await sent).toBe(false);
  });
});
