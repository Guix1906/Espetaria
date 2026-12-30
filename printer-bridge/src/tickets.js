import { DrawnReceipt } from './drawn.js';
import { Receipt, wrapTidy } from './escpos.js';
import { resolveTemplates } from './templates.js';

const SECTOR_TITLES = {
  GRILL: 'CHURRASQUEIRA',
  KITCHEN: 'COZINHA',
  BAR: 'BAR',
  NONE: 'EXPEDIÇÃO',
};

const DONENESS = {
  MAL_PASSADA: 'MAL PASSADA',
  AO_PONTO_PARA_MAL: 'AO PONTO P/ MAL',
  AO_PONTO: 'AO PONTO',
  AO_PONTO_PARA_BEM: 'AO PONTO P/ BEM',
  BEM_PASSADA: 'BEM PASSADA',
};

const PAYMENT = { PIX: 'PIX', DINHEIRO: 'DINHEIRO', CARTAO_ENTREGA: 'CARTÃO NA ENTREGA', CARTAO_ONLINE: 'CARTÃO ONLINE', CREDITO: 'CRÉDITO', DEBITO: 'DÉBITO' };

/** Retirada no local (pedido do cardápio sem entrega). */
const isPickup = (job) => (job.payload?.order_type || job.delivery?.order_type) === 'PICKUP';
/** Consumir no local: pedido sem entrega marcado na observação. */
const isDineIn = (job) => /^CONSUMIR NO LOCAL/i.test(String(job.delivery?.notes || job.payload?.order_notes || '').trim());
const localLine = (job) => (isDineIn(job) ? 'CONSUMIR NO LOCAL' : 'RETIRADA NO LOCAL');
const remoteTitle = (job) => `${isPickup(job) ? (isDineIn(job) ? 'CONSUMIR NO LOCAL' : 'RETIRADA') : 'DELIVERY'} #${job.order_number}`;

/** Consumo local (00074): pedido do cardapio para comer na loja, numa "mesa" interna 900+. */
const isLocalTableJob = (job) => Number(job.table_number) >= 900;
const tableTitle = (job) => (isLocalTableJob(job) ? 'CONSUMO LOCAL' : `MESA ${job.table_number ?? '-'}`);

const payLabel = (job, method) => (isPickup(job) && method === 'CARTAO_ENTREGA' ? (isDineIn(job) ? 'CARTÃO NO LOCAL' : 'CARTÃO NA RETIRADA') : PAYMENT[method] || method || '');

const brl = (value) => `R$ ${Number(value || 0).toFixed(2).replace('.', ',')}`;

/** Situação do pagamento para quem entrega: PIX confirmado não se cobra; PIX ainda sem confirmação não imprime aviso (pedido do dono, 03/11). */
export function paymentStatus(job, d) {
  if (!d.payment_method) return '';
  if (d.payment_method === 'PIX') return d.paid_at ? 'PIX PAGO - NÃO COBRAR' : '';
  return d.paid_at ? 'PAGO - NÃO COBRAR' : `COBRAR ${payLabel(job, d.payment_method)}`;
}

