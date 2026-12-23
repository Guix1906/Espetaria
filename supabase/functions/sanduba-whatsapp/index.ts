// ============================================================================
// EDGE FUNCTION: sanduba-whatsapp (23/12/2026) — WhatsApp do Sanduba do Del (schema pontox).
// Separada da Sabor da Carne de propósito: outra sessão da D-API, outro número, outro robô.
// Uma função só, com três entradas:
//   ?token=<SANDUBA_DAPI_WEBHOOK_TOKEN>  eventos da D-API (mensagens e conexão) → robô
//   ?fila=1                              envia os avisos de pedido pendentes (chamada pelo banco; só lê a fila)
//   com login (Authorization)            painel: status, connect (QR), logout, send — só Master/Gerente do Sanduba
// Deploy: supabase functions deploy sanduba-whatsapp --no-verify-jwt (a função confere cada entrada)
// Secrets: SANDUBA_DAPI_API_KEY, SANDUBA_DAPI_SESSION_ID, SANDUBA_DAPI_WEBHOOK_TOKEN,
//          GEMINI_API_KEY (ou SANDUBA_GEMINI_API_KEY), GEMINI_MODEL. Ativação: supabase/ATIVAR-WHATSAPP-SANDUBA.bat
// ============================================================================
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { corsHeadersFor } from '../_shared/cors.ts';
import { connectedAccount, connectionState, connectQr, logoutInstance, sendText, setDapiStore } from '../_shared/dapi.ts';
import {
  buildGeminiRequest, type CustomerOrder, HANDOFF_FALLBACK, isBotAllowedFor, MAX_BOT_REPLIES_PER_HOUR, MEDIA_REPLY,
  parseDapiIncoming, parseGeminiResponse, phoneLookupValues, resolveBotSettings, type StoredMessage,
} from '../whatsapp-bot/logic.ts';
import { render, resolveTemplate, variables } from '../whatsapp-dispatch/templates.ts';
import { buildSandubaContext, type PizzaSize, SANDUBA_PROMPT } from './logic.ts';

setDapiStore({ prefix: 'SANDUBA_', webhook: 'sanduba-whatsapp' });

const APP_URL = 'https://sandubadodel.pontopdv.tech';
const MAX_ATTEMPTS = 5;
/** Aviso parado na fila há mais tempo que isso não faz mais sentido para o cliente. */
const MAX_AGE_MS = 3 * 3_600_000;
const STATE: Record<string, string> = { connected: 'open', disconnected: 'close', logged_out: 'close', qrcode_timeout: 'close' };

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;
type Db = SupabaseClient<any, 'pontox', any>;

const connect = (): Db => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'pontox' }, auth: { persistSession: false, autoRefreshToken: false },
}) as unknown as Db;

const audit = (db: Db, action: string, new_data: unknown) =>
  db.from('audit_logs').insert({ action, entity_type: 'whatsapp_bot', entity_id: crypto.randomUUID(), new_data }).then(() => undefined, () => undefined);

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))
  .replace(/(api_key:|key=)[A-Za-z0-9._-]+/g, '$1***').replace(/\b(AIza|AQ\.)[A-Za-z0-9._-]+/g, '***');

