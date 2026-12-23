import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { createLedger } from '../ledger.js';
import { PrintWorker, giveUp } from '../worker.js';

/**
 * Quedas de internet e de energia, com uma fila igual à do banco e uma impressora de rede de mentira.
 * O relógio é acelerado: esperas de minutos passam na hora.
 */
let dir, printer, port, received, sockets;
const openPrinter = () => new Promise((resolve) => {
  printer = net.createServer((socket) => {
    const chunks = [];
    sockets.add(socket);
    socket.on('data', (c) => chunks.push(c));
    socket.on('error', () => {});
    socket.on('close', () => { sockets.delete(socket); if (chunks.length) received.push(Buffer.concat(chunks).toString('latin1')); });
  });
  printer.listen(port || 0, '127.0.0.1', () => { port = printer.address().port; resolve(); });
});
const closePrinter = () => new Promise((resolve) => { sockets.forEach((s) => s.destroy()); printer.close(() => resolve()); });

/** Banco de mentira com as mesmas regras de claim/complete/requeue do SQL. */
function fakeBank() {
  const bank = { online: true, loggedIn: true, dropCompletes: false, logins: 0, jobs: [], clock: 0 };
  const now = () => Date.now() + bank.clock;
  const rpc = async (name, args) => {
    if (!bank.online) throw new Error('fetch failed');
    if (!bank.loggedIn) return { data: null, error: { code: '42501', message: 'permission denied for function' } };
    const fn = name.replace('printer_', '');
    if (fn === 'claim_print_jobs') {
      const data = bank.jobs.filter((j) => (j.status === 'PENDING') || (j.status === 'PRINTING' && now() - j.claimedAt > 120000)).slice(0, args.p_limit).map((j) => {
        if (j.status === 'PRINTING') { j.is_reprint = true; j.reprint_reason = 'Reenvio após queda do servidor de impressão (conferir duplicidade)'; }
        j.status = 'PRINTING'; j.claimedAt = now(); j.attempts += 1;
        return { ...j };
      });
      return { data, error: null };
    }
    const job = bank.jobs.find((j) => j.id === args.p_job_id);
    if (fn === 'complete_print_job') {
      if (bank.dropCompletes) { bank.online = false; throw new Error('fetch failed'); }
      job.status = args.p_success ? 'PRINTED' : 'FAILED';
    }
    if (fn === 'requeue_print_job') { job.status = 'PENDING'; job.attempts += 1; }
    return { data: null, error: null };
  };
  const empty = { data: null, error: null };
  const query = new Proxy(() => {}, { get: (_t, k) => (k === 'then' ? (ok) => ok(empty) : () => query) });
  bank.client = {
    rpc,
    from: () => query,
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: async () => {},
    auth: {
      getSession: async () => ({ data: { session: bank.loggedIn ? {} : null } }),
      refreshSession: async () => ({ error: { message: 'Invalid Refresh Token' } }),
      signInWithPassword: async () => { if (!bank.online) return { error: { message: 'fetch failed' } }; bank.logins += 1; bank.loggedIn = true; return { error: null }; },
    },
  };
  bank.add = (n) => bank.jobs.push({ id: `cupom-${n}`, kind: 'ORDER', sector: 'KITCHEN', origin: 'SALAO', order_number: n, table_number: 5, created_at: new Date(Date.now() + 5).toISOString(), is_reprint: false, reprint_reason: null, payload: {}, items: [{ name: `Texas ${n}`, quantity: 1 }], status: 'PENDING', attempts: 0 });
  return bank;
}

/** Liga o programa de impressão (como depois de ligar o computador). */
function boot(bank) {
  const config = loadConfig({ PRINT_MODE: 'live', PRINTER_KITCHEN: `127.0.0.1:${port}`, PRINTER_GRILL: `127.0.0.1:${port}`, SUPABASE_URL: 'http://banco.local', SUPABASE_ANON_KEY: 'x'.repeat(30), PRINTER_EMAIL: 'i@l', PRINTER_PASSWORD: 'p', PRINT_TIMEOUT_MS: '500' });
  const worker = new PrintWorker({ ...config, ledgerFile: path.join(dir, 'cupons.json') });
  worker.supabase = bank.client;
  worker.running = true;
  return worker;
}
const settle = async (check, ms = 4000) => { const until = Date.now() + ms; while (!check() && Date.now() < until) await new Promise((r) => realSetTimeout(r, 10)); };
const realSetTimeout = globalThis.setTimeout;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quedas-'));
  received = []; sockets = new Set(); port = 0;
  await openPrinter();
  // Esperas longas (3 s ou mais, menos o tempo limite do soquete) passam em 5 ms
  vi.stubGlobal('setTimeout', (fn, ms, ...a) => realSetTimeout(fn, ms >= 1000 ? 5 : ms, ...a));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => { vi.unstubAllGlobals(); vi.restoreAllMocks(); if (printer.listening) await closePrinter(); fs.rmSync(dir, { recursive: true, force: true }); });

