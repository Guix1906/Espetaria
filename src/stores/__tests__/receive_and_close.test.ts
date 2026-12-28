import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const callRpc = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase', () => ({ isSupabaseConfigured: true, DB_SCHEMA: 'pontox', supabase: {} }));
vi.mock('../../lib/remote', async (original) => ({ ...(await original<typeof import('../../lib/remote')>()), callRpc }));

const { useTableStore } = await import('../useTableStore');

const at = '2026-12-28T22:00:00Z';
beforeEach(() => {
  callRpc.mockReset();
  useTableStore.setState({
    tables: [{ id: 't-1', number: 6, status: 'AGUARDANDO_CONTA' }] as never,
    tabs: [{ id: 'tab-1', shift_id: 's-1', table_id: 't-1', status: 'OPEN', total: 91, opened_at: at, version: 2 }] as never,
    orders: [{ id: 'o-1', tab_id: 'tab-1', status: 'CONFIRMED', created_at: at }] as never,
    orderItems: [{ id: 'i-1', order_id: 'o-1', status: 'RECEIVED' }, { id: 'i-2', order_id: 'o-1', status: 'CANCELLED' }] as never,
    payments: [],
  });
});
const now = () => { const s = useTableStore.getState(); return { tab: s.tabs[0]!.status, table: s.tables[0]!.status, order: s.orders[0]!.status, items: s.orderItems.map((i) => i.status) }; };
const receive = () => useTableStore.getState().receiveAndCloseTab('tab-1', 'PIX', 91, 'g-1', '');

describe('Sanduba: garçom recebeu, a mesa fecha sozinha', () => {
  it('banco confirmou: comanda encerrada e mesa livre', async () => {
    callRpc.mockResolvedValue({ id: 'tab-1', status: 'CLOSED', version: 4 });
    expect(await receive()).toBe('closed');
    expect(now()).toEqual({ tab: 'CLOSED', table: 'LIVRE', order: 'CLOSED', items: ['DELIVERED', 'CANCELLED'] });
    expect(callRpc).toHaveBeenCalledWith('mark_tab_payment_received', { p_tab_id: 'tab-1', p_method: 'PIX', p_amount: 91, p_notes: null }, 'TableStore');
  });

  it('sem confirmação do banco a mesa NÃO sai da tela', async () => {
    callRpc.mockResolvedValue(null);
    expect(await receive()).toBeNull();
    expect(now()).toEqual({ tab: 'OPEN', table: 'AGUARDANDO_CONTA', order: 'CONFIRMED', items: ['RECEIVED', 'CANCELLED'] });
  });

  it('a conta mudou no meio: continua aberta, esperando o caixa', async () => {
    callRpc.mockResolvedValue({ id: 'tab-1', status: 'OPEN', total: 101, payment_received_by: 'g-1' });
    expect(await receive()).toBe('waiting');
    expect(now().tab).toBe('OPEN');
    expect(now().table).toBe('AGUARDANDO_CONTA');
  });

  it('banco: só o Sanduba encerra, e só com o valor exato', () => {
    const sql = readFileSync(resolve(__dirname, '../../../supabase/pontox/029_garcom_recebeu_encerra.sql'), 'utf8');
    expect(sql).toContain('FUNCTION pontox.mark_tab_payment_received');
    expect(sql).not.toMatch(/public\./);
    expect(sql).toContain('IF v_amount <> v_due THEN');
  });
});
