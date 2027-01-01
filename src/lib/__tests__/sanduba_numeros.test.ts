import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { botLinkAlert } from '../../features/admin/dashboardMetrics';

// Os dois números de WhatsApp do Sanduba: a função inteira roda aqui, com um banco e uma D-API de mentira.
type Row = Record<string, any>;
const DB: any = {};
const UNIQUE: Record<string, string[]> = { whatsapp_conversations: ['line,phone'], whatsapp_bot_messages: ['line,provider_message_id'], whatsapp_lines: ['line'] };
let clock = 0;

/** O pedaço do supabase-js que a função usa. */
class Query {
  private filters: ((r: Row) => boolean)[] = [];
  private op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  private payload: Row = {};
  private options: Row = {};
  private max = Infinity;
  private one = false;
  private sort: { key: string; asc: boolean } | null = null;
  constructor(private table: string) {}
  select(_cols?: string, options?: Row) { this.options = { ...this.options, ...options }; return this; }
  insert(payload: Row) { this.op = 'insert'; this.payload = payload; return this; }
  upsert(payload: Row, options: Row = {}) { this.op = 'upsert'; this.payload = payload; this.options = options; return this; }
  update(payload: Row) { this.op = 'update'; this.payload = payload; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v); return this; }
  in(k: string, v: unknown[]) { this.filters.push((r) => v.includes(r[k])); return this; }
  gt(k: string, v: string) { this.filters.push((r) => r[k] > v); return this; }
  gte(k: string, v: string) { this.filters.push((r) => r[k] >= v); return this; }
  lt(k: string, v: string) { this.filters.push((r) => r[k] < v); return this; }
  not(k: string, _op: string, v: unknown) { this.filters.push((r) => (r[k] ?? null) !== v); return this; }
  order(key: string, o: { ascending?: boolean } = {}) { this.sort ??= { key, asc: o.ascending !== false }; return this; }
  limit(n: number) { this.max = n; return this; }
  maybeSingle() { this.one = true; return this; }
  single() { this.one = true; return this; }
  then(ok: (v: any) => unknown, fail?: (e: unknown) => unknown) { return Promise.resolve().then(() => this.run()).then(ok, fail); }
  private run() {
    const rows: Row[] = (DB[this.table] ??= []);
    let out: Row[] = [];
    if (this.op === 'insert' || this.op === 'upsert') {
      const keys = String(this.options.onConflict ?? UNIQUE[this.table]?.[0] ?? 'id').split(',');
      // Gravar por uma chave que não existe no banco é erro de verdade no Postgres
      if (this.op === 'upsert' && !UNIQUE[this.table]?.includes(keys.join(','))) throw new Error(`sem chave única ${keys} em ${this.table}`);
      const same = rows.find((r) => keys.every((k) => this.payload[k] != null && r[k] === this.payload[k]));
      if (same && this.op === 'upsert') { if (!this.options.ignoreDuplicates) { Object.assign(same, this.payload); out = [same]; } } else {
        const row = { id: `id${++clock}`, created_at: new Date(Date.now() + ++clock).toISOString(), ...this.payload };
        rows.push(row); out = [row];
      }
    } else {
      out = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.op === 'update') out.forEach((r) => Object.assign(r, this.payload));
      if (this.op === 'delete') DB[this.table] = rows.filter((r) => !out.includes(r));
      if (this.sort) { const { key, asc } = this.sort; out = [...out].sort((a, b) => (asc ? 1 : -1) * String(a[key]).localeCompare(String(b[key]))); }
    }
    const count = out.length;
    out = out.slice(0, this.max);
    return { data: this.one ? out[0] ?? null : out, error: null, count };
  }
}
const client: any = {
  from: (table: string) => new Query(table),
  schema: (name: string) => ({ from: (table: string) => new Query(`${name}.${table}`) }),
  rpc: async (name: string) => {
    if (name === 'claim_whatsapp_messages') {
      const jobs = (DB.whatsapp_outbox ?? []).filter((j: Row) => j.status === 'PENDING');
      jobs.forEach((j: Row) => { j.status = 'SENDING'; j.attempts += 1; });
      return { data: jobs.map((j: Row) => ({ ...j })), error: null };
    }
    return { data: name === 'delivery_hours_open' ? true : [], error: null };
  },
  auth: { getUser: async () => ({ data: { user: { id: 'dono' } } }) },
};
vi.mock('npm:@supabase/supabase-js@2', () => ({ createClient: () => client }));

