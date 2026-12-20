import net from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

/** Roda um comando do Windows e devolve a saída (trocável nos testes). */
let runCommand = (file, args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
    if (err) reject(Object.assign(err, { stdout: String(stdout || ''), stderr: String(stderr || '') }));
    else resolve(String(stdout || ''));
  });
});
let customRunner = false;
export function setCommandRunner(runner) { runCommand = runner; customRunner = true; }

/**
 * Impressora USB compartilhada no Windows: o cupom vai em modo RAW com "copy /b",
 * o jeito clássico de mandar ESC/POS para uma impressora térmica pelo compartilhamento.
 */
function sendToShare(address, buffer, timeoutMs) {
  return withLock(address.path, async () => {
    if (process.platform !== 'win32' && !customRunner) {
      throw new Error(`Impressora compartilhada (${address.path}) só funciona com o programa rodando no Windows.`);
    }
    const file = path.join(os.tmpdir(), `ponto-cupom-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bin`);
    await fs.writeFile(file, buffer);
    try {
      await runCommand('cmd.exe', ['/d', '/c', 'copy', '/b', file, address.path], Math.max(timeoutMs, 10000));
    } catch (err) {
      const detail = `${err.stdout || ''} ${err.stderr || ''}`.trim() || err.message;
      throw new Error(`Não imprimiu em ${address.path}: ${detail}. Confira se a impressora está ligada e compartilhada com o nome "${address.name}".`);
    } finally {
      await fs.rm(file, { force: true });
    }
  });
}

/** Confere se o compartilhamento existe ("net view"). NÃO imprime nada. */
async function probeShare(address) {
  const started = Date.now();
  try {
    const out = await runCommand('net.exe', ['view', `\\\\${address.host}`], 8000);
    const found = out.split(/\r?\n/).some((line) => line.trim().toLowerCase().startsWith(address.name.toLowerCase()));
    return found ? { ok: true, ms: Date.now() - started } : { ok: false, ms: Date.now() - started, error: `compartilhamento "${address.name}" não encontrado em \\\\${address.host}` };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: `${err.stderr || err.message}`.trim().split(/\r?\n/)[0] };
  }
}

// Uma fila por impressora: nunca abrimos duas conexões simultâneas para o mesmo IP.
const printerLocks = new Map();

function withLock(key, task) {
  const previous = printerLocks.get(key) || Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  printerLocks.set(key, run.catch(() => {}));
  return run;
}

/**
 * Envia bytes RAW (ESC/POS) para a impressora na porta 9100.
 * A conexão é aberta, os dados enviados e o socket FECHADO imediatamente —
 * assim a impressora fica livre para o outro sistema da loja em milissegundos.
 */
export function sendRaw(address, buffer, timeoutMs = 5000) {
  if (address.kind === 'share') return sendToShare(address, buffer, timeoutMs);
  const { host, port } = address;
  return withLock(`${host}:${port}`, () => new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(new Error(`Tempo esgotado ao falar com ${host}:${port} (impressora ocupada ou desligada).`)));
    socket.once('error', (err) => {
      const hint = err.code === 'ECONNREFUSED' ? ' (porta recusada — impressora ocupada por outro sistema ou porta errada)'
        : err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH' ? ' (IP inalcançável — verifique a rede)'
        : '';
      finish(new Error(`${err.code || 'ERRO'} em ${host}:${port}${hint}`));
    });
    socket.connect(port, host, () => {
      socket.end(buffer, () => finish());
    });
  }));
}

/** Apenas testa se a porta da impressora aceita conexão. NÃO imprime nada. */
export function probe(address, timeoutMs = 3000) {
  if (address.kind === 'share') return probeShare(address);
  const { host, port } = address;
  return withLock(`${host}:${port}`, () => new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host, port });
    const done = (ok, error) => { socket.destroy(); resolve({ ok, ms: Date.now() - started, error }); };
    socket.setTimeout(timeoutMs, () => done(false, 'timeout'));
    socket.once('connect', () => done(true));
    socket.once('error', (err) => done(false, err.code || err.message));
  }));
}

/** Modo simulação: grava o cupom em arquivo .txt (e o .bin ESC/POS) em vez de imprimir. */
export async function writeSimulated(outputDir, target, job, receipt) {
  await fs.mkdir(outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.join(outputDir, `${stamp}_${target}_${job.kind}_${job.order_number}`);
  await fs.writeFile(`${base}.txt`, receipt.toText(), 'utf8');
  await fs.writeFile(`${base}.bin`, receipt.toBuffer());
  return `${base}.txt`;
}
