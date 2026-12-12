import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECTION_GRACE_MS, connectionProblem, useConnectionStore } from '../../stores/useConnectionStore';

// PC da loja sem internet (11/12, 22:28): a tela tem que avisar em vez de mostrar o salão vazio
describe('aviso de sem conexão', () => {
  beforeEach(() => {
    useConnectionStore.setState({ failingSince: null, lastOkAt: null, tablesLoaded: false });
    vi.useRealTimers();
  });

  it('sem internet no aparelho avisa na hora', () => {
    expect(connectionProblem(null, 1000, false)).toBe('offline');
  });

  it('uma falha solta não assusta; servidor calado depois da tolerância avisa', () => {
    expect(connectionProblem(null, 1000, true)).toBeNull();
    expect(connectionProblem(1000, 1000 + CONNECTION_GRACE_MS - 1, true)).toBeNull();
    expect(connectionProblem(1000, 1000 + CONNECTION_GRACE_MS, true)).toBe('server');
  });

  it('guarda a primeira falha seguida e limpa quando o servidor responde', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    useConnectionStore.getState().markFail();
    vi.setSystemTime(20_000);
    useConnectionStore.getState().markFail();
    expect(useConnectionStore.getState().failingSince).toBe(10_000);

    useConnectionStore.getState().markOk();
    expect(useConnectionStore.getState().failingSince).toBeNull();
    expect(useConnectionStore.getState().lastOkAt).toBe(20_000);
  });

  it('marca quando as mesas de verdade chegaram', () => {
    expect(useConnectionStore.getState().tablesLoaded).toBe(false);
    useConnectionStore.getState().markTablesLoaded();
    expect(useConnectionStore.getState().tablesLoaded).toBe(true);
  });
});
