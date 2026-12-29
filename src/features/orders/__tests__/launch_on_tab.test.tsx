import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '../../../components/ui/FeedbackProvider';
import { outboxSettled, resetOutboxForTests, usePendingOrders } from '../../../lib/orderOutbox';
import { useCartStore } from '../../../stores/useCartStore';
import { StaffOrderDialog } from '../StaffOrderDialog';

const item = { id: 'i1', order_id: 'o1', product_name: 'Esfirra de Carne', unit_price: 10, quantity: 2, status: 'RECEIVED', created_at: '2026-12-29T20:00:00Z' };
const open = (number: number, customer_name: string, items: unknown[] = [item]) => renderToStaticMarkup(
  <FeedbackProvider><StaffOrderDialog onClose={() => {}} comanda={{ table: { id: 'mesa', number } as never, tab: { id: 't1', customer_name, total: items.length ? 20 : 0 } as never, items: items as never, onRelease: () => {} }} /></FeedbackProvider>);

afterEach(() => { Object.assign(useCartStore.getInitialState(), { tableCarts: {} }); resetOutboxForTests(); vi.useRealTimers(); });

describe('lançar itens numa comanda aberta (29/12)', () => {
  it('é a tela do Lançar pedido, sem cliente, endereço nem pagamento', () => {
    const html = open(7, 'Mesa 7');
    expect(html).toContain('Lançar itens · Mesa 07');
    expect(html).toContain('Buscar item');
    expect(html).toContain('Lançar na Mesa 07');
    for (const text of ['Entrega', 'Retirada', 'WhatsApp', 'Pagamento']) expect(html).not.toContain(text);
  });

  it('mostra o que já está na conta e soma o que está sendo lançado', () => {
    Object.assign(useCartStore.getInitialState(), { tableCarts: { mesa: [{ id: 'c1', product: { id: 'p', name: 'Suco no Copo', price: 8 }, quantity: 2, doneness: null, notes: null }] } });
    const html = open(7, 'Mesa 7').replace(/\u00a0/g, ' ');
    expect(html).toContain('2× Esfirra de Carne');
    expect(html).toContain('Já na conta R$ 20,00 + agora R$ 16,00');
    expect(html).toContain('R$ 36,00');
  });

  it('consumo local usa o nome do cliente; mesa sem pedido pode ser liberada', () => {
    expect(open(901, 'Cliente Inventado')).toContain('Lançar na conta de Cliente');
    expect(open(7, 'Mesa 7', [])).toContain('Liberar a mesa');
    expect(open(7, 'Mesa 7')).not.toContain('Liberar a mesa');
  });

  it('espera o pedido sair da fila; sem internet, para de esperar', async () => {
    vi.useFakeTimers();
    expect(await outboxSettled('mesa')).toBe(true);
    usePendingOrders.setState({ pending: [{ id: 'x', tableId: 'mesa', label: 'Mesa 07', waiting: false }] });
    const sent = outboxSettled('mesa');
    usePendingOrders.setState({ pending: [] });
    expect(await sent).toBe(true);
    usePendingOrders.setState({ pending: [{ id: 'x', tableId: 'mesa', label: 'Mesa 07', waiting: true }] });
    const offline = outboxSettled('mesa', 1000);
    vi.advanceTimersByTime(1000);
    expect(await offline).toBe(false);
  });
});
