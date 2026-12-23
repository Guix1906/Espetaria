// ============================================================================
// EDGE FUNCTION: nota-fiscal (Sanduba do Del, schema "pontox")
// Emite NFC-e pela Notaas (docs.notaas.com.br). O navegador manda só QUAL venda: itens, valores e
// impostos são lidos aqui no banco. Certificado e senha ficam na Notaas, nunca passam por aqui.
// Deploy: npx supabase functions deploy nota-fiscal   (com JWT)
//
//   { action: 'status' }                          -> a chave está funcionando?
//   { action: 'emit', sale_key, cpf? }            -> emite UMA venda (o lote chama uma por vez)
//   { action: 'refresh', note_id }                -> consulta a situação na SEFAZ
//   { action: 'cancel', note_id, reason }         -> Master/Gerente
//   { action: 'file', note_id, kind: pdf|xml }    -> cupom ou XML
//
// Secret (supabase/ATIVAR-NOTA-FISCAL-SANDUBA.bat grava): SANDUBA_NOTAAS_KEY
// ============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

import { corsHeadersFor } from '../_shared/cors.ts';
import { buildNfce, noteChanges, readConfig, type Sale } from './logic.ts';

const API = 'https://platform.notaas.com.br/api/v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NOTE = 'id, sale_key, status, environment, total, number, series, access_key, error, issued_at, cancel_requested_at, cancelled_at, created_at';

class HttpError extends Error { constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const connect = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'pontox' }, auth: { persistSession: false, autoRefreshToken: false },
});
type Db = ReturnType<typeof connect>;
type Row = Record<string, any>;

const notaas = (path: string, init: RequestInit = {}) => fetch(`${API}${path}`, {
  ...init, signal: AbortSignal.timeout(25_000),
  headers: { 'x-api-key': Deno.env.get('SANDUBA_NOTAAS_KEY')!, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
});

function must<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

async function loadSale(db: Db, key: string): Promise<Sale> {
  const [channel, id] = key.split(':') as [string, string];
  const toItem = (i: Row) => ({ product_id: i.product_id, name: String(i.product_name), quantity: Number(i.quantity), unitPrice: Number(i.unit_price) });

  if (channel === 'DELIVERY') {
    const o = must(await db.from('delivery_orders').select('*').eq('id', id).maybeSingle()) as Row | null;
    if (!o) throw new HttpError(404, 'Venda não encontrada.');
    if (o.status === 'CANCELLED') throw new HttpError(422, 'Pedido cancelado não gera nota.');
    if (o.status === 'AWAITING_PAYMENT' || (!o.paid_at && o.status !== 'DELIVERED')) throw new HttpError(422, 'Pagamento ainda não confirmado.');
    const items = must(await db.from('delivery_order_items').select('product_id, product_name, quantity, unit_price').eq('delivery_order_id', id)) as Row[];
    return {
      code: `#${o.order_number}`, isDelivery: o.order_type !== 'PICKUP', items: items.map(toItem),
      payments: [{ method: String(o.payment_method), amount: Number(o.total), online: !!o.pix_provider_id }],
      serviceFee: 0, deliveryFee: Number(o.delivery_fee) || 0, discount: Number(o.cashback_used) || 0,
      customer: { name: o.customer_name, street: o.address_street, number: o.address_number, neighborhood: o.address_neighborhood },
    };
  }

  const tab = must(await db.from('tabs').select('id, status, service_fee, discount, customer_name, table_id').eq('id', id).maybeSingle()) as Row | null;
  if (!tab) throw new HttpError(404, 'Venda não encontrada.');
  if (tab.status !== 'CLOSED') throw new HttpError(422, 'A mesa ainda não foi encerrada.');
  const [orders, payments, table] = await Promise.all([
    db.from('orders').select('id').eq('tab_id', id), db.from('payments').select('method, amount').eq('tab_id', id).eq('status', 'PAID'),
    db.from('restaurant_tables').select('number').eq('id', tab.table_id).maybeSingle(),
  ]);
  const orderIds = (must(orders) as Row[]).map((o) => o.id);
  const items = orderIds.length ? must(await db.from('order_items').select('product_id, product_name, quantity, unit_price').in('order_id', orderIds).neq('status', 'CANCELLED')) as Row[] : [];
  const byMethod = new Map<string, number>();
  (must(payments) as Row[]).forEach((p) => byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + Number(p.amount)));
  const number = (must(table) as Row | null)?.number;
  return {
    code: number >= 900 ? 'Consumo local' : `Mesa ${number ?? ''}`.trim(), isDelivery: false, items: items.map(toItem),
    payments: [...byMethod].map(([method, amount]) => ({ method, amount })),
    serviceFee: Number(tab.service_fee) || 0, deliveryFee: 0, discount: Number(tab.discount) || 0,
    customer: { name: tab.customer_name },
  };
}

