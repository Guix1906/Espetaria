import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPublicRoute } from '../../../lib/pwaUpdate';
import { driverKeyFrom, installWay } from '../courierInstall';

describe('aplicativo do motoboy', () => {
  it('abre com a chave do link; instalado no Android, com a guardada', () => {
    expect(driverKeyFrom('#/entregador/abc-123', 'velha')).toBe('abc-123');
    expect(driverKeyFrom('#/entregador/abc-123?teste=1', '')).toBe('abc-123');
    expect(driverKeyFrom('#/entregador', 'guardada')).toBe('guardada');
    expect(driverKeyFrom('#/entregador/', 'guardada')).toBe('guardada');
    expect(driverKeyFrom('#/entregadores/x', '')).toBe('');
  });
  it('nunca cai na tela de entrada da equipe', () => {
    for (const hash of ['#/entregador', '#/entregador/abc', '#/entregador?x=1']) expect(isPublicRoute('/entregador', hash), hash).toBe(true);
    expect(isPublicRoute('/', '#/entregadores')).toBe(false);
  });
  it('o manifesto é outro aplicativo, separado do sistema', () => {
    const m = JSON.parse(readFileSync(resolve(__dirname, '../../../../public/entregador.webmanifest'), 'utf8'));
    expect([m.id, m.start_url, m.scope, m.display]).toEqual(['/entregador', '/entregador', '/entregador', 'standalone']);
    const html = readFileSync(resolve(__dirname, '../../../../index.html'), 'utf8');
    expect(html).toContain("href = '/entregador.webmanifest'");
  });
  it('cada celular recebe a instrução dele', () => {
    expect(installWay('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', false, false, false)).toBe('iphone');
    expect(installWay('Mozilla/5.0 (Linux; Android 14)', false, false, true)).toBe('button');
    expect(installWay('Mozilla/5.0 (Linux; Android 14)', false, false, false)).toBe('menu');
    expect(installWay('Mozilla/5.0 (Linux; Android 14)', false, true, true)).toBe('done');
  });
});
