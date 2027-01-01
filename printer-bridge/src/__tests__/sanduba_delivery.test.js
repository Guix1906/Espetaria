import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { buildTicket, etaRange, formatPhone, hasDrink, mapsUrl } from '../tickets.js';
import { SIZES } from '../escpos.js';
import { PrintWorker } from '../worker.js';

const sanduba = { ...loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', RESTAURANT_NAME: 'Sanduba do Del', PAPER_COLUMNS: '48' }), templates: null, deliveryEta: '40–55 min', pickupEta: '30–40 min', city: 'LAGO DA PEDRA - MA' };
const customer = {
  customer_name: 'Cliente Teste', phone: '99900000000', address_street: 'Rua A', address_number: '98', address_neighborhood: 'Centro',
  address_reference: 'ao lado da praça', payment_method: 'PIX', paid_at: '2026-12-21T23:45:00Z', subtotal: 40, delivery_fee: 4, total: 44, created_at: '2026-12-21T23:44:00Z',
};
const items = [{ name: 'Quarteirola', quantity: 1, unit_price: 34, notes: 'sem cebola' }, { name: 'Jesus 350 ml', quantity: 1, unit_price: 6 }];
const order = (extra = {}, type = 'DELIVERY') => ({ kind: 'ORDER', sector: 'KITCHEN', origin: 'DELIVERY', order_number: 1002, items, payload: { order_type: type }, delivery: { ...customer, ...extra } });
const summary = (extra = {}, type = 'DELIVERY') => ({ ...order(), kind: 'DELIVERY_SUMMARY', sector: 'NONE', delivery: undefined, payload: { ...customer, order_type: type, ...extra } });
const text = (job) => buildTicket(job, sanduba).toText();
/** Largura da maior linha em pontos (80 mm = 576, 58 mm = 384), contando o tamanho da letra. */
const widest = (receipt) => Math.max(...receipt.styled.map((l) => (l.text || '').length * SIZES[l.size || 1].w));

describe('cupom do cliente no Sanduba (modelo aprovado em 23/12)', () => {
  it('traz tudo na ordem em que o motoboy usa', () => {
    const t = text(summary({ address_complement: 'Casa azul', notes: 'Campainha quebrada' }));
    const parts = ['[ LOGO ]', 'DELIVERY', 'PEDIDO 1002', '21/12 20:44', 'ENTREGAR', 'entre 21:24 e 21:39', 'CLIENTE', 'Cliente Teste', '(99) 9 0000-0000', 'ENDEREÇO', 'Rua A, 98', 'BAIRRO', 'Centro',
      'COMPLEMENTO', 'Casa azul', 'REFERÊNCIA', 'ao lado da praça', 'RECADO: Campainha quebrada', 'ITENS DO PEDIDO', '1x QUARTEIROLA', '34,00', 'OBS: SEM CEBOLA', '1x JESUS 350 ML', 'QUANTIDADE DE ITENS', 'LEVAR BEBIDA',
      'Produtos', 'Entrega', 'TOTAL', 'R$ 44,00', 'Pago com', 'PIX', 'JÁ PAGO - NÃO COBRAR', '[ QR CODE ]'];
    let at = -1;
    for (const part of parts) { const next = t.indexOf(part, at + 1); expect(next, part).toBeGreaterThan(at); at = next; }
  });

  it('cupom único: ponto, adicionais, sabores e observação tão destacados quanto no papel da cozinha', () => {
    const list = [{ name: 'Texas (+ Bacon)', quantity: 1, unit_price: 36, doneness: 'AO_PONTO', notes: 'NOVO - sem cebola' }, { name: 'Pizza Grande: Lampião + Churrasco', quantity: 1, unit_price: 80 }];
    const details = (job) => buildTicket({ ...job, items: list }, sanduba).styled.filter((l) => /Bacon|PONTO:|OBS:|Lampião|Churrasco/.test(l.text || '')).map((l) => [l.text.trim(), l.size, l.bold, l.invert]);
    expect(details(summary())).toHaveLength(5);
    expect(details(summary())).toEqual(details(order()));
    expect(text({ ...summary(), items: list })).toMatch(/1x TEXAS +36,00/);
  });

  it('adicionais: um por linha, sem sujar o nome do lanche', () => {
    const withExtras = [{ name: 'Texas (+ Bacon, 2x Ovo)', quantity: 1, unit_price: 44, doneness: 'AO_PONTO' }];
    const kitchen = text({ ...order(), items: withExtras });
    expect(kitchen).toMatch(/1x TEXAS\n +\+ Bacon\n +\+ 2x Ovo\n +PONTO: /);
    const customerTicket = text({ ...summary(), items: withExtras });
    expect(customerTicket).toMatch(/1x TEXAS +44,00\n +\+ Bacon\n +\+ 2x Ovo/);
    expect(kitchen + customerTicket).not.toContain('(+');
    // Parênteses do próprio nome do produto continuam
    expect(text({ ...order(), items: [{ name: 'Picanha na Chapa 2 pessoas (350 g)', quantity: 1 }] })).toContain('(350 G)');
  });

  it('via do motoboy é igual à conferência, com o nome dele', () => {
    const driver = text({ ...summary({ driver_name: 'Carlos' }), kind: 'DRIVER' });
    expect(driver).toMatch(/^MOTOBOY: +Carlos$/m);
    expect(driver.replace(/^MOTOBOY: +Carlos\n/m, '')).toBe(text(summary()));
  });

  it('dinheiro: mostra quanto cobrar e o troco', () => {
    const t = text(summary({ payment_method: 'DINHEIRO', paid_at: null, cash_change_for: 50 }));
    expect(t).toMatch(/^ COBRAR +R\$ 44,00$/m);
    expect(t).toMatch(/Troco para +R\$ 50,00\nLEVAR DE TROCO +R\$ 6,00\n/);
    expect(t).not.toContain('NÃO COBRAR');
  });

  it('PIX sem confirmação não diz que está pago nem manda cobrar', () => {
    const t = text(summary({ paid_at: null }));
    expect(t).toMatch(/Pagamento\s+PIX/);
    expect(t).not.toMatch(/já pago|cobrar/i);
  });

  it('retirada e consumo local não mostram endereço, taxa nem mapa', () => {
    const t = text(summary({}, 'PICKUP'));
    expect(t).toContain('RETIRADA NA LOJA');
    expect(t).toMatch(/^PRONTO: +entre 21:14 e 21:24$/m);
    expect(t).toContain('TEM BEBIDA');
    expect(t).not.toMatch(/Rua A|QR CODE|Entrega /);
    expect(text(summary({ notes: 'CONSUMIR NO LOCAL' }, 'PICKUP'))).not.toMatch(/CONSUMIR NO LOCAL|RETIRADA/);
  });

  it('o QR Code leva ao endereço com a cidade', () => {
    expect(decodeURIComponent(mapsUrl(customer, 'LAGO DA PEDRA - MA'))).toContain('query=Rua A, 98, Centro, LAGO DA PEDRA - MA');
    const bytes = buildTicket(summary(), sanduba).toBuffer();
    expect(bytes.includes(Buffer.from('google.com/maps'))).toBe(true);
    expect(bytes.includes(Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]))).toBe(true);
  });

  it('nome de item comprido não empurra o preço para fora', () => {
    const long = { ...summary(), items: [{ name: 'Porção de Batata com Cheddar e Bacon Extra Grande da Casa', quantity: 2, unit_price: 35 }] };
    expect(widest(buildTicket(long, sanduba))).toBeLessThanOrEqual(576);
    expect(text(long)).toMatch(/^2x PORÇÃO DE BATATA.* 70,00$/m); // o preço não cai sozinho na linha de baixo
  });
});