async function update(db: Db, id: string, changes: Row): Promise<Row> {
  return must(await db.from('fiscal_notes').update({ ...changes, updated_at: new Date().toISOString() }).eq('id', id).select('*').single()) as Row;
}

/** Consulta a Notaas e grava a situação. Falha de rede não muda nada. */
async function refresh(db: Db, note: Row): Promise<Row> {
  if (!note.invoice_id) return note;
  const res = await notaas(`/nfe/invoices/${encodeURIComponent(note.invoice_id)}/status`);
  if (!res.ok) return note;
  return update(db, note.id, noteChanges(await res.json()));
}

/** Envia (ou reenvia, com a mesma chave) a nota já gravada. Reenviar não duplica. */
async function send(db: Db, note: Row): Promise<Row> {
  let res: Response;
  try {
    res = await notaas('/nfe/emitir', { method: 'POST', headers: { 'Idempotency-Key': `nota-${note.id}` }, body: JSON.stringify(note.payload) });
  } catch {
    // Não dá para saber se chegou: continua "enviando" e o próximo clique reenvia a MESMA nota
    return update(db, note.id, { error: 'Sem resposta da Notaas. Clique em emitir de novo: a nota não será duplicada.' });
  }
  const body = await res.json().catch(() => ({})) as Row;
  if (res.ok && body.invoiceId) {
    let saved = await update(db, note.id, { invoice_id: String(body.invoiceId), status: 'queued', error: null });
    await new Promise((r) => setTimeout(r, 2500));
    try { saved = await refresh(db, saved); } catch { /* a tela consulta de novo */ }
    return saved;
  }
  if (res.ok || res.status >= 500 || res.status === 408) return update(db, note.id, { error: 'A Notaas não confirmou o recebimento. Clique em emitir de novo: a nota não será duplicada.' });
  const detail = typeof body.error === 'string' ? body.error : body.error?.message ?? body.message ?? `erro ${res.status}`;
  const failed = await update(db, note.id, { status: 'error', error: String(detail).slice(0, 500) });
  if (res.status === 429) throw new HttpError(429, 'Muitas notas por minuto. Aguarde um pouco.', { retry_after: Math.min(60, Number(res.headers.get('Retry-After')) || 30) });
  if (res.status === 401) throw new HttpError(503, 'A Notaas recusou a chave. Rode de novo o ATIVAR-NOTA-FISCAL-SANDUBA.bat.');
  return failed;
}

async function emit(db: Db, userId: string, body: Row): Promise<Row> {
  const key = String(body.sale_key ?? '');
  if (!/^(SALAO|DELIVERY):/.test(key) || !UUID.test(key.split(':')[1] ?? '')) throw new HttpError(400, 'Venda inválida.');
  const config = readConfig((must(await db.from('fiscal_config').select('config').maybeSingle()) as Row | null)?.config);

  const history = must(await db.from('fiscal_notes').select('*').eq('sale_key', key).order('created_at', { ascending: false })) as Row[];
  for (const old of history) {
    if (old.status === 'sending') return send(db, old);
    // A nota recusada pode ter sido autorizada depois: confere antes de fazer outra
    const now = ['queued', 'processing', 'error'].includes(old.status) ? await refresh(db, old) : old;
    if (['queued', 'processing'].includes(now.status) || (now.status === 'issued' && now.environment !== 2)) return now;
  }

  if (config.mode === 'TEST') {
    // O ambiente é escolhido na Notaas e só aparece depois da 1ª nota: até saber, vai uma de cada vez
    const known = must(await db.from('fiscal_notes').select('environment').order('created_at', { ascending: false }).limit(50)) as Row[];
    const last = known.find((n) => n.environment)?.environment;
    if (last === 1) throw new HttpError(409, 'A Notaas está em Produção, mas o sistema está em modo de teste. Mude a Notaas para Homologação ou ligue "Valendo" na configuração fiscal.');
    if (!last && known.length) {
      const pending = must(await db.from('fiscal_notes').select('id').in('status', ['sending', 'queued', 'processing']).limit(1)) as Row[];
      if (pending.length) throw new HttpError(409, 'Aguarde o resultado da primeira nota de teste antes de emitir outras.');
    }
  }

  const built = buildNfce(await loadSale(db, key), config, body.cpf);
  if ('errors' in built) throw new HttpError(422, `${built.errors.join('. ')}.`);
  const { data, error } = await db.from('fiscal_notes').insert({ sale_key: key, total: built.total, payload: built.payload, created_by: userId }).select('*').single();
  if (error?.code === '23505') throw new HttpError(409, 'Esta venda já está sendo emitida em outro aparelho.');
  if (error) throw new Error(error.message);
  const note = await send(db, data as Row);
  await db.from('audit_logs').insert({ user_id: userId, action: 'NOTA_FISCAL_EMITIDA', entity_type: 'fiscal_notes', entity_id: note.id, new_data: { sale_key: key, total: note.total, status: note.status, environment: note.environment, number: note.number } });
  return note;
}

