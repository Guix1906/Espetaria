import { describe, it, expect, vi, afterEach } from 'vitest';
import { isChunkLoadError, loadWithChunkRetry, hardReloadPage } from '../lib/lazyWithReload';

describe('lazyWithReload / recuperação de módulo dinâmico', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reconhece erro de módulo dinâmico do Vite / Cloudflare', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://pontox.pontopdv.tech/assets/WaiterModule-D8lTfilF.js'))).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Erro genérico de negócio'))).toBe(false);
  });

  it('tenta novamente em falha transitória de chunk e resolve quando o fetch passa', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: https://pontox.pontopdv.tech/assets/WaiterModule-D8lTfilF.js'))
      .mockResolvedValueOnce('ok');

    const result = await loadWithChunkRetry(load, [1, 1]);
    expect(result).toBe('ok');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('não faz retry quando o erro não é de chunk/módulo', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('Erro de validação'));
    await expect(loadWithChunkRetry(load, [1, 1])).rejects.toThrow('Erro de validação');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('hardReloadPage desregistra SW, limpa caches e chama location.reload()', async () => {
    const unregister = vi.fn().mockResolvedValue(true);
    const cacheDelete = vi.fn().mockResolvedValue(true);
    const reload = vi.fn();

    vi.stubGlobal('navigator', {
      serviceWorker: { getRegistrations: vi.fn().mockResolvedValue([{ unregister }]) },
    });
    vi.stubGlobal('caches', {
      keys: vi.fn().mockResolvedValue(['workbox-precache-v2']),
      delete: cacheDelete,
    });
    vi.stubGlobal('window', { location: { reload } });

    await hardReloadPage();

    expect(unregister).toHaveBeenCalledTimes(1);
    expect(cacheDelete).toHaveBeenCalledWith('workbox-precache-v2');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
