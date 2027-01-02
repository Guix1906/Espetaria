import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { isGreetingOnly, type MessageOrder, noticeSkipReason, renderSanduba, SANDUBA_TEMPLATES, sandubaVariables, welcomeText } from '../sandubaMessages';

const root = resolve(__dirname, '../../..');
const order: MessageOrder = {
  id: 'abc', customer_name: 'Maria Souza', order_number: 12, order_type: 'DELIVERY', status: 'PREPARING', total: 1086.5, delivery_fee: 4, payment_method: 'DINHEIRO',
  cash_change_for: 1100, address_street: 'Rua Um', address_number: '10', address_neighborhood: 'Centro', items: [{ quantity: 2, product_name: 'Texas (+ Bacon)' }],
};
const write = (event: keyof typeof SANDUBA_TEMPLATES, over: Partial<MessageOrder> = {}) =>
  renderSanduba(SANDUBA_TEMPLATES[event].text, sandubaVariables({ ...order, ...over }, 'Sanduba do Del', 'https://loja'));

describe('avisos do pedido do Sanduba', () => {
  it('painel e envio usam o mesmo arquivo', () => {
    const read = (path: string) => readFileSync(resolve(root, path), 'utf8').replace(/\r\n/g, '\n');
    expect(read('supabase/functions/sanduba-whatsapp/messages.ts')).toBe(read('src/lib/sandubaMessages.ts'));
  });

  it('recebido: entrega em dinheiro com troco', () => {
    expect(write('CONFIRMED')).toBe('Olá, Maria! Recebemos seu pedido *#12* no Sanduba do Del.\n\n• 2x Texas (+ Bacon)\n\nEntrega em: Rua Um, 10, Centro (taxa R$ 4,00)\nTotal: *R$ 1.086,50*\nPagamento: Dinheiro na entrega, troco para R$ 1.100,00\n\nAvisamos por aqui quando sair para entrega.\n\nAcompanhe: https://loja/#/pedido/abc');
  });

  it('recebido: cartão online já pago, com cashback, para retirar', () => {
    const text = write('CONFIRMED', { order_type: 'PICKUP', payment_method: 'CREDITO', paid_at: '2026-12-29T22:00:00Z', cashback_used: 2, delivery_fee: 0 });
    expect(text).toContain('Para retirar na loja');
    expect(text).toContain('(já com R$ 2,00 de cashback)');
    expect(text).toContain('Pagamento: Cartão de crédito (já pago)');
    expect(text).toContain('Avisamos por aqui quando estiver pronto.');
    expect(text).not.toMatch(/taxa|troco|entrega/);
  });

  it('PIX pago mostra o pedido inteiro; comer na loja não fala em entrega', () => {
    const text = write('PAID', { order_type: 'PICKUP', notes: 'CONSUMIR NO LOCAL', payment_method: 'PIX', paid_at: 'x' });
    expect(text).toContain('pagamento confirmado');
    expect(text).toContain('• 2x Texas');
    expect(text).toContain('Para comer na loja');
    expect(text).not.toContain('entrega');
  });

  it('pronto: entrega avisa que vai sair, retirada chama para o balcão', () => {
    expect(write('READY', { status: 'READY' })).toBe('Maria, seu pedido *#12* está pronto e já vai sair para entrega.\n\nTotal: *R$ 1.086,50*\nPagamento: Dinheiro na entrega, troco para R$ 1.100,00\n\nAcompanhe: https://loja/#/pedido/abc');
    expect(write('READY', { status: 'READY', order_type: 'PICKUP', paid_at: 'x', payment_method: 'PIX' })).toBe('Maria, seu pedido *#12* está pronto. Pode buscar no balcão!\n\nTotal: *R$ 1.086,50*\nPagamento: PIX (já pago)');
    expect(noticeSkipReason('READY', 'READY', 1000)).toBeNull();
    expect(noticeSkipReason('READY', 'OUT_FOR_DELIVERY', 1000)).toContain('passou');
  });

  it('saiu para entrega diz se ainda falta pagar', () => {
    expect(write('OUT_FOR_DELIVERY', { status: 'OUT_FOR_DELIVERY' })).toContain('com nosso entregador.\n\nTotal: *R$ 1.086,50*\nPagamento: Dinheiro na entrega, troco');
    expect(write('OUT_FOR_DELIVERY', { payment_method: 'PIX', paid_at: 'x' })).toContain('Pagamento: PIX (já pago)');
    expect(write('OUT_FOR_DELIVERY', { payment_method: 'CARTAO_ENTREGA' })).toContain('Pagamento: Cartão na entrega');
  });

  it('link de pagamento: leva o pedido, o valor e o link, e não sai depois de pago', () => {
    const text = write('PAYMENT_LINK', { status: 'AWAITING_PAYMENT', payment_method: 'CARTAO_ONLINE', total: 33 });
    expect(text).toContain('Total: *R$ 33,00*\nPagamento: Cartão online\n\nPara confirmar, pague por aqui: https://loja/#/pedido/abc');
    expect(noticeSkipReason('PAYMENT_LINK', 'AWAITING_PAYMENT', 1000)).toBeNull();
    for (const status of ['PREPARING', 'CANCELLED']) expect(noticeSkipReason('PAYMENT_LINK', status, 1000)).toContain('esperando o pagamento');
  });

  it('cancelado: sem motivo a linha some; pago fala da devolução', () => {
    expect(write('CANCELLED')).toBe('Maria, seu pedido *#12* no Sanduba do Del foi cancelado.\n\nSe tiver alguma dúvida, é só responder esta mensagem.');
    const paid = write('CANCELLED', { cancel_reason: 'Faltou pão', paid_at: 'x' });
    expect(paid).toContain('Motivo: Faltou pão');
    expect(paid).toContain('Sobre o valor já pago');
    // Dentro de 1 hora do pagamento o dinheiro volta sozinho, mesmo que o sistema já tenha baixado o pagamento
    expect(write('CANCELLED', { refunding: true, payment_method: 'PIX' })).toContain('voltando para você automaticamente. Ele cai na conta que fez o PIX.');
    expect(write('CANCELLED', { refunding: true, payment_method: 'CREDITO', paid_at: 'x' })).toContain('aparece na fatura');
    expect(write('REFUNDED', { status: 'CANCELLED', payment_method: 'PIX', total: 45 })).toBe('Maria, o valor de *R$ 45,00* do pedido *#12* no Sanduba do Del foi devolvido.\nO dinheiro voltou para a conta que fez o PIX.');
    expect(noticeSkipReason('REFUNDED', 'CANCELLED', 1000)).toBeNull();
  });

  it('nenhum texto sai com palavra sem trocar, linha vazia sobrando ou emoji', () => {
    for (const event of Object.keys(SANDUBA_TEMPLATES) as (keyof typeof SANDUBA_TEMPLATES)[]) {
      for (const over of [{}, { order_type: 'PICKUP' }, { order_type: 'PICKUP', notes: 'CONSUMIR NO LOCAL' }, { paid_at: 'x' }, { status: 'CANCELLED' }, { customer_name: '', items: [], address_street: null, address_number: null }]) {
        const text = write(event, over);
        expect(text, event).not.toMatch(/[{}]|undefined|null|NaN|\n{3}|: *\n|, *$|\p{Extended_Pictographic}/mu);
      }
    }
  });

  it('não envia aviso atrasado nem etapa que já passou', () => {
    expect(noticeSkipReason('CONFIRMED', 'PREPARING', 60_000)).toBeNull();
    expect(noticeSkipReason('CONFIRMED', 'PREPARING', 31 * 60_000)).toContain('antiga');
    expect(noticeSkipReason('CONFIRMED', 'OUT_FOR_DELIVERY', 1000)).toContain('passou');
    expect(noticeSkipReason('OUT_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 1000)).toBeNull();
    expect(noticeSkipReason('CANCELLED', 'CANCELLED', 1000)).toBeNull();
  });
});

describe('boas-vindas', () => {
  const base = { store: 'Sanduba do Del', menuUrl: 'https://loja/cardapio' };
  it('aberta, fechada e com a entrega encerrada, sempre com o link', () => {
    expect(welcomeText({ ...base, name: 'MARIA souza' })).toBe('Olá, Maria! Que bom ter você aqui no *Sanduba do Del*.\n\nVeja o cardápio completo, com fotos e preços, e faça seu pedido por aqui:\nhttps://loja/cardapio\n\nSe tiver alguma dúvida, é só escrever que eu te ajudo.');
    expect(welcomeText({ ...base, closedText: 'abre hoje às 18h' })).toContain('Agora estamos fechados: abre hoje às 18h.');
    expect(welcomeText({ ...base, deliveryPaused: true })).toContain('retirar ou comer na loja');
    for (const o of [{}, { closedText: 'abre sexta às 18h' }, { closedText: 'no horário, mas sem receber pedidos' }, { deliveryPaused: true }]) {
      expect(welcomeText({ ...base, ...o })).toContain('https://loja/cardapio');
    }
  });
  it('nome estranho do WhatsApp não aparece', () => {
    for (const name of ['.', '~*Lu*~', '99999', '', null]) expect(welcomeText({ ...base, name })).toMatch(/^Olá!/);
  });
  it('separa cumprimento de pergunta', () => {
    for (const t of ['oi', 'Olá, boa noite!', 'Oii tudo bem?', 'bom dia', 'quero ver o cardápio', 'opa blz']) expect(isGreetingOnly(t), t).toBe(true);
    for (const t of ['oi, tem pizza?', 'boa noite, entregam no Cajueiro?', 'qual o preço do Texas', 'cadê meu pedido', 'quero um Texas']) expect(isGreetingOnly(t), t).toBe(false);
  });
});

describe('robô: situações', () => {
  let logic: any;
  beforeAll(async () => { logic = await import(/* @vite-ignore */ resolve(root, 'supabase/functions/sanduba-whatsapp/logic.ts')); });
  it('com a loja fechada não promete "só um instante"', () => {
    expect(logic.handoffText(null)).toContain('só um instante');
    expect(logic.handoffText('abre amanhã às 18h')).toContain('Assim que a loja abrir (abre amanhã às 18h)');
    expect(logic.handoffText('abre amanhã às 18h')).not.toContain('instante');
  });
  it('áudio pede para escrever; comprovante e localização chamam a equipe; figurinha não responde', () => {
    expect(logic.mediaAnswer('audio', null)).toMatchObject({ handoff: false });
    expect(logic.mediaAnswer('image', null)).toMatchObject({ handoff: true, reply: expect.stringContaining('sua imagem') });
    expect(logic.mediaAnswer('location', null).reply).toContain('sua localização');
    expect(logic.mediaAnswer('sticker', null)).toBeNull();
  });
  it('resumo das pizzas: faixa por tamanho e grupo, sem esgotada', () => {
    const pizza = (id: string, name: string, category: string, categoryId: string, price: number, exhausted = false) => ({ id, name, category, categoryId, price, description: null, exhausted });
    const sizes = [{ id: 'f', label: 'Fatia', active: true, prices: null }, { id: 'g', label: 'Grande', active: true, prices: { p1: 80, c1: 70, c2: 60 } }, { id: 'x', label: 'Antigo', active: false, prices: { p1: 1 } }];
    const text = logic.pizzaSummary([pizza('p1', 'Lampião', 'Pizzas Premium', 'c1', 25), pizza('p2', 'Churrasco', 'Pizzas Premium', 'c1', 25), pizza('p3', 'Calabresa', 'Pizzas Tradicionais', 'c2', 20), pizza('p4', 'Moema', 'Pizzas Tradicionais', 'c2', 5, true), pizza('b', 'Texas', 'Hambúrgueres', 'c3', 32)], sizes).join('\n');
    expect(text).toContain('Todos os sabores: Fatia de R$ 20,00 a R$ 25,00; Grande de R$ 60,00 a R$ 80,00.');
    expect(text).toContain('Pizzas Premium (Lampião, Churrasco): Fatia R$ 25,00; Grande de R$ 70,00 a R$ 80,00.');
    expect(text).toContain('Pizzas Tradicionais (Calabresa): Fatia R$ 20,00; Grande R$ 60,00.');
    expect(text).not.toMatch(/Moema|Texas|Antigo/);
  });
  it('pedido de um tipo inteiro vira lista completa; detalhe a mais vai para a IA', () => {
    const topic = (t: string) => logic.menuTopic(t)?.source ?? null;
    for (const t of ['Quais valores das pizzas', 'tem pizza?', 'boa noite, quais as pizza de vcs']) expect(topic(t), t).toContain('pizza');
    for (const t of ['qual valor da esfirra', 'quais esfihas vcs tem']) expect(topic(t), t).toContain('esfirra');
    for (const t of ['quais hamburguer vcs tem', 'me passa os lanches', 'valor dos hambúrgueres']) expect(topic(t), t).toContain('hamb');
    expect(topic('tem cachorro quente?')).toContain('hot');
    for (const t of ['pizza sem carne', 'quanto é a pizza grande', 'pizza e esfirra', 'meu pedido de pizza atrasou', 'oi', 'tem pizza de camarão?', 'pizza até 50 reais']) expect(topic(t), t).toBeNull();
  });
  it('lista do cadastro não esquece item e respeita o esgotado', () => {
    const item = (id: string, name: string, category: string, price: number, description: string | null = null, exhausted = false) => ({ id, name, category, categoryId: 'c', price, description, exhausted });
    const base = { sizes: [], menuUrl: 'https://loja/cardapio', isOpen: true };
    const many = Array.from({ length: 29 }, (_, i) => item(`h${i}`, `Lanche ${i}`, i < 9 ? 'Hambúrgueres' : 'Hambúrgueres Especiais', 30 + i, 'Pão de batata, carne de 180 g, queijo coalho, cheddar, bacon, salada e molho especial da casa.'));
    const long = logic.menuList(/^hamb/i, { ...base, products: many });
    expect(long.match(/^• /gm)).toHaveLength(29);
    expect(long).toContain('*Hambúrgueres Especiais*');
    expect(long).not.toContain('Pão de batata');
    const short = logic.menuList(/^esfirra/i, { ...base, products: [item('e1', 'Esfirra de Carne', 'Esfirras', 10, 'Massa aberta com mussarela e carne. (Delivery: mínimo de 3 un.)'), item('e2', 'Esfirra Mista', 'Esfirras', 10, null, true)] });
    expect(short).toContain('• *Esfirra de Carne*: R$ 10,00. Massa aberta com mussarela e carne.');
    expect(short).toContain('Na entrega, o pedido mínimo é de 3 unidades.');
    const mixed = logic.menuList(/^hamb/i, { ...base, products: [...many, item('m', 'Mini Burguer', 'Hambúrgueres', 6, 'Mini. (mínimo de 3 un.)')] });
    expect(mixed).toContain('Pedido mínimo de 3 unidades: Mini Burguer.');
    expect(short).not.toMatch(/Mista|\(Delivery/);
    expect(logic.menuList(/^massa/i, { ...base, products: many })).toBeNull();
    const pizza = logic.menuList(/^pizza/i, { ...base, sizes: [{ id: 'g', label: 'Grande', active: true, prices: { p1: 80, p2: 60 } }], products: [item('p1', 'Lampião', 'Pizzas Premium', 25), item('p2', 'Calabresa', 'Pizzas Tradicionais', 20)] });
    expect(pizza).toContain('• Grande: de R$ 60,00 a R$ 80,00');
    expect(pizza).toContain('*Pizzas Premium*\nLampião');
    expect(pizza).toContain('*Pizzas Tradicionais*\nCalabresa');
  });
  it('conversas reais de 29/12: áudio com rótulo, pedido de outro número e IA fora do ar', () => {
    const audio = logic.withoutMediaLabel({ event: 'messages.received', data: { type: 'audio', message: 'Audio message' } });
    expect(audio.data.message).toBe('');
    expect(logic.withoutMediaLabel({ data: { type: 'text', message: 'audio message' } }).data.message).toBe('audio message');
    expect(logic.withoutMediaLabel({ data: { type: 'image', message: 'olha o comprovante' } }).data.message).toBe('olha o comprovante');
    expect(logic.orderMention('Olá! Gostaria de saber sobre o meu pedido #1001 (Ana Teste).')).toEqual({ number: 1001, name: 'Ana Teste' });
    expect(logic.orderMention('cadê meu pedido 1001')).toBeNull();
    const item = (id: string, name: string, category: string, price: number, description: string) => ({ id, name, category, categoryId: 'c', price, description, exhausted: false });
    const store = { isOpen: true, menuUrl: 'https://loja/cardapio', sizes: [{ id: 'g', label: 'Grande', active: true, prices: { p: 80 } }], products: [item('q', 'Quarteirola', 'Hambúrgueres', 30, 'Pão e carne.'), item('c', 'Costela', 'Hambúrgueres', 32, 'Pão e costela.'), item('d', 'Costela Duplo', 'Hambúrgueres', 40, 'Dois.'), item('p', 'Lampião', 'Pizzas Premium', 25, 'Costela desfiada.')] };
    expect(logic.itemAnswer('O quarteirola vem quais ingredientes ?', store)).toContain('*Quarteirola*: R$ 30,00\nPão e carne.');
    expect(logic.itemAnswer('o costela duplo vem o que', store)).not.toContain('R$ 32,00');
    expect(logic.itemAnswer('me fala da pizza lampiao', store)).toContain('• Grande: R$ 80,00');
    expect(logic.itemAnswer('meu pedido atrasou', store)).toBeNull();
  });
  it('modelo lento ou fora do ar não segura a resposta', async () => {
    const after = (ms: number, value: string, ok = true) => () => new Promise<string>((res, rej) => setTimeout(() => (ok ? res(value) : rej(new Error(value))), ms));
    const started: string[] = [];
    const spy = (name: string, task: () => Promise<string>) => () => { started.push(name); return task(); };
    // Rápido: o segundo nem começa
    expect(await logic.firstToAnswer([spy('a', after(5, 'a')), spy('b', after(5, 'b'))], 60)).toBe('a');
    expect(started).toEqual(['a']);
    expect(await logic.firstToAnswer([after(300, 'a'), after(5, 'b')], 20)).toBe('b');
    expect(await logic.firstToAnswer([after(5, '503', false), after(5, 'b')], 5_000)).toBe('b');
    await expect(logic.firstToAnswer([after(5, 'x', false), after(5, 'y', false)], 20)).rejects.toThrow();
  });
  it('entrega encerrada pelo painel vale só no dia', () => {
    const now = new Date('2026-12-29T22:00:00-03:00');
    expect(logic.deliveryPaused(now, '21:30', '2026-12-29T21:30:00-03:00')).toBe(true);
    expect(logic.deliveryPaused(now, '21:30', '2026-12-28T21:30:00-03:00')).toBe(false);
    expect(logic.deliveryPaused(now, null, null)).toBe(false);
  });
  it('conhece fidelidade, saldo, adicionais e mais pedidos', () => {
    const text = logic.buildSandubaContext({
      name: 'Sanduba do Del', address: null, phone: null, isOpen: true, deliveryPaused: true, menuUrl: 'https://loja/cardapio', now: new Date('2026-12-29T19:00:00-03:00'), storeInfo: '',
      deliveryEta: null, pickupEta: null, minOrder: 16, onlinePayment: true, cashback: { pct: 1, days: 15, balance: 3.5 }, zones: [], sizes: [],
      loyalty: { rewards: [{ at: 5, label: 'Batata grátis' }], returning_rewards: [{ at: 10, label: 'Batata de cortesia' }], double_weekdays: [2, 3] },
      extras: { items: [{ name: 'Bacon', price: 8, active: true }, { name: 'Maionese', price: 2, active: false }], products: ['b1'] }, top: ['b1', 'sumiu'],
      products: [{ id: 'b1', name: 'Texas', price: 32, category: 'Hambúrgueres', categoryId: 'c2', description: 'Pão e carne.', exhausted: false }],
    }, [], 'https://loja');
    for (const part of ['ENTREGA ENCERRADA', 'Saldo deste cliente: R$ 3,50', '5ª compra: Batata grátis', 'em dobro: terça e quarta', 'Mais pedidos: Texas.', 'Bacon R$ 8,00', '- Texas (+): R$ 32,00']) expect(text).toContain(part);
    expect(text).not.toContain('Maionese');
  });
});