describe('cupom da cozinha no Sanduba', () => {
  const table = (extra = {}) => ({ kind: 'ORDER', sector: 'KITCHEN', origin: 'SALAO', order_number: 12, table_number: 7, customer_name: 'Mesa 7', created_at: '2026-12-21T23:44:00Z',
    items: [{ name: 'Texas', quantity: 1, doneness: 'AO_PONTO', notes: 'sem cebola' }, { name: 'Pizza Grande: Lampião + Churrasco', quantity: 2 }], payload: { waiter: 'Lucas' }, ...extra });

  it('total da mesa sai por último, e o topo fica só com o garçom', () => {
    const mesa = text(table({ payload: { waiter: 'Lucas\nVALOR TOTAL R$ 136,00' } }));
    expect(mesa).toMatch(/^GARÇOM: +Lucas$/m);
    expect(mesa).not.toContain('VALOR TOTAL');
    expect(mesa).toMatch(/QUANTIDADE DE ITENS +3\nTOTAL DA MESA +R\$ 136,00\n/);
    const local = text(table({ table_number: 901, customer_name: 'Ana Teste\nVALOR TOTAL R$ 20,00', payload: {} }));
    expect(local.indexOf('Ana Teste')).toBeLessThan(local.indexOf('TEXAS'));
    expect(local).toMatch(/QUANTIDADE DE ITENS +3\nTOTAL +R\$ 20,00\n/);
    expect(text(table())).not.toContain('TOTAL');
  });
  it('mesa que pediu de novo: separa o que preparar do que a cozinha já recebeu', () => {
    const t = text(table({ items: [{ name: 'Suco', quantity: 1 }, { name: 'Texas', quantity: 1, notes: 'JÁ PEDIDO ANTES - sem cebola' }, { name: 'Lampião', quantity: 1, notes: 'JÁ PEDIDO ANTES' }] }));
    const order = ['PREPARAR AGORA', '1x SUCO', 'JÁ PEDIDO ANTES - NÃO PREPARAR', '1x TEXAS', 'Obs: sem cebola', '1x LAMPIÃO'].map((part) => t.indexOf(part));
    expect(order.every((at, i) => at > (order[i - 1] ?? 0))).toBe(true);
    expect(t.match(/JÁ PEDIDO ANTES/g)).toHaveLength(1);
    expect(text(table())).not.toContain('PREPARAR AGORA');
  });

  it('papel da mesa serve de conta: preço de cada item, valor deste pedido e total da mesa (30/12)', () => {
    const items = [{ name: 'Sucesso', quantity: 1, unit_price: 16, doneness: 'BEM_PASSADA' }, { name: 'Suco no Copo', quantity: 2, unit_price: 8, notes: 'Abacaxi' }];
    const second = text(table({ items, payload: { waiter: 'Lucas\nVALOR TOTAL R$ 69,00' } }));
    expect(second).toMatch(/^1x SUCESSO +16,00$/m);
    expect(second).toMatch(/^2x SUCO NO COPO +16,00\n +8,00 cada$/m);
    expect(second).toMatch(/QUANTIDADE DE ITENS +3\nESTE PEDIDO +R\$ 32,00\nTOTAL DA MESA +R\$ 69,00\n/);
    // Primeiro lançamento (ou 2ª via): os dois valores seriam iguais
    expect(text(table({ items, payload: { waiter: 'Lucas\nVALOR TOTAL R$ 32,00' } }))).toMatch(/QUANTIDADE DE ITENS +3\nTOTAL DA MESA +R\$ 32,00\n/);
    const local = text(table({ table_number: 901, items, customer_name: 'Ana\nVALOR TOTAL R$ 40,00', payload: {} }));
    expect(local).toMatch(/ESTE PEDIDO +R\$ 32,00\nTOTAL +R\$ 40,00\n/);
  });

  it('mesa: itens, ponto da carne e observação; cupom antigo, sem preço', () => {
    const t = text(table());
    for (const part of ['MESA 7', 'PEDIDO 12', 'Lucas', '1x TEXAS', 'PONTO: AO PONTO', 'OBS: SEM CEBOLA', '2x PIZZA GRANDE', '1/2 Lampião', '1/2 Churrasco']) expect(t).toContain(part);
    expect(t).toMatch(/QUANTIDADE DE ITENS +3\n/);
    expect(t).not.toMatch(/R\$/);
  });

  it('consumo local: nome do cliente, sem "Administrador" nem "QR da mesa"', () => {
    const t = text(table({ table_number: 901, customer_name: 'Maria', payload: { waiter: 'Administrador', order_notes: 'PEDIDO DO CLIENTE (QR DA MESA)' } }));
    expect(t).toContain('CONSUMO LOCAL');
    expect(t).toContain('Maria');
    // único papel do consumo local: leva a logo e o topo do cupom do cliente; a mesa comum continua sem logo
    expect(t).toMatch(/LOGO/);
    expect(t).toMatch(/^CLIENTE: +Maria$/m);
    expect(t).toContain('ITENS DO PEDIDO');
    expect(text(table({ table_number: 7 }))).toMatch(/LOGO/);
    expect(t).not.toMatch(/Administrador|QR DA MESA|MESA 901/);
  });

  it('mesa pelo QR diz que foi o cliente; recado do garçom aparece', () => {
    expect(text(table({ payload: { waiter: 'Administrador', order_notes: 'PEDIDO DO CLIENTE (QR DA MESA)' } }))).toContain('Pedido pelo celular do cliente');
    expect(text(table({ payload: { waiter: 'Lucas', order_notes: 'levar tudo junto' } }))).toContain('OBS DO PEDIDO: LEVAR TUDO JUNTO');
  });

  it('entrega e retirada: tipo e cliente, sem endereço nem recado do motoboy', () => {
    const t = text(order({ notes: 'Campainha quebrada' }));
    expect(t).toContain('DELIVERY');
    expect(t).toContain('Cliente Teste');
    expect(t).not.toMatch(/Rua A|Campainha|44,00/i);
    expect(text(order({}, 'PICKUP'))).toContain('RETIRADA');
  });

  it('segunda via avisa', () => {
    expect(text(table({ is_reprint: true, reprint_reason: 'Papel acabou' }))).toMatch(/2ª VIA[\s\S]*Papel acabou/);
  });
});

