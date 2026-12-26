import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Pedido do garçom nunca pode se perder nem sair duas vezes, mesmo com a internet caindo no meio. */

const db = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../supabase', () => ({
  isSupabaseConfigured: true,
  DB_SCHEMA: 'teste',
  supabase: { rpc: db.rpc, from: vi.fn(), auth: { getSession: async () => ({ data: { session: null } }) } },
}));

const { sendOrder, readOutbox, replayOutbox, resetOutboxForTests, usePendingOrders, OUTBOX_MAX_AGE_MS } = await import('../orderOutbox');
const { useRemoteErrorStore } = await import('../remote');

const cart = [{ id: 'c1', product: { id: 'p1', name: 'Texas' }, quantity: 2, doneness: null, notes: null }] as never;
const order = (id = 'o1', at = Date.now()) => ({ id, tableId: 't1', label: 'Mesa 05', at, cart, args: { p_order_id: id, p_idempotency_key: `k-${id}` } });
const offline = { data: null, error: { code: '', message: 'TypeError: Load failed' } };
const ok = (id: string) => ({ data: { order_id: id, order_number: 7 }, error: null });

describe('pedidos a caminho do banco', () => {
  beforeEach(() => { vi.useFakeTimers(); db.rpc.mockReset(); resetOutboxForTests(); useRemoteErrorStore.setState({ lastError: null }); });
  afterEach(() => { vi.useRealTimers(); });

  it('fica guardado no aparelho até o banco confirmar', async () => {
    let answer: (v: unknown) => void = () => {};
    db.rpc.mockReturnValue(new Promise((r) => { answer = r; }));
    const sending = sendOrder(order());
    await vi.advanceTimersByTimeAsync(0);
    expect(readOutbox().map((o) => o.id)).toEqual(['o1']);
    expect(usePendingOrders.getState().pending[0]).toMatchObject({ tableId: 't1', waiting: false });
    answer(ok('o1'));
    await expect(sending).resolves.toMatchObject({ order_number: 7 });
    expect(readOutbox()).toEqual([]);
    expect(usePendingOrders.getState().pending).toEqual([]);
  });

  it('internet fora por mais de um minuto: insiste com a mesma chave e o pedido entra uma vez só', async () => {
    for (let i = 0; i < 12; i++) db.rpc.mockResolvedValueOnce(offline);
    db.rpc.mockResolvedValue(ok('o1'));
    const sending = sendOrder(order());
    await vi.advanceTimersByTimeAsync(5000);
    expect(usePendingOrders.getState().pending[0]?.waiting).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(sending).resolves.toMatchObject({ order_id: 'o1' });
    expect(new Set(db.rpc.mock.calls.map((c) => c[1].p_idempotency_key))).toEqual(new Set(['k-o1']));
    expect(useRemoteErrorStore.getState().lastError).toBeNull();
  });

  it('banco recusou (estoque): não insiste e sai da fila', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Estoque insuficiente' } });
    await expect(sendOrder(order())).resolves.toBeNull();
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toEqual([]);
  });

  it('espera a comanda abrir antes de mandar o pedido', async () => {
    db.rpc.mockResolvedValue(ok('o1'));
    let opened: () => void = () => {};
    const sending = sendOrder(order(), new Promise<void>((r) => { opened = r; }));
    await vi.advanceTimersByTimeAsync(100);
    expect(db.rpc).not.toHaveBeenCalled();
    opened();
    await sending;
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });

  it('tela recarregou no meio do envio: termina de enviar ao abrir', async () => {
    db.rpc.mockReturnValueOnce(new Promise(() => {}));
    void sendOrder(order());
    await vi.advanceTimersByTimeAsync(0);
    usePendingOrders.setState({ pending: [] }); // recarregou: só o que está guardado sobra
    db.rpc.mockResolvedValue(ok('o1'));
    const restore = vi.fn();
    await expect(replayOutbox(restore)).resolves.toBe(true);
    expect(restore).not.toHaveBeenCalled();
    expect(readOutbox()).toEqual([]);
  });

  it('mesa aberta sem internet e celular recarregado: abre a comanda antes de mandar o pedido', async () => {
    db.rpc.mockReturnValueOnce(new Promise(() => {}));
    void sendOrder({ ...order(), open: { p_tab_id: 'tab1' } });
    await vi.advanceTimersByTimeAsync(0);
    usePendingOrders.setState({ pending: [] });
    db.rpc.mockReset();
    // ainda sem internet ao reabrir; depois volta
    for (let i = 0; i < 5; i++) db.rpc.mockResolvedValueOnce(offline);
    db.rpc.mockImplementation(async (fn: string) => (fn === 'open_tab_atomic' ? { data: { id: 'tab1' }, error: null } : ok('o1')));
    const done = replayOutbox(vi.fn());
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(done).resolves.toBe(true);
    const names = db.rpc.mock.calls.map((c) => c[0]);
    expect(names.at(-1)).toBe('create_order_atomic');
    expect(names.slice(0, -1).every((n) => n === 'open_tab_atomic')).toBe(true);
  });

  it('comanda que já tinha entrado no banco não impede o pedido', async () => {
    db.rpc.mockReturnValueOnce(new Promise(() => {}));
    void sendOrder({ ...order(), open: { p_tab_id: 'tab1' } });
    await vi.advanceTimersByTimeAsync(0);
    usePendingOrders.setState({ pending: [] });
    db.rpc.mockReset();
    db.rpc.mockImplementation(async (fn: string) => (fn === 'open_tab_atomic' ? { data: null, error: { code: 'P0001', message: 'A Mesa 5 já possui uma comanda aberta.' } } : ok('o1')));
    const restore = vi.fn();
    const done = replayOutbox(restore);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(done).resolves.toBe(true);
    expect(restore).not.toHaveBeenCalled();
    expect(useRemoteErrorStore.getState().lastError).toBeNull();
  });

  it('internet fora por 20 minutos com a tela aberta: o pedido ainda entra', async () => {
    const back = Date.now() + 20 * 60_000;
    db.rpc.mockImplementation(async () => (Date.now() < back ? offline : ok('o1')));
    const sending = sendOrder(order());
    await vi.advanceTimersByTimeAsync(21 * 60_000);
    await expect(sending).resolves.toMatchObject({ order_id: 'o1' });
  });

  it('pedido antigo não vai sozinho para a cozinha: volta ao carrinho com aviso', async () => {
    db.rpc.mockReturnValueOnce(new Promise(() => {}));
    void sendOrder(order('velho', Date.now() - OUTBOX_MAX_AGE_MS - 1000));
    await vi.advanceTimersByTimeAsync(0);
    usePendingOrders.setState({ pending: [] });
    db.rpc.mockClear();
    const restore = vi.fn();
    await replayOutbox(restore);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalledWith('t1', cart);
    expect(useRemoteErrorStore.getState().lastError).toContain('Mesa 05');
  });
});
