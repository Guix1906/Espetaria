import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import dotenv from 'dotenv';
import { loadConfig, parsePrinterAddress } from '../config.js';
import { normalizeAddress } from '../setup.js';
import { probe, sendRaw, setCommandRunner } from '../transport.js';

describe('impressora USB compartilhada no Windows', () => {
  it('entende usb:NOME e \\\\COMPUTADOR\\NOME', () => {
    expect(parsePrinterAddress('usb:COZINHA')).toMatchObject({ kind: 'share', host: 'localhost', name: 'COZINHA', label: '\\\\localhost\\COZINHA' });
    expect(parsePrinterAddress('\\\\NOTEBOOK2\\Caixa')).toMatchObject({ kind: 'share', host: 'NOTEBOOK2', name: 'Caixa' });
    expect(parsePrinterAddress('//NOTEBOOK2/Caixa/')).toMatchObject({ host: 'NOTEBOOK2', name: 'Caixa' });
    expect(parsePrinterAddress('192.168.3.3')).toMatchObject({ kind: 'tcp', host: '192.168.3.3', port: 9100 });
    expect(() => parsePrinterAddress('usb:')).toThrow();
  });

  it('o assistente aceita e o .env guarda sem perder as barras', () => {
    expect(normalizeAddress('usb:COZINHA')).toBe('\\\\localhost\\COZINHA');
    const env = dotenv.parse('PRINT_MODE=live\nPRINTER_KITCHEN=\\\\NOTEBOOK2\\COZINHA\n');
    expect(loadConfig(env).printers.KITCHEN).toMatchObject({ kind: 'share', host: 'NOTEBOOK2', name: 'COZINHA' });
  });

  it('manda o cupom em RAW com copy /b e apaga o arquivo temporário', async () => {
    const calls = [];
    setCommandRunner(async (file, args) => { calls.push({ file, args, bytes: fs.readFileSync(args[4]) }); return '        1 arquivo(s) copiado(s).'; });
    await sendRaw(parsePrinterAddress('usb:COZINHA'), Buffer.from([0x1b, 0x40, 0x41]));
    expect(calls[0].file).toBe('cmd.exe');
    expect(calls[0].args.slice(0, 4)).toEqual(['/d', '/c', 'copy', '/b']);
    expect(calls[0].args[5]).toBe('\\\\localhost\\COZINHA');
    expect([...calls[0].bytes]).toEqual([0x1b, 0x40, 0x41]);
    expect(fs.existsSync(calls[0].args[4])).toBe(false);
  });

  it('erro de impressão vira mensagem clara', async () => {
    setCommandRunner(async () => { throw Object.assign(new Error('falhou'), { stdout: 'O nome da rede não foi encontrado.' }); });
    await expect(sendRaw(parsePrinterAddress('usb:COZINHA'), Buffer.from('x'))).rejects.toThrow(/COZINHA/);
  });

  it('teste de conexão procura o compartilhamento no net view', async () => {
    setCommandRunner(async () => 'Nome do compartilhamento  Tipo\n------\nCOZINHA    Impressão  EPSON TM-T20\n');
    expect((await probe(parsePrinterAddress('usb:COZINHA'))).ok).toBe(true);
    expect((await probe(parsePrinterAddress('usb:CAIXA'))).ok).toBe(false);
  });
});
