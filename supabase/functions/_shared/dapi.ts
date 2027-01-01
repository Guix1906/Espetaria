// ============================================================================
// Módulo da D-API (https://docs.d-api.cloud) — só roda nas Edge Functions.
// Substitui a Evolution API desde 10/11/2026 (WHATSAPP_PROVIDER=dapi).
//
// Secrets: DAPI_API_KEY (chave do painel D-API), DAPI_SESSION_ID (id da sessão),
//          DAPI_WEBHOOK_TOKEN (senha na URL do webhook whatsapp-dapi-webhook)
// Autenticação: header "Authorization: <API_KEY>" (sem "Bearer").
// ============================================================================
import { normalizePhone } from './evolution.ts';

const BASE = 'https://api.d-api.cloud/api/v1';

/** De qual loja é a conexão: começo do nome dos secrets e função que recebe os eventos. Padrão = Sabor da Carne. */
let store = { prefix: '', webhook: 'whatsapp-dapi-webhook' };
export function setDapiStore(next: { prefix: string; webhook: string }) { store = next; }
const secret = (name: string) => Deno.env.get(`${store.prefix}${name}`) || '';

/** Sem informar a sessão, vale a dos secrets. O Sanduba tem dois números e diz em qual está falando. */
function config(session = secret('DAPI_SESSION_ID')) {
  // A chave da D-API pode valer para um número só: o segundo usa a dele, se houver; senão, a mesma do principal
  const key = (session && session === secret('DAPI_SESSION_ID_2') && secret('DAPI_API_KEY_2')) || secret('DAPI_API_KEY');
  if (!key || !session) throw new Error(`D-API não configurada (${store.prefix}DAPI_API_KEY, ${store.prefix}DAPI_SESSION_ID).`);
  return { key, session, sid: encodeURIComponent(session) };
}

// deno-lint-ignore no-explicit-any
async function call(sessionId: string | undefined, path: string, init: RequestInit = {}, timeout = 15000): Promise<{ ok: boolean; status: number; body: any }> {
  const { key } = config(sessionId);
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: key, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeout),
  });
  const body = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body };
}

const fail = (status: number, body: unknown) => new Error(`D-API ${status}: ${JSON.stringify(body).slice(0, 300)}`);

/** URL do nosso webhook (com a senha). */
export function dapiWebhookUrl(): string {
  const token = secret('DAPI_WEBHOOK_TOKEN');
  return `${Deno.env.get('SUPABASE_URL')}/functions/v1/${store.webhook}?token=${encodeURIComponent(token)}`;
}

/** Status da sessão, em qualquer um dos formatos que a D-API devolve. */
// deno-lint-ignore no-explicit-any
export function dapiStatusOf(body: any): string {
  const s = body?.status ?? body?.session?.status ?? body?.data?.status ?? body?.connectionStatus ?? body?.state ?? '';
  return String(s).toLowerCase();
}

export const isDapiConnected = (status: string) => ['connected', 'open', 'online', 'working', 'ready'].includes(status.toLowerCase());

/** Envia texto. Devolve o id da mensagem; lança erro se a D-API recusar. */
export async function sendText(phone: string, text: string, sessionId?: string): Promise<string | null> {
  const { session } = config(sessionId);
  const to = normalizePhone(phone);
  if (to.length < 12) throw new Error(`Telefone inválido: ${phone}`);
  const r = await call(sessionId, '/messages/send/text', { method: 'POST', body: JSON.stringify({ sessionId: session, to, text }) });
  if (!r.ok || r.body?.success === false) throw fail(r.status, r.body);
  const id = r.body?.id ?? r.body?.messageId ?? r.body?.data?.id ?? r.body?.data?.messageId ?? r.body?.key?.id ?? null;
  return id ? String(id) : null;
}

