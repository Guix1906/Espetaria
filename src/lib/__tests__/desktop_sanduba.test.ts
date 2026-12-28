import { describe, expect, it } from 'vitest';
import { EMPTY_FORM, fullMobile, readDraft } from '../../features/orders/staffOrder';

const load = async () => {
  const mod = (await import(/* @vite-ignore */ '../../../desktop-sanduba/customer.js' as string)) as { default: Record<string, (...args: never[]) => unknown> };
  return mod.default as unknown as {
    cleanPhone: (v: unknown) => string; cleanName: (v: unknown) => string; whatsAppWebLink: (url: string) => string | null; canInstallNow: (idle: number, busy: boolean) => boolean;
  };
};

describe('programa do PC do Sanduba', () => {
  it('número da conversa vira DDD + 9 dígitos, como no cadastro', async () => {
    const { cleanPhone } = await load();
    expect(cleanPhone('+5599900000001')).toBe('99900000001');
    expect(cleanPhone('+559990000001')).toBe('99990000001'); // celular antigo, sem o nono dígito
    expect(cleanPhone('+559935310000')).toBe('9935310000'); // fixo continua com 10
    expect(cleanPhone('99900000001')).toBe('99900000001');
    expect(cleanPhone('+15550001111')).toBe(''); // de fora do Brasil: não vira DDD 15
    expect(cleanPhone(undefined)).toBe('');
  });

  it('nome vem sem figurinhas; só símbolo ou só número volta vazio', async () => {
    const { cleanName } = await load();
    expect(cleanName('\u200eAna  Exemplo ❤️')).toBe('Ana Exemplo');
    expect(cleanName("Zé d'Água")).toBe("Zé d'Água");
    expect(cleanName('🌹✨')).toBe('');
    expect(cleanName('+55 99 90000-0001')).toBe('');
  });

  it('avisar no WhatsApp abre a conversa dentro do programa', async () => {
    const { whatsAppWebLink } = await load();
    expect(whatsAppWebLink('https://wa.me/5599900000001?text=Ol%C3%A1%2C%20Ana!')).toBe('https://web.whatsapp.com/send?phone=5599900000001&text=Ol%C3%A1%2C+Ana%21');
    expect(whatsAppWebLink('https://www.google.com/maps')).toBeNull();
  });

  it('só troca de versão com o computador parado e nada pela metade', async () => {
    const { canInstallNow } = await load();
    expect(canInstallNow(30, false)).toBe(false);
    expect(canInstallNow(120, false)).toBe(true);
    expect(canInstallNow(300, true)).toBe(false);
    expect(canInstallNow(1800, true)).toBe(true);
  });
});

describe('pedido aberto pela conversa', () => {
  it('completa o nono dígito do celular e deixa o fixo como está', () => {
    expect(fullMobile('559990000001')).toBe('99990000001');
    expect(fullMobile('(99) 90000-0001')).toBe('99900000001');
    expect(fullMobile('9935310000')).toBe('9935310000');
    expect(fullMobile('')).toBe('');
  });
  it('devolve o que já foi digitado, mas não o de outro dia', () => {
    const raw = JSON.stringify({ at: 1000, form: { ...EMPTY_FORM, street: 'Rua A' } });
    expect(readDraft(raw, 2000)?.street).toBe('Rua A');
    expect(readDraft(raw, 1000 + 13 * 3600000)).toBeNull();
    expect(readDraft('estragado')).toBeNull();
  });
});
