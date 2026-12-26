import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createFinder, localIps, parseArp } from '../finder.js';
import { parsePrinterAddress } from '../config.js';
import { PrintWorker } from '../worker.js';

/** Roteador reiniciado: a impressora muda de endereço e o programa acha a certa, sem trocar churrasqueira e cozinha. */

const GRILL = 'aa:aa:aa:aa:aa:01';
const KITCHEN = 'bb:bb:bb:bb:bb:02';
const setup = (net0, extra = {}) => {
  const lan = { ...net0 };
  const printers = { GRILL: parsePrinterAddress('192.168.3.3'), KITCHEN: parsePrinterAddress('192.168.3.7'), BAR: null, CASHIER: null };
  let clock = 0;
  const make = (p = printers) => createFinder({
    printers: p, now: () => clock, ips: () => ['192.168.3.20'],
    macOf: async (ip) => lan[ip] ?? null, scan: vi.fn(async () => Object.keys(lan)), ...extra,
  });
  return { lan, printers, make, advance: (ms) => { clock += ms; } };
};
const relan = (lan, next) => { for (const k of Object.keys(lan)) delete lan[k]; Object.assign(lan, next); };

describe('busca da impressora na rede', () => {
  it('lê o código no arp do Windows em português', () => {
    const out = '\r\nInterface: 192.168.3.20 --- 0x9\r\n  Endereço IP           Endereço físico       Tipo\r\n  192.168.3.3           AA-AA-aa-aa-aa-01     dinâmico\r\n';
    expect(parseArp(out, '192.168.3.3')).toBe(GRILL);
    expect(parseArp(out, '192.168.3.30')).toBeNull();
    expect(parseArp('Nenhuma entrada ARP foi encontrada.', '192.168.3.3')).toBeNull();
  });

  it('só procura em rede particular', () => {
    expect(localIps({ a: [{ family: 'IPv4', address: '169.254.1.1' }, { family: 'IPv4', address: '8.8.8.8' }, { family: 'IPv4', address: '192.168.1.9' }], lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] })).toEqual(['192.168.1.9']);
  });

  it('as duas mudaram de endereço: cada uma é achada pelo código', async () => {
    const t = setup({ '192.168.3.3': GRILL, '192.168.3.7': KITCHEN });
    const f = t.make();
    await f.learn('GRILL'); await f.learn('KITCHEN');
    relan(t.lan, { '192.168.3.11': KITCHEN, '192.168.3.12': GRILL, '192.168.3.50': 'cc:cc:cc:cc:cc:03' });
    expect((await f.search('GRILL')).moved).toEqual(['GRILL', 'KITCHEN']);
    expect(t.printers.GRILL.label).toBe('192.168.3.12:9100');
    expect(t.printers.KITCHEN.label).toBe('192.168.3.11:9100');
  });

  it('trocaram de endereço entre si: percebe na impressão e acerta as duas', async () => {
    const t = setup({ '192.168.3.3': GRILL, '192.168.3.7': KITCHEN });
    const f = t.make();
    await f.learn('GRILL'); await f.learn('KITCHEN');
    relan(t.lan, { '192.168.3.3': KITCHEN, '192.168.3.7': GRILL });
    t.advance(2 * 3600_000);
    await f.learn('GRILL');
    expect([t.printers.GRILL.host, t.printers.KITCHEN.host]).toEqual(['192.168.3.7', '192.168.3.3']);
    expect(f.known().GRILL.mac).toBe(GRILL);
  });

  it('sem o código aprendido não adivinha, só informa o que achou', async () => {
    const t = setup({ '192.168.3.11': GRILL, '192.168.3.12': KITCHEN });
    const r = await t.make().search('GRILL');
    expect(r.moved).toEqual([]);
    expect(r.note).toContain('192.168.3.11, 192.168.3.12');
    expect(t.printers.GRILL.host).toBe('192.168.3.3');
  });

  it('repetidor de Wi-Fi mostrando o mesmo código para as duas: não mexe', async () => {
    const t = setup({ '192.168.3.3': GRILL, '192.168.3.7': GRILL });
    const f = t.make();
    await f.learn('GRILL'); await f.learn('KITCHEN');
    relan(t.lan, { '192.168.3.11': GRILL });
    expect((await f.search('GRILL')).moved).toEqual([]);
  });

  it('impressora só desligada: não muda nada e procura no máximo uma vez por minuto', async () => {
    const t = setup({ '192.168.3.3': GRILL, '192.168.3.7': KITCHEN });
    const f = t.make();
    await f.learn('GRILL'); await f.learn('KITCHEN');
    delete t.lan['192.168.3.3'];
    expect((await f.search('GRILL')).moved).toEqual([]);
    expect(await f.search('GRILL')).toBeNull();
    expect(t.printers.GRILL.host).toBe('192.168.3.3');
  });

  it('lembra o endereço achado depois de reiniciar, até alguém reconfigurar', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'finder-')), 'i.json');
    const t = setup({ '192.168.3.3': GRILL, '192.168.3.7': KITCHEN }, { file });
    const f = t.make();
    await f.learn('GRILL');
    relan(t.lan, { '192.168.3.12': GRILL });
    await f.search('GRILL');
    const again = { GRILL: parsePrinterAddress('192.168.3.3') };
    t.make(again);
    expect(again.GRILL.host).toBe('192.168.3.12');
    const changed = { GRILL: parsePrinterAddress('192.168.3.40') };
    t.make(changed);
    expect(changed.GRILL.host).toBe('192.168.3.40');
  });
});

describe('estado real das impressoras no painel', () => {
  const worker = (port) => {
    const w = new PrintWorker({ supabaseUrl: 'http://localhost:1', serviceRoleKey: 'x', dbSchema: 'public', mode: 'live', printTimeoutMs: 500, paperColumns: 48, restaurantName: 'T', printers: { GRILL: parsePrinterAddress(`127.0.0.1:${port}`), KITCHEN: null } });
    w.sent = [];
    w.supabase.from = () => ({ upsert: async (p) => { w.sent.push(p); return { error: null }; }, select: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) });
    w.supabase.rpc = async () => ({ error: null });
    w.finder.search = vi.fn(async () => ({ moved: [], note: 'nenhuma' }));
    w.finder.learn = vi.fn(async () => {});
    return w;
  };
  const job = { id: 'j1', kind: 'ORDER', origin: 'SALAO', sector: 'GRILL', order_number: 1, attempts: 1, created_at: new Date().toISOString(), items: [{ name: 'Alcatra', quantity: 1 }] };

  it('falhou: aparece desligada com o motivo; voltou: aparece ligada e aprende o código', async () => {
    const server = net.createServer((s) => s.resume());
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    await new Promise((r) => server.close(r));
    const w = worker(port);
    await w.handle({ ...job });
    await vi.waitFor(() => expect(w.sent.at(-1)?.grill_error).toContain('[nenhuma]'));
    expect(w.sent.at(-1).grill_online).toBe(false);
    expect(w.sent.at(-1).kitchen_online).toBe(true);
    await new Promise((r) => server.listen(port, '127.0.0.1', r));
    await w.reportHeartbeat();
    expect(w.sent.at(-1)).toMatchObject({ grill_online: true, grill_error: null });
    await w.handle({ ...job, id: 'j2' });
    expect(w.finder.learn).toHaveBeenCalledWith('GRILL');
    server.close();
  });
});
