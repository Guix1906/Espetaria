// ============================================================================
// EDGE FUNCTION: pagamento-online (Sanduba do Del, schema "pontox")
// PIX e cartão do cardápio pelo Mercado Pago. O pedido só vai para a produção quando
// o Mercado Pago confirma (release_online_payment). Separada da pix-mercadopago, que é
// da Sabor da Carne: cada loja recebe na própria conta.
// Deploy: npx supabase functions deploy pagamento-online --no-verify-jwt
//
//   POST ?action=create  { order_id }  -> PIX: QR Code · cartão: endereço da página do Mercado Pago
//   POST ?action=check   { order_id }  -> consulta o pagamento (reserva se o aviso falhar)
//   POST ?action=status                -> equipe: a chave está funcionando?
//   POST ?action=webhook&token=...     -> aviso do Mercado Pago
//
// Secrets (supabase/ATIVAR-PAGAMENTO-SANDUBA.bat grava): SANDUBA_MP_ACCESS_TOKEN, SANDUBA_MP_WEBHOOK_TOKEN
// ============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

import { buildPaymentBody, parseWebhookPaymentId, type PixOrder } from '../pix-mercadopago/logic.ts';
import { buildPreference, detailOfPayment, methodOf, type OnlinePayment, outcomeOf, payMinutes } from './logic.ts';

const MP = 'https://api.mercadopago.com';
const APP_URL = Deno.env.get('SANDUBA_APP_URL') || 'https://sandubadodel.pontopdv.tech';
const FUNCTION_URL = `${Deno.env.get('SUPABASE_URL')}/functions/v1/pagamento-online`;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'pontox' }, auth: { persistSession: false, autoRefreshToken: false },
});
type Db = ReturnType<typeof admin>;

class MpError extends Error { constructor(public status: number, detail: string) { super(`Mercado Pago ${status}: ${detail}`); } }

async function mp<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${MP}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${Deno.env.get('SANDUBA_MP_ACCESS_TOKEN')}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new MpError(res.status, JSON.stringify(body).slice(0, 300));
  return body as T;
}

type Order = PixOrder & { created_at: string; payment_method: string; paid_at: string | null; pix_provider_id: string | null; pix_qr_code: string | null; pix_expires_at: string | null };

async function loadOrder(db: Db, id: string): Promise<Order | null> {
  const { data, error } = await db.from('delivery_orders')
    .select('id, order_number, total, status, customer_name, phone, created_at, payment_method, paid_at, pix_provider_id, pix_qr_code, pix_expires_at')
    .eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data as Order | null;
}

/** Aplica no pedido o que o Mercado Pago diz sobre o pagamento. */
async function settle(db: Db, payment: OnlinePayment): Promise<void> {
  const id = payment.external_reference;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const order = await loadOrder(db, id);
  if (!order) return;
  const outcome = outcomeOf(payment, order);
  if (outcome === 'ignore') {
    if (payment.status === 'approved') console.error('[pagamento-online] aprovado mas não confere com o pedido', order.order_number, payment.id);
    return;
  }
  const { error } = outcome === 'release'
    ? await db.rpc('release_online_payment', { p_order_id: order.id, p_provider_id: String(payment.id), p_amount: payment.transaction_amount, p_method: methodOf(payment) })
    : await db.rpc('register_online_refund', { p_order_id: order.id, p_provider_id: String(payment.id), p_kind: payment.status });
  if (error) throw new Error(error.message);
  if (outcome === 'release') await saveDetail(db, order.id, payment);
}

/** Bandeira, final do cartão e valor líquido para o Financeiro. O pedido já foi liberado: falha aqui não pode atrapalhar. */
async function saveDetail(db: Db, orderId: string, payment: OnlinePayment): Promise<void> {
  try {
    const detail = detailOfPayment(payment);
    const { data: saved, error: readError } = await db.from('audit_logs').select('id').eq('action', 'PAGAMENTO_ONLINE_DETALHE')
      .eq('entity_id', orderId).eq('new_data->>provider_id', detail.provider_id).limit(1);
    if (readError) throw new Error(readError.message);
    if (saved?.length) return;
    const { error } = await db.from('audit_logs').insert({ action: 'PAGAMENTO_ONLINE_DETALHE', entity_type: 'delivery_orders', entity_id: orderId, new_data: detail });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error('[pagamento-online] detalhe não gravado', orderId, err);
  }
}

const notificationUrl = () => `${FUNCTION_URL}?action=webhook&token=${encodeURIComponent(Deno.env.get('SANDUBA_MP_WEBHOOK_TOKEN') ?? '')}`;

