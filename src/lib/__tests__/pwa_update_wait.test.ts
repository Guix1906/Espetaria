import { afterEach, describe, expect, it, vi } from 'vitest';

const { checkEveryMs, isFieldInUse, isUserInteracting, nextAttempt } = await import('../pwaUpdate');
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

describe('Sanduba: versão nova entra em segundos', () => {
  const field = (value: string, tagName = 'INPUT') => ({ tagName, value }) as unknown as Element;
  it('confere a cada 3 s; a Sabor da Carne segue em 20 s', () => {
    expect(checkEveryMs(true)).toBe(3000);
    expect(checkEveryMs(false)).toBe(20000);
  });
  it('cursor parado num campo não segura a troca; quem está escrevendo segura', () => {
    const search = field(''); const note = field('sem cebola', 'TEXTAREA');
    expect(isFieldInUse(search, null, true)).toBe(false);
    expect(isFieldInUse(note, null, true)).toBe(false);
    expect(isFieldInUse(note, note, true)).toBe(true);
    expect(isFieldInUse(search, note, true)).toBe(true); // digitou num campo e passou para o próximo
    expect(isFieldInUse(search, search, true)).toBe(false);
    expect(isFieldInUse(field('', 'BUTTON'), note, true)).toBe(false);
  });
  it('na Sabor da Carne qualquer campo com o cursor continua segurando', () => {
    expect(isFieldInUse(field(''), null, false)).toBe(true);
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