const printedNumbers = () => received.map((t) => /Texas (\d+)/i.exec(t)?.[1]).map(Number);

describe('impressora nas quedas', () => {
  it('internet cai antes: os cupons esperam e saem todos, na ordem, quando volta', async () => {
    const bank = fakeBank(); const w = boot(bank);
    bank.online = false;
    [1, 2, 3].forEach(bank.add);
    await w.tick(); await w.tick();
    expect(received).toHaveLength(0);
    bank.online = true;
    await w.tick(); await settle(() => received.length === 3);
    expect(printedNumbers()).toEqual([1, 2, 3]);
    expect(bank.jobs.every((j) => j.status === 'PRINTED')).toBe(true);
  });

  it('internet cai logo depois de imprimir: quando volta, só dá baixa, sem 2ª via', async () => {
    const bank = fakeBank(); const w = boot(bank);
    bank.add(1); bank.dropCompletes = true;
    await w.tick(); await settle(() => received.length === 1);
    expect(bank.jobs[0].status).toBe('PRINTING');
    Object.assign(bank, { online: true, dropCompletes: false, clock: 180000 });
    await w.tick();
    expect(bank.jobs[0].status).toBe('PRINTED');
    expect(received).toHaveLength(1);
  });

  it('falta energia logo depois de imprimir: ao ligar de novo, não repete', async () => {
    const bank = fakeBank();
    bank.add(1); bank.dropCompletes = true;
    await boot(bank).tick(); await settle(() => received.length === 1);
    Object.assign(bank, { online: true, dropCompletes: false, clock: 180000 });
    await boot(bank).tick();
    expect([received.length, bank.jobs[0].status]).toEqual([1, 'PRINTED']);
  });

  it('falta energia antes de imprimir: ao ligar, sai uma vez e sem o aviso de 2ª via', async () => {
    const bank = fakeBank();
    boot(bank); // o caderno já existia
    await new Promise((r) => realSetTimeout(r, 20));
    bank.add(1);
    await bank.client.rpc('printer_claim_print_jobs', { p_limit: 10 }); // pegou o cupom e a energia caiu
    bank.clock = 180000;
    await boot(bank).tick(); await settle(() => received.length === 1);
    expect(received).toHaveLength(1);
    expect(received[0]).not.toMatch(/VIA/);
  });

  it('impressora desligada por muito tempo: não desiste e imprime sozinha quando liga', async () => {
    const bank = fakeBank(); const w = boot(bank);
    await closePrinter();
    bank.add(1); bank.add(2);
    await w.tick(); await settle(() => bank.jobs[0].attempts > 60);
    expect(bank.jobs[0].attempts).toBeGreaterThan(60);
    expect(bank.jobs.some((j) => j.status === 'FAILED')).toBe(false);
    await openPrinter();
    await settle(() => bank.jobs.every((j) => j.status === 'PRINTED'));
    await settle(() => received.length === 2); // a impressora de mentira anota ao fechar a conexao
    expect(printedNumbers().sort()).toEqual([1, 2]);
    w.running = false;
  });

  it('login vencido depois de horas sem internet: entra de novo sozinho', async () => {
    const bank = fakeBank(); const w = boot(bank);
    bank.loggedIn = false; bank.add(1);
    await w.tick();
    expect(bank.logins).toBe(1);
    await w.tick(); await settle(() => received.length === 1);
    expect(bank.jobs[0].status).toBe('PRINTED');
  });

  it('energia volta antes da internet: o programa espera ligado, sem fechar', async () => {
    const bank = fakeBank(); const w = boot(bank);
    bank.online = false; bank.loggedIn = false; bank.add(1);
    realSetTimeout(() => { bank.online = true; }, 60);
    await w.start(); await settle(() => received.length === 1);
    expect(received).toHaveLength(1);
    await w.stop();
  });
});

describe('caderno de cupons', () => {
  it('sobrevive a arquivo estragado e guarda os últimos dias', () => {
    const file = path.join(dir, 'c.json');
    fs.writeFileSync(file, '{"printed":{"a":');
    const first = createLedger(file);
    first.add('b');
    expect(createLedger(file).has('b')).toBe(true);
    expect(createLedger(file, () => Date.now() + 4 * 86400000).has('b')).toBe(false);
  });

  it('só desiste do cupom velho (mais de 3 horas), nunca pelo número de tentativas', () => {
    const at = (h) => new Date(Date.now() - h * 3600000).toISOString();
    expect(giveUp({ attempts: 500, created_at: at(2) })).toBe(false);
    expect(giveUp({ attempts: 500, created_at: at(4) })).toBe(true);
    expect(giveUp({ attempts: 2, created_at: at(4) })).toBe(false);
    expect(giveUp({ attempts: 500, created_at: null })).toBe(false);
  });
});