describe('peças do cupom do Sanduba', () => {
  it('bebida: pelo setor, nome ou combo; lanche sozinho não tem a faixa', () => {
    expect(hasDrink({ items: [{ name: 'Maria Bonita' }] })).toBe(false);
    expect(hasDrink({ items: [{ name: 'Chapa mista', notes: 'sem alface' }] })).toBe(false);
    expect(hasDrink({ items: [{ name: 'Combo Família Buscapé + Refri 1L' }] })).toBe(true);
    expect(hasDrink({ items: [{ name: 'Lata', sector: 'BAR' }] })).toBe(true);
    expect(hasDrink({ items: [{ name: 'Combo Costela' }], drink_names: ['Combo Costela'] })).toBe(true);
  });

  it('previsão e telefone fora do padrão não quebram o cupom', () => {
    expect(etaRange('2026-12-21T23:44:00Z', null)).toBe('');
    expect(etaRange(null, '40–55 min')).toBe('');
    expect(formatPhone('123')).toBe('123');
    expect(formatPhone('5599900000000')).toBe('(99) 9 0000-0000');
  });

  it('58 mm: nenhuma linha passa da largura do papel', () => {
    for (const job of [order(), summary(), summary({ payment_method: 'DINHEIRO', paid_at: null, cash_change_for: 2000, total: 1180 })]) {
      const receipt = buildTicket(job, { ...sanduba, paperColumns: 32 });
      const t = receipt.toText();
      expect(widest(receipt)).toBeLessThanOrEqual(384);
      if (job.kind !== 'ORDER') expect(t).toMatch(/JÁ PAGO - NÃO COBRAR|COBRAR +R\$ 1180,00/);
    }
  });

  it('banco fora na hora da previsão: o cupom ainda sai', async () => {
    const fake = { config: sanduba, supabase: { from: vi.fn(() => { throw new Error('sem internet'); }) } };
    await expect(PrintWorker.prototype.brandExtras.call(fake, order())).resolves.toEqual({});
    await expect(PrintWorker.prototype.brandExtras.call({ config: { logo: null } }, order())).resolves.toEqual({});
  });

  it('uma letra só em todos os cupons (30/12); maior, só a faixa do topo, com uma linha vazia antes', () => {
    const salon = { ...order(), origin: 'SALAO', table_number: 7, delivery: undefined };
    const jobs = [order(), summary(), summary({}, 'PICKUP'), { ...summary({ driver_name: 'Carlos' }), kind: 'DRIVER' }, salon, { ...salon, table_number: 901 }, { ...salon, kind: 'CANCEL' },
      { ...salon, kind: 'BILL', payload: { total: 40, subtotal: 40, people_count: 2 } }, { ...salon, kind: 'TEST' }, { ...salon, is_reprint: true, reprint_reason: 'Papel acabou' }];
    for (const job of jobs) {
      const receipt = buildTicket(job, sanduba);
      const big = receipt.styled.filter((l) => l.text && l.size !== 1);
      const top = !['BILL', 'TEST'].includes(job.kind);
      expect(big.map((l) => [l.size, l.bold, l.invert]), job.kind).toEqual(top ? [[5, true, true]] : []);
      if (top) {
        expect(big[0].text.trim()).toMatch(/^(DELIVERY|RETIRADA NA LOJA|MESA 7|CONSUMO LOCAL|CANCELADO - MESA 7)$/);
        expect(receipt.styled[receipt.styled.indexOf(big[0]) - 1].text).toBe('');
      }
      const bytes = receipt.toBuffer();
      // Fora da logo e do QR Code: GS ! diferente de 0 e ESC M 1 mudariam a letra
      const from = bytes.indexOf(Buffer.from('PEDIDO')); const text = bytes.subarray(from < 0 ? bytes.length : from);
      const sizes = [...text.keys()].filter((i) => (text[i] === 0x1d && text[i + 1] === 0x21 && text[i + 2] !== 0) || (text[i] === 0x1b && text[i + 1] === 0x4d && text[i + 2] === 1));
      expect(sizes, job.kind).toEqual([]);
    }
  });

  it('Sabor da Carne continua com o cupom dela', () => {
    const t = buildTicket(order(), { ...sanduba, logo: null }).toText();
    expect(t).toContain('DELIVERY #1002');
    expect(t).not.toContain('PARA ENTREGA');
  });
});
