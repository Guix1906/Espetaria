// ============================================================================
// EDGE FUNCTION: sanduba-whatsapp (23/12/2026) — WhatsApp do Sanduba do Del (schema pontox).
// Separada da Sabor da Carne de propósito: outra sessão da D-API, outro número, outro robô.
// Uma função só, com três entradas:
//   ?token=<SANDUBA_DAPI_WEBHOOK_TOKEN>  eventos da D-API (mensagens e conexão) → robô
//   ?fila=1                              envia os avisos de pedido pendentes (chamada pelo banco; só lê a fila)
//   com login (Authorization)            painel: status, test, connect (QR), logout, send, simulate (testar o robô) — só Master/Gerente do Sanduba
// Dois números desde 01/01/2027 (lines.ts): uma sessão da D-API para cada, o mesmo robô e os mesmos textos.
// A resposta sai sempre pelo número em que o cliente escreveu; o `line` (1 ou 2) acompanha a conversa no banco.
// Deploy: supabase functions deploy sanduba-whatsapp --no-verify-jwt (a função confere cada entrada)
// Secrets: SANDUBA_DAPI_API_KEY, SANDUBA_DAPI_SESSION_ID, SANDUBA_DAPI_WEBHOOK_TOKEN,
//          SANDUBA_DAPI_SESSION_ID_2 e SANDUBA_DAPI_API_KEY_2 (segundo número; gravados por supabase/CHAVE-SEGUNDO-NUMERO-SANDUBA.bat),
//          GEMINI_API_KEY (ou SANDUBA_GEMINI_API_KEY), GEMINI_MODEL. Ativação: supabase/ATIVAR-WHATSAPP-SANDUBA.bat
// ============================================================================
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { corsHeadersFor } from '../_shared/cors.ts';
import { connectedAccount, connectionState, connectQr, createSession, dapiWebhookUrl, logoutInstance, restartSession, sendText, setDapiStore, setWebhook } from '../_shared/dapi.ts';
import {
  buildGeminiRequest, HANDOFF_FALLBACK, isBotAllowedFor, MAX_BOT_REPLIES_PER_HOUR,
  parseDapiIncoming, parseGeminiResponse, phoneLookupValues, resolveBotSettings, type StoredMessage,
} from '../whatsapp-bot/logic.ts';
import { buildSandubaContext, deliveryPaused, firstToAnswer, handoffText, itemAnswer, mediaAnswer, menuList, menuTopic, orderMention, type PizzaSize, SANDUBA_PROMPT, sandubaClosedText, type SandubaOrder, type SandubaStore, withoutMediaLabel } from './logic.ts';
import { healthOf, isStoreNumber, type Line, lineOfSession, lineParam, type LineRow, LINES, pickLine, secondNumberProblem, sessionsFrom } from './lines.ts';
import { isGreetingOnly, noticeSkipReason, renderSanduba, SANDUBA_TEMPLATES, sandubaVariables, welcomeText } from './messages.ts';

setDapiStore({ prefix: 'SANDUBA_', webhook: 'sanduba-whatsapp' });

const APP_URL = 'https://sandubadodel.pontopdv.tech';
const MENU_URL = `${APP_URL}/cardapio`;
const MAX_ATTEMPTS = 5;
const DAY_MS = 24 * 3_600_000;
/** Sem resposta neste tempo, outro modelo entra na corrida. */
const MODEL_HEDGE_MS = 1_800;
const MODEL_TIMEOUT_MS = 9_000;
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

// ---------------------------------------------------------------- os dois números
const sessions = () => sessionsFrom((name) => Deno.env.get(name));
const sessionOf = (line: Line) => {
  const session = sessions()[line];
  if (!session) throw new Error('Este número ainda não foi ativado na D-API.');
  return session;
};
type SavedLine = LineRow & { profile_name: string | null; note: string | null };
const loadLines = async (db: Db): Promise<SavedLine[]> => ((await db.from('whatsapp_lines').select('line, number, profile_name, in_use, note')).data ?? []) as SavedLine[];

/**
 * Guarda o número que leu o QR Code. O segundo não pode ser o mesmo celular do principal (o cliente receberia
 * tudo em dobro) nem o da outra loja: nesses casos ele sai na hora. O principal nunca é desligado por aqui.
 */
