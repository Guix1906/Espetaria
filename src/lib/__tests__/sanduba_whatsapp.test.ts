import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLOSED_WEEKDAY } from '../storeHours';

let logic: any;
let dapi: any;
beforeAll(async () => {
  logic = await import(/* @vite-ignore */ resolve(__dirname, '../../../supabase/functions/sanduba-whatsapp/logic.ts'));
  dapi = await import(/* @vite-ignore */ resolve(__dirname, '../../../supabase/functions/_shared/dapi.ts'));
});

/** Horário de Brasília → instante. 23/12/2026 é quarta. */
const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 11, day, hour + 3, minute));
const store = (over: Record<string, unknown> = {}) => ({
  name: 'Sanduba do Del', address: 'Rua A, 1', phone: null, isOpen: true, menuUrl: 'https://loja/cardapio', now: at(23, 19), storeInfo: '',
  deliveryEta: '50–70 min', pickupEta: '30–40 min', minOrder: 16, onlinePayment: true, cashback: { pct: 1, days: 15 },
  zones: [{ name: 'Centro', fee: 4 }],
  sizes: [{ id: 'fatia', label: 'Fatia', active: true, prices: null }, { id: 'grande', label: 'Grande', active: true, prices: { p1: 80, c1: 60 } }, { id: 'velho', label: 'Velho', active: false, prices: { p1: 1 } }],
  products: [
    { id: 'p1', name: 'Lampião', price: 25, category: 'Pizzas Premium', categoryId: 'c1', description: 'Costela\ne queijo.', exhausted: false },
    { id: 'p2', name: 'Moema', price: 20, category: 'Pizzas Premium', categoryId: 'c1', description: null, exhausted: true },
    { id: 'b1', name: 'Texas', price: 32, category: 'Hambúrgueres', categoryId: 'c2', description: 'Pão e carne.', exhausted: false },
  ],
  ...over,
});

describe('robô do Sanduba', () => {
  it('sabe o horário próprio: 18h30 às 23h, folga na quinta', () => {
    expect(CLOSED_WEEKDAY).toBeDefined();
    expect(logic.CLOSED_WEEKDAY).toBe(4);
    expect([logic.OPENS_AT, logic.CLOSES_AT]).toEqual([18.5, 23]);
    expect(logic.sandubaClosedText(at(23, 18, 20))).toBe('abre hoje às 18h30');
    expect(logic.sandubaClosedText(at(23, 15))).toBe('abre hoje às 18h30');
    expect(logic.sandubaClosedText(at(23, 23, 40))).toBe('abre sexta às 18h30'); // quarta à noite: quinta é folga
    expect(logic.sandubaClosedText(at(24, 19))).toBe('abre amanhã às 18h30'); // quinta
    expect(logic.sandubaClosedText(at(26, 23, 45))).toBe('abre amanhã às 18h30');
  });

  it('cardápio com pizza por tamanho, mínimo, cashback e esgotado', () => {
    const text = logic.buildSandubaContext(store(), [], 'https://loja');
    expect(text).toContain('ABERTO agora');
    expect(text).toContain('- Lampião: Fatia R$ 25,00, Grande R$ 80,00. Costela e queijo.');
    expect(text).toContain('- Moema: Fatia R$ 20,00, Grande R$ 60,00 (ESGOTADO)');
    expect(text).toContain('- Texas: R$ 32,00. Pão e carne.');
    expect(text).toContain('Pedido mínimo para entrega: R$ 16,00');
    expect(text).toContain('Cashback: 1%');
    expect(text).not.toContain('Velho');
  });

  it('não fala nada da outra loja', () => {
    const all = logic.SANDUBA_PROMPT + logic.buildSandubaContext(store({ isOpen: false }), [], 'https://loja');
    expect(all).not.toMatch(/espetaria|sabor da carne|na brasa|quartas-feiras|18h às 23h/i);
  });

  it('mostra a situação do pedido com o link', () => {
    const order = { id: 'abc', order_number: 7, order_type: 'DELIVERY', status: 'AWAITING_PAYMENT', total: 40, created_at: at(23, 18, 30).toISOString(), items: [{ quantity: 1, product_name: 'Texas' }] };
    const text = logic.buildSandubaContext(store(), [order], 'https://loja');
    expect(text).toContain('Pedido #7 · Entrega · esperando o pagamento online');
    expect(text).toContain('https://loja/#/pedido/abc');
  });
});

describe('conexões separadas na D-API', () => {
  afterEach(() => { vi.unstubAllGlobals(); dapi.setDapiStore({ prefix: '', webhook: 'whatsapp-dapi-webhook' }); });

  it('cada loja usa a própria chave, sessão e webhook', async () => {
    const env: Record<string, string> = {
      SUPABASE_URL: 'https://x', DAPI_API_KEY: 'k-sabor', DAPI_SESSION_ID: 's-sabor', DAPI_WEBHOOK_TOKEN: 't-sabor',
      SANDUBA_DAPI_API_KEY: 'k-sanduba', SANDUBA_DAPI_SESSION_ID: 's-sanduba', SANDUBA_DAPI_WEBHOOK_TOKEN: 't-sanduba',
    };
    vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] } });
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ id: 'm1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(dapi.dapiWebhookUrl()).toBe('https://x/functions/v1/whatsapp-dapi-webhook?token=t-sabor');
    await dapi.sendText('99900001234', 'oi');
    dapi.setDapiStore({ prefix: 'SANDUBA_', webhook: 'sanduba-whatsapp' });
    expect(dapi.dapiWebhookUrl()).toBe('https://x/functions/v1/sanduba-whatsapp?token=t-sanduba');
    await dapi.sendText('99900001234', 'oi');

    const sent = fetchMock.mock.calls.map(([, init]) => [(init.headers as Record<string, string>).Authorization, JSON.parse(String(init.body)).sessionId]);
    expect(sent).toEqual([['k-sabor', 's-sabor'], ['k-sanduba', 's-sanduba']]);

    // Sanduba sem ativar: dá erro em vez de usar a conexão da outra loja
    delete env.SANDUBA_DAPI_SESSION_ID;
    await expect(dapi.sendText('99900001234', 'oi')).rejects.toThrow('não configurada');
  });
});