const S1 = 'sandubadodel', S2 = 'sandubadodel2', SABOR = 'sabor';
const N1 = '5599900000001', N2 = '5599900000002', CLIENTE = '5599911112222';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'srv', GEMINI_API_KEY: 'g', DAPI_SESSION_ID: SABOR, DAPI_API_KEY: 'k-sabor',
  SANDUBA_DAPI_API_KEY: 'k', SANDUBA_DAPI_SESSION_ID: S1, SANDUBA_DAPI_WEBHOOK_TOKEN: 'segredo',
};
/** Sessões da D-API: situação e número do celular ligado. */
let dapi: any;
let sent: any[];
/** O manual diz 404 para sessão inexistente; a D-API de verdade responde 401. */
let missingStatus = 401;
let oneNumberKey = false;
let calls: string[];
/** Qual chave foi usada em cada pedido à D-API. */
let keys: string[];
let handler: (req: Request) => Promise<Response>;
let background: Promise<unknown>[];
let lines: any;

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] }, serve: (fn: typeof handler) => { handler = fn; } });
  vi.stubGlobal('EdgeRuntime', { waitUntil: (p: Promise<unknown>) => { background.push(p); } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes('generativelanguage')) return reply({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ reply: 'Temos sim!', handoff: false }) }] } }] });
    const path = url.split('/api/v1')[1] ?? '';
    if (path === '/sessions' && !init.method) return reply({ sessions: Object.keys(dapi).map((sessionId) => ({ sessionId })) });
    keys.push(`${(init.headers as Record<string, string>).Authorization} ${path}`);
    calls.push(`${init.method ?? 'GET'} ${path}`);
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (path === '/messages/send/text') {
      if (dapi[body.sessionId]?.status !== 'connected') return reply({ success: false }, 400);
      sent.push(body);
      return reply({ id: `env${sent.length}` });
    }
    if (path === '/sessions' && init.method === 'POST' && oneNumberKey) return reply({ error: 'Invalid API key' }, 401);
    if (path === '/sessions' && init.method === 'POST') { dapi[body.sessionId] = { status: 'connecting' }; return reply({ success: true }); }
    const [, , id, rest] = path.split('/');
    const session = dapi[id ?? ''];
    if (!session) return reply({ error: 'Invalid API key' }, missingStatus);
    if (rest === 'disconnect') { session.status = 'disconnected'; return reply({ success: true }); }
    if (rest === 'webhook-config' && session.deaf !== undefined) { session.deaf = false; return reply({ message: 'ok' }); }
    if (rest === 'webhook') return reply({ message: 'ok' });
    if (rest === 'restart') { session.old = false; return reply({ success: true }); }
    if (rest === 'qr') return reply({ sessionId: id, status: session.status, ...(session.old ? { expired: true } : { qrCodeUpdatedAt: new Date().toISOString() }), qrCodeImage: `data:image/png;base64,QR-${id}` });
    return reply({ session: { status: session.status, phone: session.phone, webhookUrl: 'https://x/functions/v1/sanduba-whatsapp?token=segredo', ...(session.deaf === undefined ? {} : { webhook_config: session.deaf ? null : { events: { 'messages.received': { webhookUrl: 'https://x/functions/v1/sanduba-whatsapp?token=segredo' } } } }) } });
  });
  await import(/* @vite-ignore */ resolve(__dirname, '../../../supabase/functions/sanduba-whatsapp/index.ts'));
  lines = await import(/* @vite-ignore */ resolve(__dirname, '../../../supabase/functions/sanduba-whatsapp/lines.ts'));
});

beforeEach(() => {
  for (const key of Object.keys(DB)) delete DB[key];
  background = []; sent = []; calls = []; keys = []; missingStatus = 401; oneNumberKey = false;
  dapi = { [S1]: { status: 'connected', phone: N1 }, [S2]: { status: 'connected', phone: N2 }, [SABOR]: { status: 'connected', phone: '5599933334444' } };
  DB.restaurant_settings = [{ name: 'Sanduba do Del', whatsapp_auto_enabled: true, whatsapp_bot: { mode: 'ALL', pause_hours: 2, pause_on_human: true } }];
  DB['public.restaurant_settings'] = [{ phone: '(99) 93333-4444' }];
  DB.whatsapp_lines = [{ line: 1, number: N1, profile_name: null, in_use: true, note: null }, { line: 2, number: N2, profile_name: null, in_use: true, note: null }];
  DB.profiles = [{ id: 'dono', role: 'MASTER', is_active: true }];
});