async function cancel(db: Db, userId: string, note: Row, reason: unknown): Promise<Row> {
  const motivo = String(reason ?? '').replace(/\s+/g, ' ').trim();
  if (motivo.length < 15 || motivo.length > 255) throw new HttpError(400, 'Escreva o motivo com pelo menos 15 letras.');
  if (note.status !== 'issued') throw new HttpError(422, 'Só dá para cancelar nota emitida.');
  const res = await notaas('/nfe/cancelar', { method: 'POST', body: JSON.stringify({ invoiceId: note.invoice_id, motivo }) });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as Row;
    const detail = typeof body.error === 'string' ? body.error : body.error?.message ?? body.message;
    throw new HttpError(422, `A nota não foi cancelada: ${detail ?? `erro ${res.status}`}`);
  }
  let saved = await update(db, note.id, { cancel_requested_at: new Date().toISOString() });
  await db.from('audit_logs').insert({ user_id: userId, action: 'NOTA_FISCAL_CANCELAMENTO', entity_type: 'fiscal_notes', entity_id: note.id, new_data: { sale_key: note.sale_key, number: note.number, motivo } });
  await new Promise((r) => setTimeout(r, 2500));
  try { saved = await refresh(db, saved); } catch { /* a tela consulta de novo */ }
  return saved;
}

const publicNote = (note: Row) => Object.fromEntries(NOTE.split(', ').map((k) => [k, note[k]]));

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok');
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
  try {
    const db = connect();
    const { data } = await db.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''));
    if (!data.user) throw new HttpError(401, 'Entre no sistema.');
    const profile = must(await db.from('profiles').select('role, is_active').eq('id', data.user.id).maybeSingle()) as Row | null;
    if (!profile?.is_active || !['MASTER', 'GERENTE', 'CAIXA'].includes(profile.role)) throw new HttpError(403, 'Seu perfil não emite nota fiscal.');

    const body = await req.json().catch(() => ({})) as Row;
    const hasKey = !!Deno.env.get('SANDUBA_NOTAAS_KEY');
    if (body.action === 'status') {
      if (!hasKey) return json({ configured: false });
      // Nota que não existe: 404 = chave aceita; 401/403 = chave recusada
      const res = await notaas('/nfe/invoices/00000000-0000-4000-8000-000000000000/status');
      return json({ configured: true, valid: res.status === 401 || res.status === 403 ? false : res.status < 500 ? true : null });
    }
    if (!hasKey) throw new HttpError(503, 'Falta cadastrar a chave da Notaas (ATIVAR-NOTA-FISCAL-SANDUBA.bat).');
    if (body.action === 'emit') return json({ note: publicNote(await emit(db, data.user.id, body)) });

    if (!UUID.test(String(body.note_id ?? ''))) throw new HttpError(400, 'Nota inválida.');
    const note = must(await db.from('fiscal_notes').select('*').eq('id', body.note_id).maybeSingle()) as Row | null;
    if (!note) throw new HttpError(404, 'Nota não encontrada.');
    if (body.action === 'refresh') return json({ note: publicNote(await refresh(db, note)) });
    if (body.action === 'cancel') {
      if (profile.role === 'CAIXA') throw new HttpError(403, 'Só o proprietário ou gerente cancela nota.');
      return json({ note: publicNote(await cancel(db, data.user.id, note, body.reason)) });
    }
    if (body.action === 'file') {
      if (!note.invoice_id) throw new HttpError(422, 'A nota ainda não foi emitida.');
      const res = await notaas(`/nfe/invoices/${encodeURIComponent(note.invoice_id)}/${body.kind === 'xml' ? 'xml' : 'danfe'}`);
      if (!res.ok) throw new HttpError(422, 'O arquivo da nota ainda não está disponível.');
      return new Response(await res.arrayBuffer(), { headers: { 'Content-Type': 'application/octet-stream' } });
    }
    throw new HttpError(400, 'Ação inválida.');
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
    console.error('[nota-fiscal]', err);
    return json({ error: 'Não foi possível falar com a Notaas agora. Tente de novo.' }, 500);
  }
}

Deno.serve(async (req) => {
  const res = await handle(req);
  for (const [k, v] of Object.entries(corsHeadersFor(req))) res.headers.set(k, v);
  return res;
});
