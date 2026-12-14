import { describe, expect, it } from 'vitest';
import { depsChanged, pickSourceFiles, sameCode } from '../../updater.js';

describe('atualização automática', () => {
  it('baixa só os .js diretos de src (sem testes nem pastas)', () => {
    const items = [
      { type: 'file', name: 'worker.js' },
      { type: 'file', name: 'index.js' },
      { type: 'dir', name: '__tests__' },
      { type: 'file', name: 'LEIA.md' },
    ];
    expect(pickSourceFiles(items)).toEqual(['worker.js', 'index.js']);
    expect(pickSourceFiles(null)).toEqual([]);
  });
  it('supervisor só se reabre se o código mudou de verdade (LF/CRLF não conta)', () => {
    expect(sameCode('a\r\nb', 'a\nb')).toBe(true);
    expect(sameCode('a\nb', 'a\nc')).toBe(false);
    expect(sameCode('a', null)).toBe(false);
  });
  it('só roda npm install quando as dependências mudam', () => {
    const a = { version: '1', dependencies: { dotenv: '^16' } };
    expect(depsChanged(a, { version: '2', dependencies: { dotenv: '^16' } })).toBe(false);
    expect(depsChanged(a, { dependencies: { dotenv: '^17' } })).toBe(true);
  });
});