async function saveAccount(db: Db, line: Line, account: { number: string | null; profileName: string | null }, rows: SavedLine[]): Promise<string | null> {
  if (!account.number) return null;
  const saved = rows.find((row) => row.line === line);
  if (saved?.in_use && saved.number === account.number && saved.profile_name === account.profileName) return null;
  if (line === 2) {
    // deno-lint-ignore no-explicit-any
    const { data: other } = await (db as any).schema('public').from('restaurant_settings').select('phone').limit(1).maybeSingle();
    const note = secondNumberProblem(account.number, rows, other?.phone ?? null);
    if (note) {
      await logoutInstance(sessionOf(2));
      await db.from('whatsapp_lines').update({ number: null, profile_name: null, in_use: false, note, updated_at: new Date().toISOString() }).eq('line', 2);
      return note;
    }
  }
  await db.from('whatsapp_lines').upsert({ line, number: account.number, profile_name: account.profileName, in_use: true, note: null, updated_at: new Date().toISOString() });
  return null;
}

// ---------------------------------------------------------------- avisos de pedido
async function dispatch(db: Db) {
  const { data: settings } = await db.from('restaurant_settings').select('name, whatsapp_templates, whatsapp_auto_enabled').limit(1).maybeSingle();
  // Desligado no painel: a fila espera (e o que ficar velho não é enviado depois)
  if (!settings?.whatsapp_auto_enabled || !Deno.env.get('SANDUBA_DAPI_SESSION_ID')) return 0;
  const { data: jobs, error } = await db.rpc('claim_whatsapp_messages', { p_limit: 20 });
  if (error) throw new Error(error.message);
  type Job = { id: string; delivery_order_id: string; event: keyof typeof SANDUBA_TEMPLATES; phone: string; attempts: number; created_at: string; line: Line | null };
  // Situação de cada número, perguntada uma vez só por rodada
  const asked = new Map<Line, ReturnType<typeof connectionState>>();
  const health = async (line: Line) => {
    const session = sessions()[line];
    if (!session) return 'down' as const;
    if (!asked.has(line)) asked.set(line, connectionState(session));
    return healthOf(await asked.get(line)!);
  };
  for (const job of ((jobs ?? []) as Job[]).sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const finish = (patch: Record<string, unknown>) => db.from('whatsapp_outbox').update(patch).eq('id', job.id);
    try {
      const { data: order } = await db.from('delivery_orders').select('*, items:delivery_order_items(product_name, quantity)').eq('id', job.delivery_order_id).single();
      if (!order) throw new Error('Pedido não encontrado.');
      if (job.event === 'CANCELLED') {
        const { data: refund } = await db.from('online_refunds').select('status').eq('order_id', job.delivery_order_id).maybeSingle();
        order.refunding = refund?.status === 'PENDING' || refund?.status === 'DONE';
      }
      const skip = noticeSkipReason(job.event, order.status, Date.now() - new Date(job.created_at).getTime());
      if (skip) { await finish({ status: 'SKIPPED', last_error: skip }); continue; }
      const base = SANDUBA_TEMPLATES[job.event];
      const custom = settings.whatsapp_templates?.[job.event];
      // "Entregue" não sai: fechar o turno finaliza os pedidos e mandaria mensagem a todos
      if (!base || job.event === 'DELIVERED' || !(custom?.enabled ?? base.enabled)) { await finish({ status: 'SKIPPED', last_error: 'Mensagem desligada nas configurações.' }); continue; }
      // Sai pelo número com que o cliente falou por último; nova tentativa continua no mesmo número da primeira
      const { data: last } = job.line ? { data: null } : await db.from('whatsapp_bot_messages').select('line').in('phone', phoneLookupValues(job.phone)).eq('direction', 'IN').order('created_at', { ascending: false }).limit(1).maybeSingle();
      const line = await pickLine(job.line ?? (last?.line as Line | undefined) ?? null, health);
      await finish({ line });
      const id = await sendText(job.phone, renderSanduba(custom?.text?.trim() ? custom.text : base.text, sandubaVariables(order, settings.name || 'Sanduba do Del', APP_URL)), sessionOf(line));
      await finish({ status: 'SENT', sent_at: new Date().toISOString(), last_error: null, provider_message_id: id });
    } catch (err) {
      console.error(`[sanduba-whatsapp] aviso ${job.event}: ${messageOf(err)}`);
      await finish({ status: job.attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING', last_error: messageOf(err).slice(0, 500) });
    }
  }
  return jobs?.length ?? 0;
}

// ---------------------------------------------------------------- robô
const ORDER_FIELDS = 'id, order_number, order_type, notes, status, total, created_at, paid_at, driver_name, items:delivery_order_items(quantity, product_name)';
function loadData(db: Db, phone: string, text = '') {
  const mention = orderMention(text);
  const local = phone.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return Promise.all([
    db.from('shifts').select('id').eq('status', 'ABERTO').limit(1).maybeSingle(),
    db.rpc('delivery_hours_open'),
    db.from('products').select('id, name, price, category_id, description, available').eq('active', true).order('display_order').order('name'),
    db.from('categories').select('id, name, display_order').eq('active', true).order('display_order'),
    db.from('delivery_zones').select('name, fee').eq('active', true).order('name'),
    db.from('delivery_orders').select(ORDER_FIELDS)
      .in('phone', phoneLookupValues(phone)).gte('created_at', new Date(Date.now() - 24 * 3_600_000).toISOString()).order('created_at', { ascending: false }).limit(5),
    db.rpc('get_menu_top_products'),
    db.rpc('cashback_state', { p_phone: local }),
    // Pergunta vinda de outro número: só com o número do pedido E o nome iguais aos do pedido
    mention ? db.from('delivery_orders').select(ORDER_FIELDS).eq('order_number', mention.number).eq('customer_name', mention.name).gte('created_at', new Date(Date.now() - DAY_MS).toISOString()).limit(1) : Promise.resolve({ data: [] }),
  ]);
}

async function loadContext(data: ReturnType<typeof loadData>, settings: Record<string, any>, storeInfo: string) {
  const [{ data: shift }, { data: hoursOpen }, { data: products }, { data: categories }, { data: zones }, { data: orders }, { data: top }, { data: cashback }, { data: mentioned }] = await data;
  const order = new Map((categories ?? []).map((c, i) => [c.id as string, i]));
  const nameOf = new Map((categories ?? []).map((c) => [c.id as string, c.name as string]));
  const loyalty = settings.loyalty ?? {};
  const now = new Date();
  const isOpen = hoursOpen === true && !!shift;
  const paused = deliveryPaused(now, settings.delivery_cutoff_time, settings.updated_at);
  const all = [...(orders ?? []), ...(mentioned ?? []).filter((m) => !(orders ?? []).some((o) => o.id === m.id))];
  const recent = all.map((o) => ({ ...o, total: Number(o.total) })) as SandubaOrder[];
  const store: SandubaStore = {
    name: settings.name || 'Sanduba do Del', address: settings.address || null, phone: settings.phone || null,
    isOpen, menuUrl: MENU_URL, now, storeInfo, deliveryPaused: paused,
    deliveryEta: settings.delivery_eta || null, pickupEta: settings.pickup_eta || null, minOrder: Number(settings.min_delivery_order) || 0,
    onlinePayment: !!settings.pix_auto_enabled,
    cashback: loyalty.cashback_enabled ? { pct: Number(loyalty.cashback_pct) || 0, days: Number(loyalty.cashback_days) || 15, balance: Number((cashback as { balance?: number } | null)?.balance) || 0 } : null,
    zones: (zones ?? []).map((z) => ({ name: z.name, fee: Number(z.fee) })),
    loyalty: loyalty.enabled ? { rewards: loyalty.rewards ?? [], returning_rewards: loyalty.returning_rewards ?? [], double_weekdays: loyalty.double_weekdays ?? [] } : null,
    extras: settings.menu_extras?.items && settings.menu_extras?.products ? settings.menu_extras : null, top: (top ?? []) as string[],
    sizes: Array.isArray(settings.pizza_sizes) ? settings.pizza_sizes as PizzaSize[] : [],
    products: [...(products ?? [])].sort((a, b) => (order.get(a.category_id) ?? 99) - (order.get(b.category_id) ?? 99)).map((p) => ({
      id: p.id, name: p.name, price: Number(p.price), categoryId: p.category_id, category: nameOf.get(p.category_id) ?? null, description: p.description, exhausted: !p.available,
    })),
  };
  return { store, text: buildSandubaContext(store, recent, APP_URL), orders: recent, paused, closedText: isOpen ? null : sandubaClosedText(now) };
}

async function askGemini(context: string, history: StoredMessage[], text: string) {
  const key = Deno.env.get('SANDUBA_GEMINI_API_KEY') || Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY não configurada.');
  const request = buildGeminiRequest(context, history, text);
  const body: any = {
    ...request, systemInstruction: { parts: [{ text: SANDUBA_PROMPT }, { text: context }] },
  };
  if (!body.contents.length) return { reply: HANDOFF_FALLBACK, handoff: true, trace: [] as string[] };
  // Medido em 29/12: o flash-lite responde em 1 a 3 s com pouco raciocínio (4 a 7 s com mais); o gemini-3.5-flash costuma travar, fica por último
  const chain = [...new Set([Deno.env.get('SANDUBA_GEMINI_MODEL') || Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash'])];
  // Pico de uso no Google costuma durar 1 ou 2 segundos: os rápidos tentam duas vezes antes do último recurso
  const models = [...chain.slice(0, 2), ...chain];
  const trace: string[] = [];
  const ask = async (model: string) => {
    for (const thinking of [true, false]) {
      const started = Date.now();
      const note = (result: string) => trace.push(`${model} ${((Date.now() - started) / 1000).toFixed(1)}s ${result}`);
      const { thinkingConfig, ...plain } = body.generationConfig;
      let res: Response, data: any;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(thinking ? body : { ...body, generationConfig: plain }), signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
        });
        data = await res.json().catch(() => null);
      } catch (err) { note(messageOf(err)); throw err; }
      note(res.ok ? 'ok' : `${res.status}: ${String(data?.error?.message ?? '').slice(0, 160)}`);
      if (res.ok) return parseGeminiResponse(data);
      // Modelo que não aceita o ajuste de raciocínio: tenta de novo sem ele
      if (!(res.status === 400 && thinkingConfig && thinking)) break;
    }
    throw new Error('falhou');
  };
  try {
    const answer = await firstToAnswer(models.map((model) => () => ask(model)), MODEL_HEDGE_MS);
    console.log(`[ia] ${trace.join(' | ')}`);
    return { ...answer, trace };
  } catch { throw new Error(trace.join(' | ')); }
}

/** O que o robô responde (0, 1 ou 2 mensagens). Serve ao WhatsApp e ao "Testar o robô" do painel. */
async function think(db: Db, settings: Record<string, any>, storeInfo: string, input: { phone: string; text: string; media: string | null; name: string | null; history: StoredMessage[] }, sendWelcome?: (text: string) => Promise<void>, data = loadData(db, input.phone, input.text)) {
  const ctx = await loadContext(data, settings, storeInfo);
  const replies: string[] = [];
  // No WhatsApp as boas-vindas saem na hora; se veio pergunta junto, a IA responde em seguida
  let greeted = false;
  const recentOrder = ctx.orders.some((o) => Date.now() - new Date(o.created_at).getTime() < 6 * 3_600_000);
  // Primeira resposta da conversa: boas-vindas com o link (quem está com pedido em andamento vai direto ao assunto)
  if (!recentOrder && !input.history.some((m) => m.direction !== 'IN') && input.media !== 'sticker') {
    const welcome = welcomeText({ store: settings.name || 'Sanduba do Del', menuUrl: MENU_URL, name: input.name, closedText: ctx.closedText, deliveryPaused: ctx.paused });
    if (sendWelcome) { greeted = true; await sendWelcome(welcome); } else replies.push(welcome);
  }
  if (input.media) {
    const answer = mediaAnswer(input.media, ctx.closedText);
    return { replies: answer ? [...replies, answer.reply] : replies, handoff: !!answer?.handoff, error: null, trace: [] as string[] };
  }
  if ((greeted || replies.length) && isGreetingOnly(input.text)) return { replies, handoff: false, error: null, trace: [] as string[] };
  // Pediu um tipo inteiro ("quais as pizzas?"): lista completa do cadastro, na hora
  const topic = menuTopic(input.text);
  const list = topic && menuList(topic, ctx.store);
  if (list) return { replies: [...replies, list], handoff: false, error: null, trace: [] as string[] };
  try {
    const answer = await askGemini(ctx.text, input.history, input.text);
    const reply = answer.reply === HANDOFF_FALLBACK ? handoffText(ctx.closedText) : answer.reply;
    return { replies: [...replies, reply], handoff: answer.handoff, error: null, trace: answer.trace };
  } catch (err) {
    // IA fora do ar: chama a equipe uma vez, sem repetir a mesma frase a cada mensagem do cliente
    const item = itemAnswer(input.text, ctx.store);
    const reply = item ?? handoffText(ctx.closedText);
    const last = [...input.history].reverse().find((m) => m.direction !== 'IN');
    return { replies: last?.body === reply ? replies : [...replies, reply], handoff: false, error: messageOf(err).slice(0, 1000), trace: [] as string[] };
  }
}

async function handleMessage(db: Db, payload: unknown, line: Line) {
  const msg = parseDapiIncoming(withoutMediaLabel(payload));
  if (msg.kind === 'ignore') return;
  const arrived = Date.now();
  const now = () => new Date().toISOString();
  const data = msg.kind === 'customer' ? loadData(db, msg.phone, msg.text) : null;
  data?.catch(() => undefined);
  const session = sessionOf(line);
  const [{ data: settings }, saved] = await Promise.all([db.from('restaurant_settings').select('*').limit(1).maybeSingle(), loadLines(db)]);
  let rows = saved;
  // Número recém-ligado: descobre qual é antes de atender
  if (!rows.find((row) => row.line === line)?.number) {
    if (await saveAccount(db, line, await connectedAccount(session), rows)) return;
    rows = await loadLines(db);
  }
  // Um número da loja falando com o outro: não vira conversa (seria robô respondendo robô)
  if (isStoreNumber(msg.phone, rows)) return;
  const bot = resolveBotSettings(settings?.whatsapp_bot);
  const pause = (reason: string) => db.from('whatsapp_conversations')
    .update({ bot_paused_until: new Date(Date.now() + bot.pause_hours * 3_600_000).toISOString(), pause_reason: reason }).eq('line', line).eq('phone', msg.phone);
  const body = msg.text || `[${msg.media}]`;

  if (msg.kind === 'self') {
    if (msg.fromApi) return;
    if (msg.messageId) {
      const [{ data: a }, { data: b }] = await Promise.all([
        db.from('whatsapp_bot_messages').select('id').eq('line', line).eq('provider_message_id', msg.messageId).maybeSingle(),
        db.from('whatsapp_outbox').select('id').eq('provider_message_id', msg.messageId).maybeSingle(),
      ]);
      if (a || b) return; // eco do que o sistema enviou
    }
    const { data: echo } = await db.from('whatsapp_bot_messages').select('id').eq('line', line).eq('phone', msg.phone).eq('direction', 'BOT').eq('body', msg.text)
      .gte('created_at', new Date(Date.now() - 180_000).toISOString()).limit(1);
    if (echo?.length) return;
    // Alguém da equipe respondeu pelo celular: o robô sai da conversa
    await db.from('whatsapp_conversations').upsert({ line, phone: msg.phone, last_message_at: now(), last_message_preview: body.slice(0, 120) }, { onConflict: 'line,phone' });
    await db.from('whatsapp_bot_messages').upsert({ line, phone: msg.phone, direction: 'HUMAN', body, provider_message_id: msg.messageId }, { onConflict: 'line,provider_message_id', ignoreDuplicates: true });
    if (bot.pause_on_human) await pause('HUMAN');
    return;
  }

  // Webhook repetido: grava (e responde) uma vez só
  const { data: inserted } = await db.from('whatsapp_bot_messages')
    .upsert({ line, phone: msg.phone, direction: 'IN', body, provider_message_id: msg.messageId }, { onConflict: 'line,provider_message_id', ignoreDuplicates: true }).select('id, created_at');
  if (msg.messageId && !inserted?.length) return;
  const received = inserted?.[0]?.created_at ?? now();
  const [{ data: conversation }, { count }, { data: past }] = await Promise.all([
    db.from('whatsapp_conversations').upsert({
      line, phone: msg.phone, ...(msg.senderName ? { customer_name: msg.senderName } : {}), last_message_at: now(), last_message_preview: body.slice(0, 120),
    }, { onConflict: 'line,phone' }).select('bot_paused_until').maybeSingle(),
    db.from('whatsapp_bot_messages').select('id', { count: 'exact', head: true }).eq('line', line).eq('phone', msg.phone).eq('direction', 'BOT').gte('created_at', new Date(Date.now() - 3_600_000).toISOString()),
    db.from('whatsapp_bot_messages').select('direction, body').eq('line', line).eq('phone', msg.phone).gte('created_at', new Date(Date.now() - DAY_MS).toISOString()).order('created_at', { ascending: false }).limit(30),
  ]);
  // Fora da lista (ou robô desligado) a conversa aparece no painel, mas ninguém responde sozinho
  if (!isBotAllowedFor(msg.phone, bot)) return;
  if (conversation?.bot_paused_until && new Date(conversation.bot_paused_until).getTime() > Date.now()) return;
  if ((count ?? 0) >= MAX_BOT_REPLIES_PER_HOUR) { await pause('LIMIT'); return; }

  const history = ((past ?? []) as StoredMessage[]).reverse();
  // Mandou só "oi" depois de uma pergunta ainda sem resposta? Vale tudo o que ele escreveu desde a última resposta
  const lastReply = history.map((m) => m.direction !== 'IN').lastIndexOf(true);
  const pending = history.slice(lastReply + 1).map((m) => m.body).join('\n') || msg.text;
  const send = async (text: string) => {
    const id = await sendText(msg.phone, text, session);
    await db.from('whatsapp_bot_messages').insert({ line, phone: msg.phone, direction: 'BOT', body: text, provider_message_id: id });
  };
  const answer = await think(db, settings ?? {}, bot.store_info, { phone: msg.phone, text: msg.media ? '' : pending, media: msg.media, name: msg.senderName, history }, async (text) => {
    // Duas mensagens quase juntas: só a primeira que gravar esta marca manda as boas-vindas
    const mark = `boas-vindas:${msg.phone}:${new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10)}`;
    const { data: mine } = await db.from('whatsapp_bot_messages').upsert({ line, phone: msg.phone, direction: 'BOT', body: text, provider_message_id: mark }, { onConflict: 'line,provider_message_id', ignoreDuplicates: true }).select('id');
    if (!mine?.length) return;
    try { await sendText(msg.phone, text, session); } catch (err) { await db.from('whatsapp_bot_messages').delete().eq('line', line).eq('provider_message_id', mark); throw err; }
    console.log(`[tempo] boas-vindas ${Date.now() - arrived} ms`);
  }, data ?? undefined);
  // Enquanto a IA pensava, o cliente escreveu de novo (a próxima resposta junta tudo) ou alguém da equipe assumiu a conversa
  const [{ data: late }, { data: current }] = await Promise.all([
    db.from('whatsapp_bot_messages').select('id').eq('line', line).eq('phone', msg.phone).eq('direction', 'IN').gt('created_at', received).limit(1),
    db.from('whatsapp_conversations').select('bot_paused_until').eq('line', line).eq('phone', msg.phone).maybeSingle(),
  ]);
  if (late?.length || (current?.bot_paused_until && new Date(current.bot_paused_until).getTime() > Date.now())) return;
  if (answer.error) await audit(db, 'WHATSAPP_BOT_ERRO', { error: answer.error, line });
  for (const text of answer.replies) await send(text);
  if (answer.replies.length) console.log(`[tempo] resposta ${Date.now() - arrived} ms`);
  if (answer.handoff) await pause('HANDOFF');
  // Faxina ocasional: conversa guardada por 30 dias
  if (Math.random() < 0.02) await db.from('whatsapp_bot_messages').delete().lt('created_at', new Date(Date.now() - 30 * DAY_MS).toISOString());
}
/** Liga o recebimento das mensagens do número neste sistema. */
async function listenHere(line: Line) {
  const result = await setWebhook(dapiWebhookUrl(), sessionOf(line));
  console.log(`[sanduba-whatsapp] recebimento do número ${line} religado: ${result.config}`);
  if (result.config >= 300) throw new Error(`A D-API não aceitou ligar o recebimento das mensagens (código ${result.config}).`);
}
/** Conectado, mas sem mandar as mensagens para cá: liga sozinho, no máximo uma vez a cada 5 minutos. */
async function healListening(db: Db, line: Line) {
  const action = `WHATSAPP_RECEBIMENTO_RELIGADO_${line}`;
  const { data: recent } = await db.from('audit_logs').select('id').eq('action', action).gte('created_at', new Date(Date.now() - 5 * 60_000).toISOString()).limit(1);
  if (recent?.length) return;
  await audit(db, action, { session: sessionOf(line) });
  await listenHere(line).catch((err) => console.error(`[sanduba-whatsapp] ${messageOf(err)}`));
}
async function handleEvent(db: Db, payload: any, line: Line) {
  const event = String(payload?.event ?? '');
  if (event === 'connection.status') {
    const raw = String(payload?.data?.status ?? '');
    await audit(db, 'WHATSAPP_CONEXAO', { state: STATE[raw] ?? raw, raw, reason: payload?.data?.reason ?? null, provider: 'dapi', line });
    if (raw === 'connected') await saveAccount(db, line, await connectedAccount(sessionOf(line)), await loadLines(db));
  } else if (event === 'messages.received' || event === 'messages.sent') {
    await handleMessage(db, payload, line);
  }
}

// ---------------------------------------------------------------- painel
async function panel(db: Db, req: Request, json: (body: unknown, status?: number) => Response) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: user } = await db.auth.getUser(token);
  if (!user?.user) return json({ error: 'Sessão inválida.' }, 401);
  const { data: caller } = await db.from('profiles').select('role, is_active').eq('id', user.user.id).maybeSingle();
  if (!caller?.is_active || !['MASTER', 'GERENTE'].includes(caller.role)) return json({ error: 'Sem permissão.' }, 403);

  const { action, phone, text, history: past, line: asked, create } = await req.json().catch(() => ({} as Record<string, unknown>));
  // Testar o robô pelo painel: responde de verdade, mas não grava nem envia nada. Funciona antes de ligar o WhatsApp
  if (action === 'simulate') {
    const question = String(text ?? '').trim().slice(0, 1000);
    if (!question) return json({ error: 'Escreva uma mensagem.' }, 400);
    const { data: settings } = await db.from('restaurant_settings').select('*').limit(1).maybeSingle();
    const history = (Array.isArray(past) ? past : []).slice(-20).map((m) => ({ direction: m?.direction === 'BOT' ? 'BOT' : 'IN', body: String(m?.body ?? '').slice(0, 2000) })) as StoredMessage[];
    return json(await think(db, settings ?? {}, resolveBotSettings(settings?.whatsapp_bot).store_info, { phone: '', text: question, media: null, name: null, history: [...history, { direction: 'IN', body: question }] }));
  }
  if (!sessions()[1]) {
    const error = 'O WhatsApp do Sanduba ainda não foi ativado: abra o arquivo ATIVAR-WHATSAPP-SANDUBA.bat no computador.';
    return action === 'status' || !action ? json({ connected: false, state: 'error', error, provider: 'dapi', instance: null, number: null, profileName: null, lines: [] }) : json({ error });
  }
  const line = lineParam(asked);
  if (!line) return json({ error: 'Número inválido.' }, 400);
  if (action === 'connect') {
    const session = sessionOf(line);
    // Segunda conexão ainda não existe na D-API: cada conexão é cobrada, então só abre com o ok dado na tela
    if (line === 2 && (await connectionState(session)).state === 'none') {
      if (create !== true) return json({ qr: null, pairingCode: null, missing: true });
      if (caller.role !== 'MASTER') return json({ error: 'Só o dono (Master) pode abrir a segunda conexão.' });
      try { await createSession(session); } catch (err) {
        console.error(`[sanduba-whatsapp] abrir segunda conexão: ${messageOf(err)}`);
        // A D-API tem chave da conta e chave de um número só: a de um número não abre outro
        if (/^D-API 40[13]/.test(messageOf(err))) return json({ error: 'A chave da D-API guardada no sistema só vale para o número principal e não consegue abrir outro. Nada foi cobrado.' });
        throw err;
      }
      await audit(db, 'WHATSAPP_SEGUNDO_NUMERO_CRIADO', { session, by: user.user.id });
    }
    if (line === 2) await db.from('whatsapp_lines').update({ note: null }).eq('line', 2).not('note', 'is', null);
    // 404 = o código ainda está sendo gerado
    const ask = () => connectQr(session).catch((err) => { if (/^D-API 404/.test(messageOf(err))) return { qr: null, pairingCode: null }; throw err; });
    let code = await ask();
    if (code.qr || code.pairingCode) return json(code);
    // Sem código valendo (a D-API guardou o de antes): reinicia a conexão, uma vez por minuto e nunca com o celular ligado
    const { data: recent } = await db.from('audit_logs').select('id').eq('action', `WHATSAPP_QR_REINICIADO_${line}`).gte('created_at', new Date(Date.now() - 60_000).toISOString()).limit(1);
    if (!recent?.length) {
      const state = await connectionState(session);
      if (state.connected || state.state === 'error') return json(code);
      await audit(db, `WHATSAPP_QR_REINICIADO_${line}`, { session, by: user.user.id });
      await restartSession(session).catch((err) => console.error(`[sanduba-whatsapp] reiniciar conexão ${line}: ${messageOf(err)}`));
    }
    for (let i = 0; i < 4 && !code.qr && !code.pairingCode; i++) {
      await new Promise((done) => setTimeout(done, 2500));
      code = await ask();
    }
    return json(code);
  }
  if (action === 'logout') {
    await logoutInstance(sessionOf(line));
    await db.from('whatsapp_lines').update({ number: null, profile_name: null, in_use: false, updated_at: new Date().toISOString() }).eq('line', line);
    return json({ ok: true });
  }
  // "Testar": celular conectado e mensagens chegando a este sistema (conserta o endereço se alguém tiver trocado)
  if (action === 'test') {
    const session = sessionOf(line);
    const state = await connectionState(session);
    if (!state.connected) return json({ connected: false, repaired: false });
    const ours = (await connectedAccount(session)).listening === true;
    if (!ours) await listenHere(line);
    return json({ connected: true, repaired: !ours });
  }
  if (action === 'send') {
    const to = String(phone ?? ''), body = String(text ?? '').trim().slice(0, 4000);
    if (!to || !body) return json({ error: 'Conversa ou mensagem vazia.' }, 400);
    const { data: known } = await db.from('whatsapp_conversations').select('phone').eq('line', line).eq('phone', to).maybeSingle();
    if (!known) return json({ error: 'Conversa não encontrada.' }, 404);
    const id = await sendText(to, body, sessionOf(line));
    await db.from('whatsapp_bot_messages').upsert({ line, phone: to, direction: 'HUMAN', body, provider_message_id: id }, { onConflict: 'line,provider_message_id', ignoreDuplicates: true });
    const { data: settings } = await db.from('restaurant_settings').select('whatsapp_bot').limit(1).maybeSingle();
    const bot = resolveBotSettings(settings?.whatsapp_bot);
    await db.from('whatsapp_conversations').update({
      last_message_at: new Date().toISOString(), last_message_preview: body.slice(0, 120),
      ...(bot.pause_on_human ? { bot_paused_until: new Date(Date.now() + bot.pause_hours * 3_600_000).toISOString(), pause_reason: 'HUMAN' } : {}),
    }).eq('line', line).eq('phone', to);
    return json({ ok: true });
  }
  // Um número com problema não esconde o outro: cada um é perguntado à parte
  const rows = await loadLines(db);
  const states = await Promise.all(LINES.map(async (n) => {
    const session = sessions()[n];
    const row = rows.find((r) => r.line === n);
    const base = { line: n, provider: 'dapi', instance: session, number: row?.number ?? null, profileName: null as string | null, in_use: !!row?.in_use, note: row?.note ?? null };
    if (!session) return { ...base, connected: false, state: 'none' };
    const state = await connectionState(session);
    if (!state.connected) return { ...base, ...state };
    const { listening, ...account } = await connectedAccount(session);
    const note = await saveAccount(db, n, account, rows);
    if (note) return { ...base, connected: false, state: 'close', number: null, note };
    if (listening === false) await healListening(db, n);
    return { ...base, ...state, ...account, in_use: true, note: null };
  }));
  // Os campos soltos são do número principal (site antigo ainda aberto)
  return json({ ...states[0], lines: states });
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
    const line = payload ? lineOfSession(payload.sessionId, sessions()) : null;
    if (!line) return json({ ignored: 'other_session' });
    // Responde na hora (a D-API reenvia se demorar) e continua em segundo plano
    const work = handleEvent(db, payload, line).catch((err) => audit(db, 'WHATSAPP_BOT_ERRO', { error: messageOf(err).slice(0, 1000), line }));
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
