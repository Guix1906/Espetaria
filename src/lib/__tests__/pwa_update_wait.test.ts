import { afterEach, describe, expect, it, vi } from 'vitest';

const { isUserInteracting, nextAttempt } = await import('../pwaUpdate');
const { appStorage } = await import('../storage');

const screen = (found: string[], active: string | null = null) => vi.stubGlobal('document', {
  querySelector: (s: string) => (found.some((f) => s.includes(f)) ? {} : null),
  activeElement: active ? { tagName: active } : null,
});

describe('atualização automática espera a hora certa', () => {
  afterEach(() => { vi.unstubAllGlobals(); appStorage.removeItem('ponto_pedidos_a_enviar'); });

  it('tela parada: pode atualizar', () => { screen([]); expect(isUserInteracting()).toBe(false); });
  it('espera o garçom que está com a mesa aberta, digitando ou numa janela', () => {
    screen(['#waiter-catalog']); expect(isUserInteracting()).toBe(true);
    screen([], 'INPUT'); expect(isUserInteracting()).toBe(true);
    screen(['dialog[open]']); expect(isUserInteracting()).toBe(true);
  });
  it('espera o pedido terminar de sair do aparelho', () => {
    screen([]);
    appStorage.setItem('ponto_pedidos_a_enviar', '[{"id":"o1"}]');
    expect(isUserInteracting()).toBe(true);
  });
});

describe('limite de recargas é por versão', () => {
  it('versão nova sempre pode entrar, mesmo com várias publicações seguidas', () => {
    expect(nextAttempt(null, 'v1')).toBe(1);
    expect(nextAttempt('{"target":"v1","count":2}', 'v2')).toBe(1);
  });
  it('a mesma versão que não entra não fica recarregando sem parar', () => {
    expect(nextAttempt('{"target":"v1","count":2}', 'v1')).toBe(3);
    expect(nextAttempt('estragado', 'v1')).toBe(1);
  });
});