let messageId = 0;
const event = async (sessionId: string, name: string, data: Row) => {
  const res = await handler(new Request('https://x/f?token=segredo', { method: 'POST', body: JSON.stringify({ event: name, sessionId, data }) }));
  await Promise.all(background.splice(0));
  return res.json();
};
const write = (sessionId: string, phone: string, message: string, id = `m${++messageId}`) =>
  event(sessionId, 'messages.received', { id, type: 'text', message, from: { jid: `${phone}@s.whatsapp.net` }, from_name: 'Maria' });
const panel = async (body: Row) => (await handler(new Request('https://x/f', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }))).json();
const notice = (over: Row = {}) => {
  const id = `p${++messageId}`;
  (DB.delivery_orders ??= []).push({ id, order_number: 7, order_type: 'DELIVERY', status: 'PREPARING', customer_name: 'Maria', total: 40, phone: '99911112222', created_at: new Date().toISOString(), items: [] });
  (DB.whatsapp_outbox ??= []).push({ id: `o${messageId}`, delivery_order_id: id, event: 'PREPARING', phone: '99911112222', attempts: 0, status: 'PENDING', created_at: new Date().toISOString(), line: null, ...over });
  return DB.whatsapp_outbox[DB.whatsapp_outbox.length - 1];
};
const dispatch = () => handler(new Request('https://x/f?fila=1', { method: 'POST', body: '{}' }));

describe('o robô responde pelo número em que o cliente escreveu', () => {
  it('cada número responde o seu, com as mesmas boas-vindas', async () => {
    await write(S1, CLIENTE, 'oi');
    await write(S2, '5599955556666', 'oi');
    expect(sent.map((m) => [m.sessionId, m.to])).toEqual([[S1, CLIENTE], [S2, '5599955556666']]);
    expect(sent[0].text).toBe(sent[1].text);
    expect(sent[0].text).toContain('sandubadodel.pontopdv.tech/cardapio');
  });

  it('o mesmo cliente nos dois números: duas conversas, cada uma com o seu histórico', async () => {
    await write(S1, CLIENTE, 'oi', 'igual');
    await write(S2, CLIENTE, 'vocês têm suco?', 'igual');
    // No segundo número é a primeira conversa: recebe as boas-vindas e a resposta, tudo por lá
    expect(sent.map((m) => m.sessionId)).toEqual([S1, S2, S2]);
    expect(DB.whatsapp_conversations.map((c: Row) => [c.line, c.phone])).toEqual([[1, CLIENTE], [2, CLIENTE]]);
    expect(DB.whatsapp_bot_messages.filter((m: Row) => m.line === 1).map((m: Row) => m.direction)).toEqual(['IN', 'BOT']);
  });

  it('a equipe respondeu em um número: o robô só fica quieto naquele', async () => {
    await write(S1, CLIENTE, 'oi');
    await write(S2, CLIENTE, 'oi');
    await event(S2, 'messages.received', { id: 'h1', type: 'text', fromMe: true, message: 'Já te respondo', to: { jid: `${CLIENTE}@s.whatsapp.net` } });
    sent = [];
    await write(S2, CLIENTE, 'vocês têm suco?');
    expect(sent).toEqual([]);
    await write(S1, CLIENTE, 'vocês têm suco?');
    expect(sent.map((m) => m.sessionId)).toEqual([S1]);
  });

  it('webhook repetido não responde duas vezes', async () => {
    await write(S2, CLIENTE, 'oi', 'rep');
    await write(S2, CLIENTE, 'oi', 'rep');
    expect(sent).toHaveLength(1);
  });

  it('um número da loja escrevendo para o outro não vira conversa', async () => {
    await write(S1, N2, 'oi');
    await write(S2, N1, 'oi');
    expect(sent).toEqual([]);
    expect(DB.whatsapp_conversations ?? []).toEqual([]);
    expect(DB.whatsapp_bot_messages ?? []).toEqual([]);
  });

  it('evento de outra sessão (Sabor da Carne) é ignorado', async () => {
    expect(await write(SABOR, CLIENTE, 'oi')).toEqual({ ignored: 'other_session' });
    expect(sent).toEqual([]);
  });
});

