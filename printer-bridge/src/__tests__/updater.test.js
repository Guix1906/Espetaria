import { describe, expect, it } from 'vitest';
import { parse } from 'dotenv';
import { CHANNELS, FAST_CHANNELS, channelFor, depsChanged, headIn, pickSourceFiles, sameCode } from '../../updater.js';
import { STORES, isOpenHour } from '../../tools/enviar-atualizacao.mjs';
import { loadConfig } from '../config.js';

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

describe('busca rápida (a cada 10 segundos)', () => {
  it('só o Sanduba usa', () => expect(FAST_CHANNELS).toEqual(['impressora-sanduba-do-del']));
  it('lê o envio do ramo certo na lista do git', () => {
    const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40);
    const refs = `001e# service=git-upload-pack\n0000015b${c} HEAD\0multi_ack\n004d${c} refs/heads/impressora-sanduba-do-del-teste\n0047${a} refs/heads/impressora-sabor-da-carne\n0047${b} refs/heads/impressora-sanduba-do-del\n0000`;
    expect(headIn(refs, CHANNELS.pontox)).toBe(b);
    expect(headIn(refs, CHANNELS.public)).toBe(a);
    expect(headIn('página de erro', CHANNELS.pontox)).toBe(null);
  });
});

describe('cada loja recebe só a atualização dela', () => {
  const sabor = 'impressora-sabor-da-carne';
  const sanduba = 'impressora-sanduba-do-del';

  it('escolhe o ramo pela loja do .env', () => {
    expect(channelFor('PORT=4021\r\nDB_SCHEMA=pontox\r\n', undefined)).toBe(sanduba);
    expect(channelFor('DB_SCHEMA=public', undefined)).toBe(sabor);
    expect(channelFor('# DB_SCHEMA=pontox\nPORT=4021', undefined)).toBe(sabor); // PC antigo, sem a linha
    expect(channelFor('PORT=4021', 'pontox')).toBe(sanduba); // variável do Windows vale mais, como no dotenv
  });

  it('sem .env ou com loja desconhecida não se atualiza', () => {
    expect(channelFor(null, undefined)).toBeNull();
    expect(channelFor('DB_SCHEMA=outra', undefined)).toBeNull();
    expect(channelFor('DB_SCHEMA=constructor', undefined)).toBeNull();
  });

  it('entende o .env igual ao programa de impressão', () => {
    const casos = ['DB_SCHEMA="pontox"', "DB_SCHEMA='pontox'", 'DB_SCHEMA = pontox  # Sanduba', 'export DB_SCHEMA=pontox',
      '\uFEFFPORT=4021\r\nDB_SCHEMA=pontox', 'DB_SCHEMA=', 'DB_SCHEMA=public\nDB_SCHEMA=pontox', 'X_DB_SCHEMA=pontox', ''];
    for (const text of casos) expect(channelFor(text, undefined), text).toBe(CHANNELS[loadConfig(parse(text)).dbSchema]);
  });

  it('nenhum PC ouve o main e o comando de envio usa os mesmos ramos', () => {
    expect(Object.values(CHANNELS)).toEqual([sabor, sanduba]);
    expect(STORES.sabor.channel).toBe(sabor);
    expect(STORES.sanduba.channel).toBe(sanduba);
  });

  it('o envio é recusado com a loja aberta (17h às 3h)', () => {
    expect([9, 16, 3].map(isOpenHour)).toEqual([false, false, false]);
    expect([17, 21, 0, 2].map(isOpenHour)).toEqual([true, true, true, true]);
  });
});
