import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../supabase', () => ({
  isSupabaseConfigured: true,
  DB_SCHEMA: 'teste',
  supabase: { rpc: db.rpc, from: vi.fn(), auth: { getSession: async () => ({ data: { session: null } }) } },
}));

const { perPersonShare, tabBalance } = await import('../tabBalance');
const { paymentConfirmed, useTableStore } = await import('../../stores/useTableStore');

const tab = { id: 't1', shift_id: 's1', table_id: 'm1', status: 'OPEN', total: 100, subtotal: 100 } as never;
const pay = (amount: number, status = 'PAID', tab_id = 't1') => ({ amount, status, tab_id }) as never;

describe('pagamento parcial da mesa', () => {
  it('soma só o que foi pago nesta comanda e mostra o que falta', () => {
    expect(tabBalance(tab, [])).toEqual({ paid: 0, due: 100 });
    expect(tabBalance(tab, [pay(33.33), pay(20, 'CANCELLED'), pay(50, 'PAID', 'outra')])).toEqual({ paid: 33.33, due: 66.67 });
    expect(tabBalance(tab, [pay(33.33), pay(33.33), pay(33.34)])).toEqual({ paid: 100, due: 0 });
    expect(tabBalance(tab, [pay(120)])).toEqual({ paid: 120, due: 0 });
  });

  it('parte por pessoa não encolhe depois que alguém paga e fecha a conta certinho', () => {
    expect(perPersonShare(144, 4, 144)).toBe(36);
    expect(perPersonShare(144, 4, 108)).toBe(36);
    expect(perPersonShare(100, 3, 100)).toBe(33.34);
    expect(perPersonShare(100, 3, 33.32)).toBe(33.32);
  });

  it('parte confirmada pelo banco fica na conta', async () => {
    useTableStore.setState({ tabs: [tab], payments: [] });
    db.rpc.mockResolvedValue({ data: { id: 'p' }, error: null });
    useTableStore.getState().addPaymentAtomic('s1', 't1', 40, 'PIX', 'u1');
    await expect(paymentConfirmed('t1')).resolves.toBe(true);
    expect(tabBalance(tab, useTableStore.getState().payments)).toEqual({ paid: 40, due: 60 });
  });

  it('banco recusou: a tela não mostra como pago', async () => {
    useTableStore.setState({ tabs: [tab], payments: [] });
    db.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'O valor passa do que falta pagar' } });
    useTableStore.getState().addPaymentAtomic('s1', 't1', 40, 'PIX', 'u1');
    await expect(paymentConfirmed('t1')).resolves.toBe(false);
    expect(useTableStore.getState().payments).toEqual([]);
  });
});