describe('avisos do pedido: uma vez só, pelo número certo', () => {
  it('sem conversa sai pelo principal; com conversa, pelo último em que o cliente escreveu', async () => {
    const first = notice();
    await dispatch();
    await write(S1, CLIENTE, 'oi'); await write(S2, CLIENTE, 'oi');
    sent.splice(1);
    const second = notice();
    await dispatch(); await dispatch();
    expect(sent.map((m) => m.sessionId)).toEqual([S1, S2]);
    expect([first, second].map((j) => [j.status, j.line])).toEqual([['SENT', 1], ['SENT', 2]]);
  });

  it('número escolhido desconectado: sai pelo outro', async () => {
    await write(S2, CLIENTE, 'oi');
    sent = []; dapi[S2].status = 'disconnected';
    const job = notice();
    await dispatch();
    expect(sent.map((m) => m.sessionId)).toEqual([S1]);
    expect([job.status, job.line]).toEqual(['SENT', 1]);
  });

  it('principal caiu e o segundo nem existe: fica na fila, sem trocar', async () => {
    dapi[S1].status = 'disconnected'; delete dapi[S2];
    const job = notice();
    await dispatch();
    expect([job.status, job.line]).toEqual(['PENDING', 1]);
    dapi[S1].status = 'connected';
    await dispatch();
    expect([job.status, sent.length]).toEqual(['SENT', 1]);
  });

  it('na dúvida (D-API sem responder) não troca de número', async () => {
    expect(await lines.pickLine(2, async (l: number) => (l === 2 ? 'unknown' : 'up'))).toBe(2);
    expect(await lines.pickLine(null, async () => 'down')).toBe(1);
    expect(lines.healthOf({ connected: false, state: 'error' })).toBe('unknown');
    expect(lines.healthOf({ connected: false, state: 'none' })).toBe('down');
  });
});