function formatTime(iso) {
  const date = iso ? new Date(iso) : new Date();
  return date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * Topo com a marca da loja (LOGO_FILE, ex.: Sanduba do Del): logo impressa e o nome grande.
 * Sem LOGO_FILE fica como sempre foi (Sabor da Carne: nome em negrito, tamanho normal).
 */
export function brandBlock(r, config, { logo = true } = {}) {
  r.align('center');
  if (config.logo && logo) r.image(config.logo).feed(1);
  if (!config.restaurantName) return r;
  if (config.logo) {
    r.size(2).bold().line(String(config.restaurantName).toUpperCase()).bold(false).size(1);
    if (config.restaurantTagline) r.line(config.restaurantTagline);
    return r;
  }
  return r.bold().line(config.restaurantName).bold(false);
}

function header(r, job, config) {
  r.align('center');
  brandBlock(r, config, { logo: job.kind !== 'CANCEL' });
  if (job.is_reprint) {
    r.invert().bold().line(` 2ª VIA `).bold(false).invert(false);
    if (job.reprint_reason) r.line(job.reprint_reason);
  }
}

function productionItems(r, items) {
  for (const item of items || []) {
    r.size(3).bold().line(`${item.quantity}x ${pizzaParts(item.name).title.toUpperCase()}`).bold(false).size(1);
    flavorLines(r, item, { size: 3 });
    if (item.doneness) r.bold().line(`   PONTO: [ ${DONENESS[item.doneness] || item.doneness} ]`).bold(false);
    if (item.notes) r.size(3).bold().line(`   *** OBS: ${String(item.notes).toUpperCase()} ***`).bold(false).size(1);
  }
}

/**
 * Pizza montada: "Pizza Família: Maria Bonita + Lampião" vira o tamanho na linha do item e
 * um sabor por linha com a fração (1/2, 1/3). Os demais itens saem como sempre.
 */
export function pizzaParts(name) {
  const m = /^Pizza (.+?): (.+)$/.exec(String(name || ''));
  if (!m) return { title: String(name ?? ''), flavors: [] };
  const list = m[2].split(' + ');
  return {
    title: `Pizza ${m[1]}${list.length > 1 ? ` (${list.length} sabores)` : ''}`,
    flavors: list.map((f) => (list.length > 1 ? `1/${list.length} ${f}` : `Sabor: ${f}`)),
  };
}

/** Sabores abaixo do item; size 3 = altura dupla (produção). */
function flavorLines(r, item, { size, upper = true } = {}) {
  const { flavors } = pizzaParts(item.name);
  if (!flavors.length) return;
  const before = r.currentSize;
  if (size) r.size(size);
  r.bold();
  for (const f of flavors) r.line(`   ${upper ? f.toUpperCase() : f}`);
  r.bold(false);
  if (size) r.size(before);
}

/**
 * Monta o cupom completo a partir de um registro da tabela print_queue. No Sanduba o texto sai em Roboto Mono (drawn.js);
 * se o desenho falhar, sai com a letra da impressora: pedido nunca fica sem papel.
 */
export function buildTicket(job, config) {
  if (config.logo && config.drawnText) {
    try {
      const receipt = composeTicket(new DrawnReceipt(config.paperColumns), job, config);
      receipt.toBuffer();
      return receipt;
    } catch (err) {
      console.warn('[cupom] Não deu para desenhar com a Roboto Mono; saindo com a letra da impressora:', err.message);
    }
  }
  return composeTicket(new Receipt(config.paperColumns), job, config);
}

function composeTicket(r, job, config) {
  const sectorTitle = SECTOR_TITLES[job.sector] || job.sector;
  const payload = job.payload || {};

  // Sanduba (modelo aprovado pelo dono em 23/12): cozinha recebe só o que preparar; conferência e motoboy, o cupom do cliente
  if (config.logo && job.kind === 'ORDER') {
    const tpl = resolveTemplates(config.templates)[job.sector === 'GRILL' ? 'GRILL' : 'KITCHEN'];
    const copies = Math.min(Math.max(Number(tpl.copies) || 1, 1), 3);
    for (let i = 0; i < copies; i++) brandedKitchenTicket(r, job, config, tpl);
    return r;
  }
  if (config.logo && job.origin === 'DELIVERY' && ['DELIVERY_SUMMARY', 'DRIVER'].includes(job.kind)) {
    brandedCustomerTicket(r, job, config);
    return r;
  }

  if (config.logo && job.kind === 'CANCEL') {
    brandedCancelTicket(r, job, config);
    return r;
  }

  if (config.logo && job.kind === 'BILL') {
    brandedBillTicket(r, job, config);
    return r;
  }

  // ORDER e expedição no layout Anota têm cabeçalho próprio
  const anotaSummary = job.kind === 'DELIVERY_SUMMARY' && resolveTemplates(config.templates).EXPEDICAO.layout === 'ANOTA_COMPLETO';
  if (job.kind !== 'ORDER' && !anotaSummary) header(r, job, config);

  if (job.kind === 'TEST') {
    r.align('center').size(2).bold().line('TESTE').bold(false).size(1)
      .line(`Setor: ${sectorTitle}`)
      .line(formatTime())
      .line(payload.requested_by ? `Solicitado por: ${payload.requested_by}` : '')
      .line('Acentuação: ÁÉÍÓÚ ÃÕ Ç ãõç ªº')
      .divider()
      .line('Se você lê este cupom, a impressora')
      .line('está conectada ao sistema.');
    return r.feed(3).cut();
  }

  if (job.kind === 'CANCEL') {
    r.align('center').invert().size(2).bold().line(' CANCELADO ').bold(false).size(1).invert(false)
      .line(sectorTitle);
    r.align('left').divider('=');
    r.size(2).bold().line(job.origin === 'DELIVERY' ? remoteTitle(job) : tableTitle(job)).bold(false).size(1);
    if (job.origin !== 'DELIVERY') r.line(`Pedido #${job.order_number}`);
    if (isLocalTableJob(job) && job.customer_name) r.line(`Cliente: ${job.customer_name}`);
    r.line(formatTime(job.created_at)).divider();
    r.bold().line('NÃO PREPARAR / RETIRAR:').bold(false);
    productionItems(r, job.items);
    r.divider();
    if (payload.reason) r.line(`Motivo: ${payload.reason}`);
    return r.feed(3).cut();
  }

  if (job.kind === 'BILL') return billTicket(r, job, config);
  // Delivery: o cupom geral do pedido já sai como via do entregador (vai na sacola)
  if (job.kind === 'DRIVER' || (job.kind === 'DELIVERY_SUMMARY' && !isPickup(job))) return driverTicket(r, job, config);

  if (job.kind === 'DELIVERY_SUMMARY') {
    const o = payload;
    const exp = resolveTemplates(config.templates).EXPEDICAO;
    if (exp.layout === 'ANOTA_COMPLETO') {
      const copies = Math.min(Math.max(Number(exp.copies) || 1, 1), 3);
      for (let i = 0; i < copies; i++) {
        anotaTicket(r, job, config, { ...exp, title: 'EXPEDIÇÃO' }, { complete: true, data: { customer_name: job.customer_name, ...o } });
        r.feed(3).cut();
      }
      return r;
    }
    r.align('center').size(2).bold().line(remoteTitle(job)).bold(false).size(1)
      .line('CUPOM DE EXPEDIÇÃO').line(formatTime(o.created_at || job.created_at));
    r.align('left').divider('=');
    r.bold().line(`CLIENTE: ${o.customer_name || job.customer_name || ''}`).bold(false);
    if (o.phone) r.line(`TEL: ${o.phone}`);
    if (isPickup(job)) {
      r.size(2).bold().line(localLine(job)).bold(false).size(1);
    } else {
      r.line(`END: ${o.address_street || ''}, ${o.address_number || ''}`);
      if (o.address_complement) r.line(`COMPL: ${o.address_complement}`);
      r.bold().line(`BAIRRO: ${o.address_neighborhood || ''}`).bold(false);
      if (o.address_reference) r.line(`REF: ${o.address_reference}`);
    }
    r.divider();
    for (const item of job.items || []) {
      r.pair(`${item.quantity}x ${pizzaParts(item.name).title}`.slice(0, config.paperColumns - 12), brl(item.unit_price * item.quantity));
      flavorLines(r, item);
      if (item.doneness) r.bold().line(`   PONTO: [ ${DONENESS[item.doneness] || item.doneness} ]`).bold(false);
      if (item.notes) r.bold().line(`   *** OBS: ${String(item.notes).toUpperCase()} ***`).bold(false);
    }
    r.divider();
    r.pair('Subtotal', brl(o.subtotal));
    if (!isPickup(job)) r.pair('Taxa de entrega', brl(o.delivery_fee));
    r.bold().size(3).pair('TOTAL', brl(o.total)).size(1).bold(false);
    r.divider();
    r.bold().line(`PAGAMENTO: ${payLabel(job, o.payment_method)}`).bold(false);
    if (paymentStatus(job, o)) r.bold().line(paymentStatus(job, o)).bold(false);
    if (o.payment_method === 'DINHEIRO' && o.cash_change_for) {
      r.line(`Troco para ${brl(o.cash_change_for)} (levar ${brl(o.cash_change_for - o.total)})`);
    }
    if (o.notes && !isDineIn({ delivery: o })) r.divider('=').bold().size(2).line(`OBS: ${String(o.notes).toUpperCase()}`).bold(false).size(1).divider('=');
    return r.feed(3).cut();
  }

  // Cupom de produção (ORDER), seguindo o modelo configurado no painel
  const templates = resolveTemplates(config.templates);
  const tpl = templates[job.sector] || { ...templates.KITCHEN, title: sectorTitle };
  const copies = Math.min(Math.max(Number(tpl.copies) || 1, 1), 3);
  for (let copy = 0; copy < copies; copy++) {
    productionTicket(r, job, config, tpl, templates.DELIVERY_LABEL);
  }
  return r;
}

const digits = (v) => String(v || '').replace(/\D/g, '');

/** "99984733215" -> "(99) 9 8473-3215"; número fora do padrão sai como veio. */
export function formatPhone(value) {
  let d = digits(value);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d[2]} ${d.slice(3, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return String(value || '');
}

/** Previsão a partir do tempo de Configurações ("40–55 min"): "21:24 - 21:39". */
export function etaRange(createdAt, eta) {
  const m = String(eta || '').match(/(\d+)\D+(\d+)/);
  const start = new Date(createdAt || NaN).getTime();
  if (!m || Number.isNaN(start)) return '';
  const at = (min) => new Date(start + min * 60000).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  return `${at(Number(m[1]))} - ${at(Number(m[2]))}`;
}

const DRINK = /\b(bebidas?|refri\w*|coca|guaran[aá]|fanta|sprite|pepsi|jesus|sucos?|[aá]gua|cervejas?|energ[eé]tico|ch[aá])(?![\p{L}])/iu;
/** O pedido leva bebida? Pelo setor, pelo nome/observação ou pela descrição do combo (job.drink_names). */
export function hasDrink(job) {
  return (job.items || []).some((i) => i.sector === 'BAR' || DRINK.test(`${i.name || ''} ${i.notes || ''}`) || (job.drink_names || []).includes(i.name));
}

/**
 * Tamanho normal nos cupons do Sanduba (pedido do dono, 30/12: "nem grande nem pequeno"): 5 no que se procura (faixa, pedido,
 * item, cliente, total) e 1 no resto. O 4 fica só na faixa DELIVERY e na CANCELADO.
 */
const strip = (r, text) => r.banner(text, { size: text.length <= r.fits(5) ? 5 : 1 });
/** "Nome ........ 32,00": o preço fica sempre na primeira linha, à direita; nome comprido continua embaixo. */
function priced(r, name, price) {
  if (name.length + price.length + 1 <= r.fits()) return r.pair(name, price);
  const [first, ...rest] = wrapTidy(name, r.fits() - price.length - 1);
  r.pair(first, price);
  for (const line of rest) r.line(`   ${line}`);
  return r;
}
/** Textos que o sistema põe na observação do pedido: não são recado do cliente para a cozinha. */
const SYSTEM_NOTE = /^(PEDIDO DO CLIENTE|CARDÁPIO ·|CONSUMO LOCAL ·|CONSUMIR NO LOCAL)/i;
const itemTitle = (name) => extraParts(pizzaParts(name).title.replace(/ \(\d+ sabores\)$/, '')).title;
/** "Texas (+ Bacon, 2x Ovo)" → produto e adicionais (formato de src/lib/extras.ts no site: não mudar um sem o outro). */
function extraParts(name) {
  const match = /^(.+) \(\+ ([^()]+)\)$/.exec(String(name || ''));
  return match ? { title: match[1], extras: match[2].split(', ') } : { title: String(name || ''), extras: [] };
}

function reprintMark(r, job) {
  if (!job.is_reprint) return;
  r.align('center').size(1).invert().bold().line(' 2ª VIA ').bold(false).invert(false);
  if (job.reprint_reason) r.line(job.reprint_reason);
}

/** Topo de todo cupom do Sanduba: a logo (pedido do dono, 28/12) e, se for o caso, o aviso de 2ª via. */
function brandTop(r, job, config) {
  r.align('center');
  if (config.logo) r.image(config.logo);
  reprintMark(r, job);
  return r.align('center');
}

/** Itens para a cozinha, com sabores, adicionais, ponto e observação em destaque. */
function kitchenItems(r, items) {
  items.forEach((item, index) => {
    r.size(5).bold().line(`${item.quantity}x ${itemTitle(item.name)}`).size(1);
    for (const flavor of pizzaParts(item.name).flavors) r.line(`     ${flavor}`);
    for (const extra of extraParts(item.name).extras) r.line(`   + ${extra.toUpperCase()}`);
    // O ponto sai sempre: o modelo padrão da cozinha vinha com ele desligado e ninguém via
    if (item.doneness) r.line(`     PONTO: ${DONENESS[item.doneness] || item.doneness}`);
    if (item.notes) r.invert().line(` OBS: ${String(item.notes).toUpperCase()} `).invert(false);
    r.bold(false).size(1);
    if (index < items.length - 1) r.divider();
  });
}

/** Cancelamento no Sanduba (28/12): mesmo visual dos outros cupons, com CANCELADO bem grande. */
export function brandedCancelTicket(r, job, config) {
  const local = isLocalTableJob(job) || (job.origin === 'DELIVERY' && isDineIn(job));
  const where = local ? 'CONSUMO LOCAL' : job.origin !== 'DELIVERY' ? `MESA ${job.table_number ?? '-'}` : isPickup(job) ? 'RETIRADA' : 'ENTREGA';
  brandTop(r, job, config);
  r.banner('CANCELADO', { size: 4 });
  r.align('center').size(5).bold().line(where === 'ENTREGA' ? 'DELIVERY' : where).line(`PEDIDO ${job.order_number}`).bold(false);
  const name = job.delivery?.customer_name || job.customer_name;
  if (name && (local || job.origin === 'DELIVERY')) r.size(1).line(name);
  r.size(1).align('left').pair(SECTOR_TITLES[job.sector] || 'COZINHA', formatTime(job.created_at).replace(',', '')).divider('=');
  r.bold().line('NÃO PREPARAR / RETIRAR:').bold(false).feed(1);
  kitchenItems(r, job.items || []);
  r.divider('=');
  if (job.payload?.reason) r.bold().line(`Motivo: ${job.payload.reason}`).bold(false);
  r.feed(2).cut();
}

/** O banco manda o total da mesa na segunda linha do garçom (ou do nome, no consumo local): sai do topo e vai para o fim do papel. */
function splitTotal(text) {
  const match = /^([\s\S]*?)\nVALOR TOTAL (R\$ [\d.,]+)\s*$/.exec(String(text || ''));
  return match ? { text: match[1].trim(), total: match[2] } : { text: String(text || ''), total: '' };
}

/** Pedido de entrega se reconhece de longe (pedido do dono, 29/12): a maior letra do cupom. */
const deliveryBanner = (r) => r.banner('DELIVERY', { size: 4 });

/** Cozinha do Sanduba: de onde é o pedido, o número e os itens com ponto e observação em destaque. Sem preço nem endereço. */
export function brandedKitchenTicket(r, job, config, tpl = {}) {
  const payload = job.payload || {};
  const local = isLocalTableJob(job) || (job.origin === 'DELIVERY' && isDineIn(job));
  const where = local ? 'CONSUMO LOCAL' : job.origin !== 'DELIVERY' ? `MESA ${job.table_number ?? '-'}` : isPickup(job) ? 'RETIRADA' : 'ENTREGA';
  const note = String(payload.order_notes || '').trim();
  const byCustomer = /^(PEDIDO DO CLIENTE|CARDÁPIO ·)/i.test(note);
  // A 2ª via da mesa junta todos os pedidos dela: não tem um número só (o banco manda o da mesa)
  const wholeTable = !!job.is_reprint && /^2ª VIA DE PRODUÇÃO/i.test(note);

  brandTop(r, job, config);
  const { text: name, total: localTotal } = splitTotal(job.delivery?.customer_name || job.customer_name);
  const { text: waiter, total: tableTotal } = splitTotal(payload.waiter);
  const grandTotal = tableTotal || localTotal;
  // Consumo no local só tem este papel (não sai a via do cliente): vai com o mesmo topo do cupom de entrega (26/12)
  if (isLocalTableJob(job)) {
    strip(r, where);
    r.align('center').size(5).bold().line(wholeTable ? 'TODOS OS PEDIDOS' : `PEDIDO ${job.order_number}`).bold(false).size(1).line(formatDateFull(job.created_at));
    r.size(1).align('left').divider('=');
    r.line('CLIENTE').size(5).bold().line(name || 'Cliente').bold(false).size(1).feed(1);
    r.pair('ITENS DO PEDIDO', SECTOR_TITLES[job.sector] || 'COZINHA').divider();
  } else {
    r.align('left').size(1).pair(SECTOR_TITLES[job.sector] || 'COZINHA', formatTime(job.delivery?.created_at || job.created_at).replace(',', ''));
    if (where === 'ENTREGA') deliveryBanner(r); else strip(r, where);
    r.align('center').size(5).bold().line(wholeTable ? 'TODOS OS PEDIDOS' : `PEDIDO ${job.order_number}`);
    if (job.origin === 'DELIVERY' || local) { if (name) r.line(name); r.bold(false); }
    else r.bold(false).size(1).line(byCustomer ? 'Pedido pelo celular do cliente' : waiter ? `Garçom: ${waiter}` : '');
    r.size(1).align('left').divider('=');
  }

  const items = job.items || [];
  kitchenItems(r, items);
  r.divider('=');
  // Em entrega/retirada a observação do pedido é recado para o motoboy (sai no cupom do cliente)
  if (note && !wholeTable && job.origin !== 'DELIVERY' && !SYSTEM_NOTE.test(note)) r.bold().line(`OBS DO PEDIDO: ${note.toUpperCase()}`).bold(false).divider('=');
  const total = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  // Fecho em duas colunas, com o total da mesa por último (pedidos do dono, 29 e 30/12)
  r.align('left').pair('Quantidade de itens', String(total));
  if (grandTotal) {
    r.divider().size(5).bold();
    priced(r, isLocalTableJob(job) || r.columns < 48 ? 'TOTAL' : 'TOTAL DA MESA', grandTotal);
    r.bold(false).size(1);
  }
  if (tpl.beep || config.beepOnOrder) r.beep();
  r.feed(2).cut();
}

/** Endereço no mapa: rua, número, bairro e cidade (Configurações). */
export function mapsUrl(d, city) {
  const place = [d.address_street, d.address_number, d.address_neighborhood, city].map((v) => String(v || '').trim()).filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
}

/**
 * Cupom do cliente no Sanduba (conferência do balcão e via do motoboy), na ordem em que é usado na rua:
 * pedido e horário, cliente, endereço completo, observação, COBRAR ou JÁ PAGO, itens e o mapa em QR Code.
 */
export function brandedCustomerTicket(r, job, config) {
  const payload = job.payload || {};
  const d = { ...payload, ...(job.delivery || {}) };
  const pickup = isPickup(job);
  const dineIn = isDineIn({ ...job, delivery: d });
  const small = (title) => r.align('left').size(1).line(title);

  brandTop(r, job, config);
  if (dineIn || pickup) strip(r, dineIn ? 'CONSUMO LOCAL' : 'RETIRADA NA LOJA'); else deliveryBanner(r);
  r.align('center').size(5).bold().line(`PEDIDO ${job.order_number}`).bold(false).size(1);
  const createdAt = d.created_at || job.created_at;
  const eta = etaRange(createdAt, pickup ? config.pickupEta : config.deliveryEta).replace(' - ', ' e ');
  r.line(eta ? `${pickup ? 'Pronto' : 'Entregar'} entre ${eta}` : formatDateFull(createdAt));
  if (eta) r.line(`Pedido feito em ${formatTime(createdAt).replace(',', ' às')}`);
  if (d.driver_name) r.bold().line(`Motoboy: ${d.driver_name}`).bold(false);
  r.size(1).align('left').divider('=');

  small('CLIENTE').size(5).bold().line(d.customer_name || job.customer_name || 'Cliente').bold(false).size(1);
  if (d.phone) r.line(formatPhone(d.phone));
  if (!pickup) {
    r.feed(1);
    small('ENDEREÇO').size(5).bold().line([d.address_street, d.address_number].filter(Boolean).join(', ') || '-').bold(false).size(1);
    const hood = d.address_neighborhood || payload.neighborhood;
    if (hood) r.bold().line(`Bairro: ${hood}`).bold(false);
    if (d.address_complement) r.line(`Complemento: ${d.address_complement}`);
    if (d.address_reference) r.line(`Referência: ${d.address_reference}`);
  }
  const note = String(d.notes || payload.order_notes || '').trim();
  if (note && !dineIn && !SYSTEM_NOTE.test(note)) r.feed(1).boxed(`OBS: ${note}`, { size: 1 });

  r.size(1).feed(1);
  const method = d.payment_method;
  if (d.paid_at) strip(r, 'JÁ PAGO - NÃO COBRAR');
  // PIX ainda sem confirmação não diz que está pago nem manda cobrar (pedido do dono, 03/11)
  else if (method && method !== 'PIX') {
    strip(r, d.total != null ? `COBRAR ${brl(d.total)}` : 'COBRAR NA ENTREGA');
    r.align('center').size(1).bold().line(payLabel(job, method)).bold(false);
    if (method === 'DINHEIRO' && d.cash_change_for) {
      r.line(`Troco para ${brl(d.cash_change_for)}${d.total != null ? `: levar ${brl(d.cash_change_for - d.total)}` : ''}`);
    }
  }
  r.size(1).feed(1);

  small('ITENS DO PEDIDO').divider();
  for (const item of job.items || []) {
    const price = item.unit_price != null ? Number(item.unit_price * item.quantity).toFixed(2).replace('.', ',') : '';
    r.size(5).bold();
    priced(r, `${item.quantity}x ${itemTitle(item.name)}`, price);
    r.bold(false).size(1);
    const { flavors } = pizzaParts(item.name);
    if (flavors.length) r.line(`   ${flavors.join('  +  ')}`);
    const { extras } = extraParts(item.name);
    if (extras.length) r.line(`   + ${extras.join(', ')}`);
    const extra = [item.doneness && (DONENESS[item.doneness] || item.doneness).toLowerCase(), item.notes].filter(Boolean).join(' - ');
    if (extra) r.line(`   ${extra}`);
  }
  const pieces = (job.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  r.divider().align('center').bold().line(`CONFERIR: ${pieces} ${pieces === 1 ? 'ITEM' : 'ITENS'}`).bold(false).align('left');
  // No lugar do carimbo vermelho: ninguém esquece a bebida
  if (hasDrink(job)) r.feed(1).align('center').size(5).bold().line(pickup ? 'TEM BEBIDA' : 'LEVAR BEBIDA').bold(false).align('left').size(1);
  r.divider();
  // Cashback usado no cardápio: o que falta para produtos + entrega darem o total
  const cashback = d.subtotal != null && d.total != null ? Number(d.subtotal) + Number(d.delivery_fee || 0) - Number(d.total) : 0;
  if (d.subtotal != null && (!pickup || cashback > 0.005)) r.pair('Produtos', brl(d.subtotal));
  if (!pickup && d.subtotal != null) r.pair('Entrega', brl(d.delivery_fee));
  if (cashback > 0.005) r.pair('Cashback usado', `- ${brl(cashback)}`);
  if (d.total != null) {
    if (d.subtotal != null && (!pickup || cashback > 0.005)) r.divider();
    r.size(5).bold().pair('TOTAL', brl(d.total)).bold(false).size(1);
  }
  if (method && (d.paid_at || method === 'PIX')) r.pair(d.paid_at ? 'Pago com' : 'Pagamento', payLabel(job, method));
  if (!pickup && d.address_street) {
    r.feed(1).align('center').qr(mapsUrl(d, config.city));
    for (const line of r.columns >= 48 ? ['Aponte a câmera para abrir o endereço no mapa'] : ['Aponte a câmera', 'para abrir no mapa']) r.line(line);
    r.align('left');
  }
  r.feed(2).cut();
}

/** Conta da mesa no Sanduba: o garçom entrega ao cliente. Total grande, quanto falta e divisão por pessoa. */
export function brandedBillTicket(r, job, config) {
  const o = job.payload || {};
  const num = (v) => Number(v || 0);
  const money = (v) => num(v).toFixed(2).replace('.', ',');

  brandTop(r, job, config);
  strip(r, isLocalTableJob(job) ? 'CONSUMO LOCAL' : `CONTA DA MESA ${job.table_number ?? '-'}`);
  r.align('center').size(1).line('Confira os itens antes de pagar').line(formatDateFull(job.created_at));
  r.align('left').divider('=');
  // "Mesa 7" é o nome automático da comanda sem cliente: não precisa repetir
  if (job.customer_name && !/^mesa \d+$/i.test(job.customer_name)) r.size(5).bold().line(job.customer_name).bold(false).size(1);
  const waiter = o.requested_by || o.waiter;
  if (waiter) r.line(`Atendimento: ${waiter}`);
  if (o.opened_at) r.line(`Mesa aberta em ${formatTime(o.opened_at).replace(',', ' às')}`);

  r.feed(1).line('CONSUMO').divider();
  for (const item of job.items || []) {
    r.size(5).bold();
    priced(r, `${item.quantity}x ${itemTitle(item.name)}`, money(num(item.unit_price) * num(item.quantity)));
    r.bold(false).size(1);
    const { flavors } = pizzaParts(item.name);
    if (flavors.length) r.line(`   ${flavors.join('  +  ')}`);
    const { extras } = extraParts(item.name);
    if (extras.length) r.line(`   + ${extras.join(', ')}`);
    if (num(item.quantity) > 1) r.line(`   ${brl(item.unit_price)} cada`);
  }
  r.divider();
  const paid = num(o.paid);
  const left = Math.max(num(o.total) - paid, 0);
  const hasExtraLines = num(o.service_fee) > 0 || num(o.discount) > 0;
  if (hasExtraLines) r.pair('Subtotal', brl(o.subtotal));
  if (num(o.service_fee) > 0) r.pair('Taxa de serviço', brl(o.service_fee));
  if (num(o.discount) > 0) r.pair('Desconto', `- ${brl(o.discount)}`);
  if (paid > 0) r.pair('Total', brl(o.total)).pair('Já pago', brl(paid));
  r.feed(1);
  strip(r, paid > 0 ? `FALTA PAGAR ${brl(left)}` : `TOTAL ${brl(o.total)}`);
  const people = num(o.people_count);
  // Com parte já paga não dá para saber quem falta: só o valor que resta
  if (people > 1 && !paid) r.align('center').bold().line(`${people} pessoas: ${brl(left / people)} cada`).bold(false);
  r.size(1);
  if (o.pix_key) r.feed(1).align('center').line('Pague com PIX. Chave:').size(5).bold().line(String(o.pix_key)).bold(false).size(1);
  r.feed(1).align('center').line('Obrigado pela preferência!').line('Não é documento fiscal').align('left');
  r.feed(2).cut();
}

/**
 * Delivery/retirada em UM cupom curto (economia de papel): itens + cliente,
 * endereço e pagamento juntos, sem etiqueta separada.
 */
export function compactDeliveryTicket(r, job, config, tpl) {
  const d = job.delivery || {};
  const payload = job.payload || {};
  const sector = SECTOR_TITLES[job.sector] || job.sector;
  if (job.is_reprint) r.align('center').bold().line('2ª VIA').bold(false);
  r.align('left').size(2).bold().line(remoteTitle(job)).bold(false).size(1);
  r.pair(sector, formatTime(d.created_at || job.created_at));
  r.divider();
  for (const item of job.items || []) {
    r.bold().line(`(${item.quantity}) ${pizzaParts(item.name).title}`).bold(false);
    flavorLines(r, item);
    if (tpl.show_doneness !== false && item.doneness) r.bold().line(`  Ponto: [ ${DONENESS[item.doneness] || item.doneness} ]`).bold(false);
    if (tpl.show_notes !== false && item.notes) r.bold().line(`  *** OBS: ${String(item.notes).toUpperCase()} ***`).bold(false);
  }
  const orderNotes = payload.order_notes || d.notes;
  if (orderNotes && !isDineIn(job)) r.divider('=').bold().line(`*** OBS DO PEDIDO: ${String(orderNotes).toUpperCase()} ***`).bold(false).divider('=');
  r.divider();
  const name = d.customer_name || job.customer_name || '';
  r.bold().line([name, d.phone].filter(Boolean).join(' - ')).bold(false);
  if (isPickup(job)) {
    r.bold().line(localLine(job)).bold(false);
  } else {
    const street = [d.address_street, d.address_number].filter(Boolean).join(', ');
    if (street) r.line([street, d.address_complement].filter(Boolean).join(' - '));
    const hood = d.address_neighborhood || payload.neighborhood;
    if (hood) r.bold().line(`Bairro: ${hood}`).bold(false);
    if (d.address_reference) r.line(`Ref: ${d.address_reference}`);
  }
  if (d.payment_method || d.total != null) {
    r.bold().pair(payLabel(job, d.payment_method), d.total != null ? brl(d.total) : '').bold(false);
    if (paymentStatus(job, d)) r.bold().line(paymentStatus(job, d)).bold(false);
    if (d.payment_method === 'DINHEIRO' && d.cash_change_for) {
      r.line(`Troco p/ ${brl(d.cash_change_for)}${d.total != null ? ` (levar ${brl(d.cash_change_for - d.total)})` : ''}`);
    }
  }
  if (tpl.beep || config.beepOnOrder) r.beep();
  r.feed(2).cut();
}

function productionTicket(r, job, config, tpl, label) {
  if (job.origin === 'DELIVERY') {
    compactDeliveryTicket(r, job, config, tpl);
    return;
  }
  if (tpl.layout === 'ANOTA_PRODUCAO' || tpl.layout === 'ANOTA_COMPLETO') {
    anotaTicket(r, job, config, tpl, { complete: tpl.layout === 'ANOTA_COMPLETO', data: job.delivery });
    if (tpl.beep || config.beepOnOrder) r.beep();
    r.feed(3).cut();
    if (job.origin === 'DELIVERY' && label.enabled) deliveryLabel(r, job, config, label);
    return;
  }
  const payload = job.payload || {};
  header(r, job, { ...config, restaurantName: tpl.show_restaurant_name ? config.restaurantName : '' });
  r.align('center').size(2).bold().line(tpl.title).bold(false).size(1);
  r.align('left').divider('=');
  if (job.origin === 'DELIVERY') {
    r.size(2).bold().line(remoteTitle(job)).bold(false).size(1);
    r.line(`Cliente: ${job.customer_name || ''}`);
    const hood = job.delivery?.address_neighborhood || payload.neighborhood;
    if (isPickup(job)) r.bold().line(localLine(job)).bold(false);
    else if (hood) r.line(`Bairro: ${hood}`);
  } else {
    r.size(2).bold().line(tableTitle(job)).bold(false).size(1);
    r.pair(`Pedido #${job.order_number}`, tpl.show_waiter && payload.waiter ? `Garçom: ${payload.waiter}` : '');
    if (job.customer_name) r.line(`Cliente: ${job.customer_name}`);
  }
  if (tpl.show_time) r.line(formatTime(job.created_at));
  r.divider();
  for (const item of job.items || []) {
    r.size(Number(tpl.item_size) || 3).bold().line(`${item.quantity}x ${pizzaParts(item.name).title.toUpperCase()}`).bold(false).size(1);
    flavorLines(r, item, { size: 3 });
    if (tpl.show_doneness !== false && item.doneness) r.bold().line(`   PONTO: [ ${DONENESS[item.doneness] || item.doneness} ]`).bold(false);
    if (tpl.show_notes !== false && item.notes) r.size(3).bold().line(`   *** OBS: ${String(item.notes).toUpperCase()} ***`).bold(false).size(1);
  }
  const orderNotes = payload.order_notes || job.delivery?.notes;
  if (tpl.show_notes !== false && orderNotes) r.divider('=').bold().size(2).line(`OBS: ${String(orderNotes).toUpperCase()}`).bold(false).size(1).divider('=');
  r.divider();
  if (tpl.footer) r.align('center').line(tpl.footer).align('left');
  if (tpl.beep || config.beepOnOrder) r.beep();
  r.feed(3).cut();

  // Etiqueta de delivery: destacável, vai grudada na embalagem deste setor
  if (job.origin === 'DELIVERY' && label.enabled) deliveryLabel(r, job, config, label);
}

/** Conta da mesa para o cliente conferir (não é documento fiscal). */
export function billTicket(r, job, config) {
  const o = job.payload || {};
  const num = (v) => Number(v || 0);
  r.align('center').size(2).bold().line(tableTitle(job)).bold(false).size(1)
    .bold().line('CONTA PARA CONFERÊNCIA').bold(false)
    .line(formatDateFull(job.created_at));
  r.align('left').divider('=');
  if (job.customer_name) r.line(`Cliente: ${job.customer_name}`);
  if (o.waiter) r.line(`Garçom: ${o.waiter}`);
  if (o.opened_at) r.line(`Aberta em: ${formatTime(o.opened_at)}`);
  r.divider();
  for (const item of job.items || []) {
    const price = brl(num(item.unit_price) * num(item.quantity));
    r.pair(`${item.quantity}x ${pizzaParts(item.name).title}`.slice(0, config.paperColumns - price.length - 1), price);
    flavorLines(r, item, { upper: false });
    if (num(item.quantity) > 1) r.line(`   (${brl(item.unit_price)} cada)`);
    if (item.notes) r.line(`   (Obs: ${item.notes})`);
  }
  r.divider();
  r.pair('Subtotal', brl(o.subtotal));
  if (num(o.service_fee) > 0) r.pair('Taxa de serviço', brl(o.service_fee));
  if (num(o.discount) > 0) r.pair('Desconto', `- ${brl(o.discount)}`);
  r.bold().pair('TOTAL', brl(o.total)).bold(false);
  if (num(o.paid) > 0) {
    r.pair('Já pago', brl(o.paid));
    r.bold().pair('FALTA PAGAR', brl(Math.max(num(o.total) - num(o.paid), 0))).bold(false);
  }
  const people = num(o.people_count);
  if (people > 1) r.line(`Dividido por ${people}: ${brl(num(o.total) / people)} cada`);
  if (o.pix_key) r.divider().line(`PIX: ${o.pix_key}`);
  r.divider().align('center').line('Não é documento fiscal').line('Obrigado pela preferência!');
  return r.feed(3).cut();
}

/** Via do entregador: sai no "Saiu para entrega", com o nome do motoboy e o pedido completo. */
export function driverTicket(r, job, config) {
  const o = job.payload || {};
  r.align('center').size(2).bold().line(remoteTitle(job)).bold(false).size(1)
    .bold().line('VIA DO ENTREGADOR').bold(false)
    .line(formatDateFull(o.dispatched_at || job.created_at));
  r.align('left').divider('=');
  r.size(2).bold().line(`MOTOBOY: ${o.driver_name || '________'}`).bold(false).size(1);
  r.divider();
  r.bold().line(`CLIENTE: ${o.customer_name || job.customer_name || ''}`).bold(false);
  if (o.phone) r.bold().line(`TEL: ${o.phone}`).bold(false);
  r.line(`END: ${o.address_street || ''}, ${o.address_number || ''}`);
  if (o.address_complement) r.line(`COMPL: ${o.address_complement}`);
  r.size(2).bold().line(`BAIRRO: ${o.address_neighborhood || ''}`).bold(false).size(1);
  if (o.address_reference) r.line(`REF: ${o.address_reference}`);
  r.divider();
  for (const item of job.items || []) {
    const price = brl(Number(item.unit_price || 0) * Number(item.quantity || 0));
    r.pair(`${item.quantity}x ${pizzaParts(item.name).title}`.slice(0, config.paperColumns - price.length - 1), price);
    flavorLines(r, item, { upper: false });
    if (item.notes) r.bold().line(`   *** OBS: ${String(item.notes).toUpperCase()} ***`).bold(false);
  }
  if (o.notes) r.divider('=').bold().line(`OBS DO PEDIDO: ${String(o.notes).toUpperCase()}`).bold(false).divider('=');
  r.divider();
  r.pair('Subtotal', brl(o.subtotal));
  r.pair('Taxa de entrega', brl(o.delivery_fee));
  r.bold().size(2).pair('TOTAL', brl(o.total)).size(1).bold(false);
  r.divider();
  r.bold().line(`PAGAMENTO: ${payLabel(job, o.payment_method)}`).bold(false);
  if (paymentStatus(job, o)) r.align('center').invert().size(2).bold().line(` ${paymentStatus(job, o)} `).bold(false).size(1).invert(false).align('left');
  if (o.payment_method === 'DINHEIRO' && o.cash_change_for) {
    r.bold().line(`Troco para ${brl(o.cash_change_for)} - levar ${brl(o.cash_change_for - o.total)}`).bold(false);
  }
  r.divider().feed(2).line('Recebido por: ______________________').feed(1).line('Horário da entrega: ____:____');
  return r.feed(3).cut();
}

function formatDateFull(iso) {
  const date = iso ? new Date(iso) : new Date();
  return date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');
}

/**
 * Layout no estilo Anota AI (fotos enviadas pela loja):
 *  - Produção: modalidade, data, loja, "Pedido N" grande e itens "(1) Nome" sem preço
 *  - Completo: + preços por item, bloco Cliente, Pagamento, Subtotal e Total
 */
export function anotaTicket(r, job, config, tpl, { complete, data }) {
  const d = data || {};
  const payload = job.payload || {};
  const modality = job.origin !== 'DELIVERY' ? (isLocalTableJob(job) ? 'CONSUMO LOCAL (CARDÁPIO)' : 'CONSUMO NO LOCAL') : isPickup(job) ? localLine(job) : 'PARA ENTREGA';
  if (job.is_reprint) {
    r.align('center').invert().bold().line(' 2ª VIA ').bold(false).invert(false);
    if (job.reprint_reason) r.line(job.reprint_reason);
  }
  // Via do cliente (completa) abre com a marca; a de produção fica enxuta
  if (complete && config.logo && tpl.show_restaurant_name !== false) brandBlock(r, config).feed(1);
  r.align('center').divider('=').line(modality).divider('=');
  if (tpl.show_time !== false) r.line(formatDateFull(d.created_at || job.created_at));
  if (tpl.show_restaurant_name !== false && !(complete && config.logo)) r.line(config.restaurantName);
  r.divider('=');
  r.size(2).bold().line(`Pedido ${job.order_number}`).bold(false).size(1);
  if (job.origin !== 'DELIVERY') {
    if (isLocalTableJob(job)) r.size(2).bold().line(String(job.customer_name || 'Cliente')).bold(false).size(1);
    else r.line(`Mesa ${job.table_number ?? '-'}`);
    if (tpl.show_waiter !== false && payload.waiter) r.line(`Garçom: ${payload.waiter}`);
  }
  if (tpl.title) r.line(`[ ${tpl.title} ]`);
  r.align('left').divider();
  r.size(complete ? 1 : 3).line('Itens').size(1).feed(1);
  const items = job.items || [];
  items.forEach((item, index) => {
    const name = `(${item.quantity}) ${pizzaParts(item.name).title}`;
    const price = complete && item.unit_price != null ? brl(item.unit_price * item.quantity) : '';
    if (Number(tpl.item_size) === 3 && !complete) r.size(3).bold().line(name).bold(false).size(1);
    else if (price) r.pair(name.slice(0, config.paperColumns - price.length - 1), price);
    else r.line(name);
    flavorLines(r, item, complete ? {} : { size: 3 });
    if (tpl.show_doneness !== false && item.doneness) r.bold().line(`    Ponto: [ ${DONENESS[item.doneness] || item.doneness} ]`).bold(false);
    if (tpl.show_notes !== false && item.notes) {
      if (!complete) {
        r.size(3).bold().line(`   *** OBS: ${String(item.notes).toUpperCase()} ***`).bold(false).size(1);
      } else {
        r.bold().line(`   *** OBS: ${String(item.notes).toUpperCase()} ***`).bold(false);
      }
    }
    if (index < items.length - 1) r.align('center').line('--------').align('left');
  });
  const orderNotes = payload.order_notes || d.notes;
  if (tpl.show_notes !== false && orderNotes) r.divider('=').bold().size(2).line(`OBS: ${String(orderNotes).toUpperCase()}`).bold(false).size(1).divider('=');

  if (complete) {
    const name = d.customer_name || job.customer_name;
    if (name || d.phone) {
      r.divider().line('Cliente').feed(1);
      if (name) r.line(`Nome: ${name}`);
      if (d.phone) r.line(`Telefone: ${d.phone}`);
      if (d.address_street) r.line(`Endereço: ${d.address_street}, ${d.address_number || ''}`);
      if (d.address_complement) r.line(`Compl.: ${d.address_complement}`);
      if (d.address_neighborhood) r.line(`Bairro: ${d.address_neighborhood}`);
      if (d.address_reference) r.line(`Ref.: ${d.address_reference}`);
    }
    if (d.payment_method) {
      r.divider().line('Pagamento').feed(1);
      r.line(`Forma de Pagamento: ${payLabel(job, d.payment_method)}`);
      if (d.payment_method === 'DINHEIRO' && d.cash_change_for) {
        r.line(`Troco para: ${brl(d.cash_change_for)}`);
        if (d.total != null) r.bold().line(`Levar troco: ${brl(d.cash_change_for - d.total)}`).bold(false);
      }
      if (paymentStatus(job, d)) r.divider().align('center').bold().line(`* ${paymentStatus(job, d)} *`).bold(false).align('left');
    }
    if (d.total != null) {
      r.divider();
      if (d.subtotal != null) r.pair('Subtotal:', brl(d.subtotal));
      if (d.delivery_fee) r.pair('Taxa de entrega:', brl(d.delivery_fee));
      r.bold().pair('Total:', brl(d.total)).bold(false);
    }
  }
  r.divider();
  if (tpl.footer) r.align('center').line(tpl.footer).align('left');
}

/** Etiqueta para identificar a embalagem e organizar a logística de entrega. */
export function deliveryLabel(r, job, config, label) {
  const d = job.delivery || {};
  const sector = SECTOR_TITLES[job.sector] || job.sector;
  r.align('center').invert().size(2).bold().line(` ${remoteTitle(job)} `).bold(false).size(1).invert(false);
  r.line(`Embalagem: ${sector}`);
  r.align('left').divider('=');
  r.size(3).bold().line(String(d.customer_name || job.customer_name || '').toUpperCase()).bold(false).size(1);
  if (label.show_phone && d.phone) r.bold().line(`TEL: ${d.phone}`).bold(false);
  if (isPickup(job)) {
    r.size(3).bold().line(localLine(job)).bold(false).size(1);
  } else if (label.show_address) {
    r.line(`END: ${d.address_street || ''}, ${d.address_number || ''}`);
    if (d.address_complement) r.line(`COMPL: ${d.address_complement}`);
    r.size(3).bold().line(`BAIRRO: ${d.address_neighborhood || job.payload?.neighborhood || ''}`).bold(false).size(1);
  }
  if (label.show_reference && d.address_reference) r.line(`REF: ${d.address_reference}`);
  if (label.show_payment && d.payment_method) {
    r.divider().bold().line(`PAGAMENTO: ${payLabel(job, d.payment_method)}`).bold(false);
    if (d.payment_method === 'DINHEIRO' && d.cash_change_for) r.line(`Troco para ${brl(d.cash_change_for)}`);
  }
  if (label.show_total && d.total != null) r.bold().pair('TOTAL DO PEDIDO', brl(d.total)).bold(false);
  r.divider();
  if (label.footer) r.align('center').line(label.footer).align('left');
  r.line(formatTime(job.created_at));
  r.feed(3).cut();
}