// ---------------------------------------------------------------- avisos de pedido
async function dispatch(db: Db) {
  const { data: settings } = await db.from('restaurant_settings').select('name, whatsapp_templates, whatsapp_auto_enabled').limit(1).maybeSingle();
  // Desligado no painel: a fila espera (e o que ficar velho não é enviado depois)
  if (!settings?.whatsapp_auto_enabled || !Deno.env.get('SANDUBA_DAPI_SESSION_ID')) return 0;
  const { data: jobs, error } = await db.rpc('claim_whatsapp_messages', { p_limit: 20 });
  if (error) throw new Error(error.message);
  for (const job of (jobs ?? []) as { id: string; delivery_order_id: string; event: string; phone: string; attempts: number; created_at: string }[]) {
    const finish = (patch: Record<string, unknown>) => db.from('whatsapp_outbox').update(patch).eq('id', job.id);
    if (Date.now() - new Date(job.created_at).getTime() > MAX_AGE_MS) { await finish({ status: 'SKIPPED', last_error: 'Mensagem antiga: não enviada.' }); continue; }
    try {
      const { data: order } = await db.from('delivery_orders').select('*, items:delivery_order_items(product_name, quantity)').eq('id', job.delivery_order_id).single();
      if (!order) throw new Error('Pedido não encontrado.');
      const template = resolveTemplate(job.event, settings.whatsapp_templates);
      // "Entregue" não sai: fechar o turno finaliza os pedidos e mandaria mensagem a todos (mesma regra da Sabor da Carne)
      if (!template?.enabled || job.event === 'DELIVERED') { await finish({ status: 'SKIPPED', last_error: 'Mensagem desligada nas configurações.' }); continue; }
      const id = await sendText(job.phone, render(template.text, variables(order, settings.name || 'Sanduba do Del', APP_URL)));
      await finish({ status: 'SENT', sent_at: new Date().toISOString(), last_error: null, provider_message_id: id });
    } catch (err) {
      console.error(`[sanduba-whatsapp] aviso ${job.event}: ${messageOf(err)}`);
      await finish({ status: job.attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING', last_error: messageOf(err).slice(0, 500) });
    }
  }
  return jobs?.length ?? 0;
}

// ---------------------------------------------------------------- robô
async function loadContext(db: Db, phone: string, settings: Record<string, any>, storeInfo: string) {
  const [{ data: shift }, { data: hoursOpen }, { data: products }, { data: categories }, { data: zones }, { data: orders }] = await Promise.all([
    db.from('shifts').select('id').eq('status', 'ABERTO').limit(1).maybeSingle(),
    db.rpc('delivery_hours_open'),
    db.from('products').select('id, name, price, category_id, description, available').eq('active', true).order('display_order').order('name'),
    db.from('categories').select('id, name, display_order').eq('active', true).order('display_order'),
    db.from('delivery_zones').select('name, fee').eq('active', true).order('name'),
    db.from('delivery_orders').select('id, order_number, order_type, notes, status, total, created_at, driver_name, items:delivery_order_items(quantity, product_name)')
      .in('phone', phoneLookupValues(phone)).gte('created_at', new Date(Date.now() - 24 * 3_600_000).toISOString()).order('created_at', { ascending: false }).limit(5),
  ]);
  const order = new Map((categories ?? []).map((c, i) => [c.id as string, i]));
  const nameOf = new Map((categories ?? []).map((c) => [c.id as string, c.name as string]));
  const loyalty = settings.loyalty ?? {};
  return buildSandubaContext({
    name: settings.name || 'Sanduba do Del', address: settings.address || null, phone: settings.phone || null,
    isOpen: hoursOpen === true && !!shift, menuUrl: `${APP_URL}/cardapio`, now: new Date(), storeInfo,
    deliveryEta: settings.delivery_eta || null, pickupEta: settings.pickup_eta || null, minOrder: Number(settings.min_delivery_order) || 0,
    onlinePayment: !!settings.pix_auto_enabled,
    cashback: loyalty.cashback_enabled ? { pct: Number(loyalty.cashback_pct) || 0, days: Number(loyalty.cashback_days) || 15 } : null,
    zones: (zones ?? []).map((z) => ({ name: z.name, fee: Number(z.fee) })),
    sizes: Array.isArray(settings.pizza_sizes) ? settings.pizza_sizes as PizzaSize[] : [],
    products: [...(products ?? [])].sort((a, b) => (order.get(a.category_id) ?? 99) - (order.get(b.category_id) ?? 99)).map((p) => ({
      id: p.id, name: p.name, price: Number(p.price), categoryId: p.category_id, category: nameOf.get(p.category_id) ?? null, description: p.description, exhausted: !p.available,
    })),
  }, (orders ?? []).map((o) => ({ ...o, total: Number(o.total) })) as CustomerOrder[], APP_URL);
}

async function askGemini(context: string, history: StoredMessage[], text: string) {
  const key = Deno.env.get('SANDUBA_GEMINI_API_KEY') || Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY não configurada.');
  const body: any = { ...buildGeminiRequest(context, history, text), systemInstruction: { parts: [{ text: SANDUBA_PROMPT }, { text: context }] } };
  if (!body.contents.length) return { reply: HANDOFF_FALLBACK, handoff: true };
  const models = [...new Set([Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash'])];
  let last = 'sem resposta';
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000),
        });
        const data = await res.json().catch(() => null);
        if (res.ok) return parseGeminiResponse(data);
        last = `Gemini ${res.status}: ${JSON.stringify(data).slice(0, 300)}`;
        // Modelo que não aceita o ajuste de raciocínio: tenta de novo sem ele
        if (res.status === 400 && body.generationConfig?.thinkingConfig) { delete body.generationConfig.thinkingConfig; continue; }
        if (res.status !== 429 && res.status !== 503) break;
      } catch (err) { last = messageOf(err); }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error(last);
}

async function handleMessage(db: Db, payload: unknown) {
  const msg = parseDapiIncoming(payload);
  if (msg.kind === 'ignore') return;
  const now = () => new Date().toISOString();
  const { data: settings } = await db.from('restaurant_settings').select('*').limit(1).maybeSingle();
  const bot = resolveBotSettings(settings?.whatsapp_bot);
  const pause = (reason: string) => db.from('whatsapp_conversations')
    .update({ bot_paused_until: new Date(Date.now() + bot.pause_hours * 3_600_000).toISOString(), pause_reason: reason }).eq('phone', msg.phone);
  const body = msg.text || `[${msg.media}]`;

  if (msg.kind === 'self') {
    if (msg.fromApi) return;
    if (msg.messageId) {
      const [{ data: a }, { data: b }] = await Promise.all([
        db.from('whatsapp_bot_messages').select('id').eq('provider_message_id', msg.messageId).maybeSingle(),
        db.from('whatsapp_outbox').select('id').eq('provider_message_id', msg.messageId).maybeSingle(),
      ]);
      if (a || b) return; // eco do que o sistema enviou
    }
    const { data: echo } = await db.from('whatsapp_bot_messages').select('id').eq('phone', msg.phone).eq('direction', 'BOT').eq('body', msg.text)
      .gte('created_at', new Date(Date.now() - 180_000).toISOString()).limit(1);
    if (echo?.length) return;
    // Alguém da equipe respondeu pelo celular: o robô sai da conversa
    await db.from('whatsapp_conversations').upsert({ phone: msg.phone, last_message_at: now(), last_message_preview: body.slice(0, 120) }, { onConflict: 'phone' });
    await db.from('whatsapp_bot_messages').upsert({ phone: msg.phone, direction: 'HUMAN', body, provider_message_id: msg.messageId }, { onConflict: 'provider_message_id', ignoreDuplicates: true });
    if (bot.pause_on_human) await pause('HUMAN');
    return;
  }

  // Webhook repetido: grava (e responde) uma vez só
  const { data: inserted } = await db.from('whatsapp_bot_messages')
    .upsert({ phone: msg.phone, direction: 'IN', body, provider_message_id: msg.messageId }, { onConflict: 'provider_message_id', ignoreDuplicates: true }).select('id');
  if (msg.messageId && !inserted?.length) return;
  const { data: conversation } = await db.from('whatsapp_conversations').upsert({
    phone: msg.phone, ...(msg.senderName ? { customer_name: msg.senderName } : {}), last_message_at: now(), last_message_preview: body.slice(0, 120),
  }, { onConflict: 'phone' }).select('bot_paused_until').maybeSingle();
  // Fora da lista (ou robô desligado) a conversa aparece no painel, mas ninguém responde sozinho
  if (!isBotAllowedFor(msg.phone, bot)) return;
  if (conversation?.bot_paused_until && new Date(conversation.bot_paused_until).getTime() > Date.now()) return;

  const reply = async (text: string) => {
    const id = await sendText(msg.phone, text);
    await db.from('whatsapp_bot_messages').insert({ phone: msg.phone, direction: 'BOT', body: text, provider_message_id: id });
  };
  const [{ count }, { data: history }] = await Promise.all([
    db.from('whatsapp_bot_messages').select('id', { count: 'exact', head: true }).eq('phone', msg.phone).eq('direction', 'BOT').gte('created_at', new Date(Date.now() - 3_600_000).toISOString()),
    db.from('whatsapp_bot_messages').select('direction, body').eq('phone', msg.phone).gte('created_at', new Date(Date.now() - 24 * 3_600_000).toISOString()).order('created_at', { ascending: false }).limit(16),
  ]);
  if ((count ?? 0) >= MAX_BOT_REPLIES_PER_HOUR) { await pause('LIMIT'); return; }
  if (msg.media) { await reply(MEDIA_REPLY); return; }

  let answer: { reply: string; handoff: boolean };
  try {
    answer = await askGemini(await loadContext(db, msg.phone, settings ?? {}, bot.store_info), ((history ?? []) as StoredMessage[]).reverse(), msg.text);
  } catch (err) {
    await audit(db, 'WHATSAPP_BOT_ERRO', { error: messageOf(err).slice(0, 1000) });
    answer = { reply: HANDOFF_FALLBACK, handoff: false };
  }
  await reply(answer.reply);
  if (answer.handoff) await pause('HANDOFF');
}

async function handleEvent(db: Db, payload: any) {
  const event = String(payload?.event ?? '');
  if (event === 'connection.status') {
    const raw = String(payload?.data?.status ?? '');
    await audit(db, 'WHATSAPP_CONEXAO', { state: STATE[raw] ?? raw, raw, reason: payload?.data?.reason ?? null, provider: 'dapi' });
  } else if (event === 'messages.received' || event === 'messages.sent') {
    await handleMessage(db, payload);
  }
}

// ---------------------------------------------------------------- painel
async function panel(db: Db, req: Request, json: (body: unknown, status?: number) => Response) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: user } = await db.auth.getUser(token);
  if (!user?.user) return json({ error: 'Sessão inválida.' }, 401);
  const { data: caller } = await db.from('profiles').select('role, is_active').eq('id', user.user.id).maybeSingle();
  if (!caller?.is_active || !['MASTER', 'GERENTE'].includes(caller.role)) return json({ error: 'Sem permissão.' }, 403);

  const session = Deno.env.get('SANDUBA_DAPI_SESSION_ID') || null;
  const { action, phone, text } = await req.json().catch(() => ({} as Record<string, unknown>));
  if (!session) {
    const error = 'O WhatsApp do Sanduba ainda não foi ativado: abra o arquivo ATIVAR-WHATSAPP-SANDUBA.bat no computador.';
    return action === 'status' || !action ? json({ connected: false, state: 'error', error, provider: 'dapi', instance: null, number: null, profileName: null }) : json({ error });
  }
  if (action === 'connect') return json(await connectQr());
  if (action === 'logout') { await logoutInstance(); return json({ ok: true }); }
  if (action === 'send') {
    const to = String(phone ?? ''), body = String(text ?? '').trim().slice(0, 4000);
    if (!to || !body) return json({ error: 'Conversa ou mensagem vazia.' }, 400);
    const { data: known } = await db.from('whatsapp_conversations').select('phone').eq('phone', to).maybeSingle();
    if (!known) return json({ error: 'Conversa não encontrada.' }, 404);
    const id = await sendText(to, body);
    await db.from('whatsapp_bot_messages').upsert({ phone: to, direction: 'HUMAN', body, provider_message_id: id }, { onConflict: 'provider_message_id', ignoreDuplicates: true });
    const { data: settings } = await db.from('restaurant_settings').select('whatsapp_bot').limit(1).maybeSingle();
    const bot = resolveBotSettings(settings?.whatsapp_bot);
    await db.from('whatsapp_conversations').update({
      last_message_at: new Date().toISOString(), last_message_preview: body.slice(0, 120),
      ...(bot.pause_on_human ? { bot_paused_until: new Date(Date.now() + bot.pause_hours * 3_600_000).toISOString(), pause_reason: 'HUMAN' } : {}),
    }).eq('phone', to);
    return json({ ok: true });
  }
  const state = await connectionState();
  return json({ provider: 'dapi', instance: session, ...state, ...(state.connected ? await connectedAccount() : { number: null, profileName: null }) });
}

Deno.serve(async (req) => {
  const cors = corsHeadersFor(req);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: true });
  const db = connect();
  const query = new URL(req.url).searchParams;

  if (query.has('token')) {
    const expected = Deno.env.get('SANDUBA_DAPI_WEBHOOK_TOKEN');
    if (!expected || query.get('token') !== expected) return json({ error: 'unauthorized' }, 401);
    const payload = await req.json().catch(() => null);
    // Evento de outra sessão (a da Sabor da Carne, por exemplo) nunca entra aqui
    if (!payload || payload.sessionId !== Deno.env.get('SANDUBA_DAPI_SESSION_ID')) return json({ ignored: 'other_session' });
    // Responde na hora (a D-API reenvia se demorar) e continua em segundo plano
    const work = handleEvent(db, payload).catch((err) => audit(db, 'WHATSAPP_BOT_ERRO', { error: messageOf(err).slice(0, 1000) }));
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work); else await work;
    return json({ ok: true });
  }
  try {
    if (query.get('fila') === '1') return json({ processed: await dispatch(db) });
    return await panel(db, req, json);
  } catch (err) {
    console.error('[sanduba-whatsapp]', messageOf(err));
    return json({ error: messageOf(err) }, 502);
  }
});
