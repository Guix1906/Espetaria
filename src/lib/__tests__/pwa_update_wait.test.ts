import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('virtual:pwa-register', () => ({ registerSW: vi.fn() }));
const { isUserInteracting } = await import('../pwaUpdate');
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