async function create(db: Db, orderId: string) {
  const order = await loadOrder(db, orderId);
  if (!order) return json({ error: 'Pedido não encontrado.' }, 404);
  if (order.status !== 'AWAITING_PAYMENT') return json({ status: order.status, paid: !!order.paid_at });

  const { data: settings } = await db.from('restaurant_settings').select('name, pix_auto_minutes').limit(1).maybeSingle();
  const minutes = payMinutes(settings?.pix_auto_minutes);
  const storeName = settings?.name || 'Sanduba do Del';

  if (order.payment_method === 'CARTAO_ONLINE') {
    if (Date.now() > new Date(order.created_at).getTime() + minutes * 60_000) return json({ error: 'O prazo para pagar este pedido terminou.' }, 410);
    const pref = await mp<{ init_point?: string }>('/checkout/preferences', {
      method: 'POST', body: JSON.stringify(buildPreference(order, { notificationUrl: notificationUrl(), appUrl: APP_URL, minutes, storeName })),
    });
    if (!pref.init_point) throw new Error('Mercado Pago não devolveu a página de pagamento.');
    return json({ status: order.status, checkout_url: pref.init_point });
  }

  if (order.pix_qr_code && order.pix_expires_at && new Date(order.pix_expires_at) > new Date()) {
    return json({ status: order.status, qr_code: order.pix_qr_code, expires_at: order.pix_expires_at });
  }
  const payment = await mp<OnlinePayment>('/v1/payments', {
    method: 'POST',
    headers: { 'X-Idempotency-Key': `pix-${order.id}` },
    body: JSON.stringify(buildPaymentBody(order, { notificationUrl: notificationUrl(), payerEmail: `pedido${order.order_number}@pontopdv.tech`, minutes: minutes + 1, storeName })),
  });
  const qr = payment.point_of_interaction?.transaction_data?.qr_code;
  if (!qr) throw new Error('Mercado Pago não devolveu o QR Code.');
  const expiresAt = payment.date_of_expiration ?? new Date(Date.now() + minutes * 60_000).toISOString();
  const { error } = await db.from('delivery_orders')
    .update({ pix_provider_id: String(payment.id), pix_qr_code: qr, pix_expires_at: expiresAt })
    .eq('id', order.id).eq('status', 'AWAITING_PAYMENT');
  if (error) throw new Error(error.message);
  return json({ status: order.status, qr_code: qr, expires_at: expiresAt });
}

async function check(db: Db, orderId: string) {
  const order = await loadOrder(db, orderId);
  if (!order) return json({ error: 'Pedido não encontrado.' }, 404);
  if (order.status !== 'AWAITING_PAYMENT') return json({ status: order.status, paid: !!order.paid_at });
  if (order.payment_method === 'CARTAO_ONLINE') {
    const found = await mp<{ results?: OnlinePayment[] }>(`/v1/payments/search?external_reference=${order.id}&sort=date_created&criteria=desc`);
    const approved = (found.results ?? []).find((p) => p.status === 'approved');
    // A busca só aponta o pagamento; quem decide é a consulta direta
    if (approved?.id) await settle(db, await mp<OnlinePayment>(`/v1/payments/${approved.id}`));
  } else if (order.pix_provider_id) {
    await settle(db, await mp<OnlinePayment>(`/v1/payments/${order.pix_provider_id}`));
  }
  const after = await loadOrder(db, orderId);
  return json({ status: after?.status, paid: !!after?.paid_at });
}

async function status(db: Db, req: Request) {
  const { data } = await db.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''));
  if (!data.user) return json({ error: 'Entre no sistema.' }, 401);
  const { data: profile } = await db.from('profiles').select('role, is_active').eq('id', data.user.id).maybeSingle();
  if (!profile?.is_active || !['MASTER', 'GERENTE'].includes(profile.role)) return json({ error: 'Só o proprietário ou gerente.' }, 403);
  if (!Deno.env.get('SANDUBA_MP_ACCESS_TOKEN') || !Deno.env.get('SANDUBA_MP_WEBHOOK_TOKEN')) return json({ configured: false });
  // Sem o SQL 001_pagamento_online o pedido pago nunca seria liberado
  const { error: dbError } = await db.from('restaurant_settings_public').select('pix_auto_enabled').limit(1);
  if (dbError) return json({ configured: true, database: false });
  try {
    const me = await mp<{ nickname?: string; tags?: string[] }>('/users/me');
    return json({ configured: true, valid: true, account: me.nickname ?? null, test: (me.tags ?? []).includes('test_user') || Deno.env.get('SANDUBA_MP_ACCESS_TOKEN')!.startsWith('TEST-') });
  } catch (err) {
    if (err instanceof MpError && (err.status === 401 || err.status === 403)) return json({ configured: true, valid: false });
    throw err;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = new URL(req.url);
  const action = url.searchParams.get('action');
  const db = admin();
  try {
    if (action === 'status') return await status(db, req);
    if (!Deno.env.get('SANDUBA_MP_ACCESS_TOKEN')) return json({ error: 'Pagamento online ainda não configurado.' }, 503);

    if (action === 'webhook') {
      const expected = Deno.env.get('SANDUBA_MP_WEBHOOK_TOKEN');
      if (!expected || url.searchParams.get('token') !== expected) return json({ error: 'unauthorized' }, 401);
      const paymentId = parseWebhookPaymentId(url, await req.json().catch(() => ({})));
      if (paymentId && /^\d+$/.test(paymentId)) {
        // Nunca confia no conteúdo do aviso: consulta o pagamento direto no Mercado Pago
        try { await settle(db, await mp<OnlinePayment>(`/v1/payments/${paymentId}`)); }
        catch (err) { if (!(err instanceof MpError && err.status === 404)) throw err; }
      }
      return json({ ok: true });
    }

    const { order_id: orderId } = await req.json().catch(() => ({}));
    if (typeof orderId !== 'string' || !/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: 'Pedido inválido.' }, 400);
    if (action === 'create') return await create(db, orderId);
    if (action === 'check') return await check(db, orderId);
    return json({ error: 'Ação inválida.' }, 400);
  } catch (err) {
    console.error('[pagamento-online]', err);
    // Erro 500 faz o Mercado Pago mandar o aviso de novo; o cliente não vê detalhe técnico
    return json({ error: 'Não foi possível falar com o Mercado Pago agora.' }, 500);
  }
});