describe('painel: um cadastro não mexe no outro', () => {
  it('mostra a situação dos dois; os campos soltos são do principal', async () => {
    dapi[S2].status = 'disconnected';
    const status = await panel({ action: 'status' });
    expect([status.connected, status.number, status.instance]).toEqual([true, N1, S1]);
    expect(status.lines.map((l: Row) => [l.line, l.connected, l.in_use])).toEqual([[1, true, true], [2, false, true]]);
  });

  it('desconectar o segundo não toca no principal', async () => {
    await panel({ action: 'logout', line: 2 });
    expect([dapi[S1].status, dapi[S2].status]).toEqual(['connected', 'disconnected']);
    expect(DB.whatsapp_lines.map((l: Row) => [l.line, l.number, l.in_use])).toEqual([[1, N1, true], [2, null, false]]);
    expect(calls.filter((c) => c.startsWith('POST'))).toEqual([`POST /sessions/${S2}/disconnect`]);
  });

  it('site antigo, sem dizer o número, continua falando do principal', async () => {
    await write(S1, CLIENTE, 'oi'); sent = [];
    await panel({ action: 'send', phone: CLIENTE, text: 'Olá' });
    expect(sent.map((m) => m.sessionId)).toEqual([S1]);
  });

  it('a equipe responde pelo número da conversa', async () => {
    await write(S2, CLIENTE, 'oi'); sent = [];
    expect(await panel({ action: 'send', line: 2, phone: CLIENTE, text: 'Olá' })).toEqual({ ok: true });
    expect((await panel({ action: 'send', line: 1, phone: CLIENTE, text: 'Olá' })).error).toContain('não encontrada');
    expect(sent.map((m) => m.sessionId)).toEqual([S2]);
  });

  it('chave que só vale para um número: explica, em vez de mostrar código de erro', async () => {
    delete dapi[S2]; oneNumberKey = true;
    expect((await panel({ action: 'connect', line: 2, create: true })).error).toContain('só vale para o número principal');
    expect(dapi[S2]).toBeUndefined();
  });

  it.each([401, 404])('segunda conexão só é criada com o ok (ela é cobrada); depois vem o QR Code dela (inexistente = %i)', async (status) => {
    missingStatus = status;
    delete dapi[S2];
    expect((await panel({ action: 'status' })).lines[1].state).toBe('none');
    expect(await panel({ action: 'connect', line: 2 })).toMatchObject({ missing: true, qr: null });
    expect(dapi[S2]).toBeUndefined();
    expect((await panel({ action: 'connect', line: 2, create: true })).qr).toBe(`data:image/png;base64,QR-${S2}`);
    expect((await panel({ action: 'connect', line: 2 })).qr).toContain(S2);
    expect(calls.filter((c) => c === 'POST /sessions')).toHaveLength(1);
    expect(calls.some((c) => c.startsWith('POST') && c.includes(`/${S1}/`))).toBe(false);
  });

  it('leu o segundo QR Code: guarda o número; celular errado sai na hora e o principal fica', async () => {
    DB.whatsapp_lines[1] = { line: 2, number: null, profile_name: null, in_use: false, note: null };
    await event(S2, 'connection.status', { status: 'connected' });
    expect(DB.whatsapp_lines[1]).toMatchObject({ number: N2, in_use: true });
    for (const [phone, note] of [[N1, 'SAME_NUMBER'], ['5599933334444', 'OTHER_STORE']]) {
      dapi[S2] = { status: 'connected', phone };
      await event(S2, 'connection.status', { status: 'connected' });
      expect(DB.whatsapp_lines[1]).toMatchObject({ number: null, in_use: false, note });
      expect([dapi[S1].status, dapi[S2].status, dapi[SABOR].status]).toEqual(['connected', 'disconnected', 'connected']);
    }
  });

  it('cada número com a sua chave: uma nunca é usada no outro', async () => {
    Object.assign(env, { SANDUBA_DAPI_SESSION_ID_2: 'SANDUBA-B', SANDUBA_DAPI_API_KEY_2: 'k2' });
    try {
      dapi = { [S1]: dapi[S1], 'SANDUBA-B': { status: 'connecting' } };
      expect((await panel({ action: 'connect', line: 2 })).qr).toContain('QR-SANDUBA-B');
      dapi['SANDUBA-B'] = { status: 'connected', phone: N2 };
      await write('SANDUBA-B', CLIENTE, 'oi'); await write(S1, CLIENTE, 'oi');
      await panel({ action: 'status' });
      expect(sent.map((m) => m.sessionId)).toEqual(['SANDUBA-B', S1]);
      expect(calls).not.toContain('POST /sessions');
      const used = (part: string) => [...new Set(keys.filter((k) => k.includes(part)).map((k) => k.split(' ')[0]))];
      expect([used('/SANDUBA-B'), used(`/${S1}`)]).toEqual([['k2'], ['k']]);
      expect(keys.filter((k) => k.endsWith('/send/text')).map((k) => k.split(' ')[0])).toEqual(['k2', 'k']);
    } finally { delete env.SANDUBA_DAPI_SESSION_ID_2; delete env.SANDUBA_DAPI_API_KEY_2; }
  });
  it('código vencido nunca aparece: reinicia só aquela conexão, uma vez, e traz o novo', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      dapi[S2] = { status: 'disconnected', old: true };
      const asked = panel({ action: 'connect', line: 2 });
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await asked).qr).toContain(`QR-${S2}`);
      expect(calls.filter((c) => c.endsWith('/restart'))).toEqual([`POST /sessions/${S2}/restart`]);
      dapi[S2].old = true;
      const again = panel({ action: 'connect', line: 2 });
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await again).qr).toBeNull();
      expect(calls.filter((c) => c.endsWith('/restart'))).toHaveLength(1);
      // Celular já conectado: nunca reinicia
      dapi[S1].old = true;
      await panel({ action: 'connect', line: 1 });
      expect(calls.some((c) => c === `POST /sessions/${S1}/restart`)).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('celular ligado pelo painel da D-API: o recebimento das mensagens liga sozinho, só no número surdo', async () => {
    dapi[S2].deaf = true;
    expect((await panel({ action: 'status' })).lines[1].connected).toBe(true);
    expect(dapi[S2].deaf).toBe(false);
    expect(calls.filter((c) => c.includes('webhook-config'))).toEqual([`POST /sessions/${S2}/webhook-config`]);
    await panel({ action: 'status' });
    expect(calls.filter((c) => c.includes('webhook-config'))).toHaveLength(1);
    dapi[S2].deaf = true;
    expect(await panel({ action: 'test', line: 2 })).toEqual({ connected: true, repaired: true });
    expect(await panel({ action: 'test', line: 2 })).toEqual({ connected: true, repaired: false });
  });

  it('a segunda sessão nunca é a da outra loja nem a principal', () => {
    const of = (second?: string) => lines.sessionsFrom((k: string) => ({ SANDUBA_DAPI_SESSION_ID: S1, DAPI_SESSION_ID: SABOR, SANDUBA_DAPI_SESSION_ID_2: second } as Row)[k]);
    expect(of()).toEqual({ 1: S1, 2: S2 });
    expect(of(SABOR)[2]).toBeNull();
    expect(of(S1)[2]).toBeNull();
  });
});

describe('aviso de conexão no painel', () => {
  const link = { connected: true, lastIncomingAt: null, botOn: true, shiftOpenedAt: null };
  it('diz qual número caiu', () => {
    expect(botLinkAlert(link, 0)).toBeNull();
    expect(botLinkAlert({ ...link, secondDown: true }, 0)?.text).toContain('Segundo número');
    expect(botLinkAlert({ ...link, connected: false, secondDown: true }, 0)?.text).toContain('Os dois números');
    expect(botLinkAlert({ ...link, connected: false }, 0)?.text).toContain('Robô do WhatsApp desconectado');
  });
});