/** A sessão está na lista da conta? null = não deu para saber (a chave não lista, ou a D-API falhou). */
async function sessionListed(sessionId: string): Promise<boolean | null> {
  const r = await call(sessionId, '/sessions', {}, 10000);
  const list = Array.isArray(r.body) ? r.body : r.body?.sessions ?? r.body?.data ?? r.body?.items;
  console.log(`[d-api] sessão não encontrada; lista da conta: ${r.status}, ${Array.isArray(list) ? list.length : 'sem lista'}`);
  if (!r.ok || !Array.isArray(list)) return null;
  // deno-lint-ignore no-explicit-any
  return list.some((s: any) => [s?.sessionId, s?.session_id, s?.id].includes(sessionId));
}

/** Estado da conexão. "open" quando conectado (mesmo nome da Evolution, o painel já entende). Nunca lança erro. */
export async function connectionState(sessionId?: string): Promise<{ connected: boolean; state: string; error?: string }> {
  try {
    const { sid } = config(sessionId);
    let r = await call(sessionId, `/sessions/${sid}`, {}, 10000);
    // Sessão que ainda não foi criada: o manual diz 404, mas a D-API responde 401 (medido em 01/01/2027)
    if (sessionId && (r.status === 404 || ([401, 403].includes(r.status) && await sessionListed(sessionId) === false))) return { connected: false, state: 'none' };
    let status = r.ok ? dapiStatusOf(r.body) : '';
    if (!status) {
      r = await call(sessionId, `/sessions/${sid}/qr`, {}, 10000);
      status = r.ok ? dapiStatusOf(r.body) : '';
    }
    if (!r.ok && !status) return { connected: false, state: 'error', error: `D-API ${r.status}` };
    const connected = isDapiConnected(status);
    return { connected, state: connected ? 'open' : (status === 'connecting' || status === 'qrcode' ? 'connecting' : status === '' ? 'unknown' : 'close') };
  } catch (err) {
    return { connected: false, state: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * As mensagens desta sessão vêm para a nossa função? Vale a configuração de eventos; o campo webhookUrl solto é antigo
 * e a D-API não o usa no envio. Sessão ligada direto no painel da D-API nasce sem isso e o robô fica surdo.
 */
// deno-lint-ignore no-explicit-any
function listens(session: any): boolean {
  const key = ['webhookConfig', 'webhook_config'].find((k) => session && k in session);
  return JSON.stringify((key ? session[key] : session) ?? '').includes(`/${store.webhook}`);
}

/** Número e nome ligados à sessão, e se as mensagens chegam aqui (null = não deu para saber). Nunca lança erro. */
export async function connectedAccount(sessionId?: string): Promise<{ number: string | null; profileName: string | null; listening?: boolean | null }> {
  try {
    const { sid } = config(sessionId);
    const r = await call(sessionId, `/sessions/${sid}`, {}, 10000);
    const b = r.body?.session ?? r.body?.data ?? r.body ?? {};
    const raw = String(b.phone ?? b.phoneNumber ?? b.jid ?? b.me?.id ?? b.wid ?? '');
    const number = raw ? raw.split('@')[0].split(':')[0].replace(/\D/g, '') || null : null;
    return { number, profileName: b.name ?? b.pushName ?? b.profileName ?? b.me?.name ?? null, listening: r.ok ? listens(b) : null };
  } catch {
    return { number: null, profileName: null };
  }
}

/** O WhatsApp troca o código em até 60 s: mais velho que isso a D-API está devolvendo o de antes, já vencido. */
const QR_MAX_AGE_MS = 75_000;
// deno-lint-ignore no-explicit-any
export function qrExpired(body: any, now = Date.now()): boolean {
  if (body?.expired === true) return true;
  const at = Date.parse(body?.qrCodeUpdatedAt ?? '');
  return Number.isFinite(at) && now - at > QR_MAX_AGE_MS;
}

/** Reinicia a conexão na D-API para ela gerar um código novo. Nunca usar com o celular conectado. */
export async function restartSession(sessionId?: string): Promise<void> {
  const { sid } = config(sessionId);
  let r = await call(sessionId, `/sessions/${sid}/restart`, { method: 'POST' }, 30000);
  if (!r.ok) r = await call(sessionId, `/sessions/${sid}/connect`, {}, 30000);
  if (!r.ok) throw fail(r.status, r.body);
}

/** Pede o QR Code para ligar o celular (data URL PNG). Código vencido não é devolvido: vem null. */
export async function connectQr(sessionId?: string): Promise<{ qr: string | null; pairingCode: string | null }> {
  const { sid } = config(sessionId);
  // Garante que o webhook aponta para nós antes de ligar o celular
  await setWebhook(dapiWebhookUrl(), sessionId).catch(() => undefined);
  const r = await call(sessionId, `/sessions/${sid}/qr`, {}, 20000);
  if (!r.ok) throw fail(r.status, r.body);
  const old = qrExpired(r.body);
  console.log(`[qr] ${dapiStatusOf(r.body)} ${old ? 'vencido' : 'valendo'} ${r.body?.qrCodeUpdatedAt ?? 'sem horário'}`);
  const raw = old ? '' : String(r.body?.qrCodeImage ?? r.body?.qrImage ?? '');
  const qr = raw ? (raw.startsWith('data:') ? raw : `data:image/png;base64,${raw}`) : null;
  return { qr, pairingCode: r.body?.pairCode ?? r.body?.pairingCode ?? null };
}

/** Desliga o celular da sessão. */
export async function logoutInstance(sessionId?: string): Promise<void> {
  const { sid } = config(sessionId);
  const r = await call(sessionId, `/sessions/${sid}/disconnect`, { method: 'POST' });
  if (!r.ok) throw fail(r.status, r.body);
}

const webhookConfig = (webhookUrl: string) => ({
  enabled: true, type: 'single',
  events: Object.fromEntries(['messages.received', 'messages.sent', 'connection.status'].map((e) => [e, { enabled: true, webhookUrl }])),
});

/** Cria uma sessão nova (outro número) já avisando o nosso sistema. A D-API cobra por conexão: só chamar com o ok de quem paga. */
export async function createSession(sessionId: string): Promise<void> {
  config(sessionId);
  const webhookUrl = dapiWebhookUrl();
  const r = await call(sessionId, '/sessions', { method: 'POST', body: JSON.stringify({ sessionId, connectionMode: 'qr', webhookUrl, webhookConfig: webhookConfig(webhookUrl), ignoreGroups: true, ignoreStatus: true }) }, 25000);
  if (!r.ok || r.body?.success === false) throw fail(r.status, r.body);
}

/** Aponta o webhook da sessão para o whatsapp-dapi-webhook, com os eventos que usamos. */
// deno-lint-ignore no-explicit-any
export async function setWebhook(webhookUrl: string, sessionId?: string): Promise<any> {
  const { sid } = config(sessionId);
  const a = await call(sessionId, `/sessions/${sid}/webhook`, { method: 'POST', body: JSON.stringify({ webhookUrl }) });
  const b = await call(sessionId, `/sessions/${sid}/webhook-config`, { method: 'POST', body: JSON.stringify(webhookConfig(webhookUrl)) });
  if (!a.ok && !b.ok) throw fail(a.status, a.body);
  return { webhook: a.status, config: b.status, configBody: b.ok ? undefined : b.body };
}

/** Dados da sessão (diagnóstico, sem a chave). */
// deno-lint-ignore no-explicit-any
export async function getWebhook(sessionId?: string): Promise<any> {
  try {
    const { sid } = config(sessionId);
    return (await call(sessionId, `/sessions/${sid}`, {}, 10000)).body;
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

// deno-lint-ignore no-explicit-any
export async function diagnostics(): Promise<any> {
  try {
    const { sid } = config();
    const [session, limits] = await Promise.all([call(undefined, `/sessions/${sid}`, {}, 10000), call(undefined, `/limits/${sid}`, {}, 10000)]);
    return { provider: 'dapi', session: session.body, sessionStatus: session.status, limits: limits.body };
  } catch (err) {
    return { provider: 'dapi', error: err instanceof Error ? err.message : String(err) };
  }
}

/** A D-API não tem "reiniciar": reaponta o webhook (o que de fato importa para receber). */
// deno-lint-ignore no-explicit-any
export async function restartInstance(): Promise<any> {
  return setWebhook(dapiWebhookUrl());
}

export async function ensureAlwaysOnline(): Promise<void> {
  // Não existe na D-API.
}
