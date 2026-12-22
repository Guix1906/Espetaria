import { Receipt } from './escpos.js';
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

/** Monta o cupom completo a partir de um registro da tabela print_queue. */
export function buildTicket(job, config) {
  const r = new Receipt(config.paperColumns);
  const sectorTitle = SECTOR_TITLES[job.sector] || job.sector;
  const payload = job.payload || {};

  // Sanduba: produção, conferência e via do motoboy saem no MESMO modelo (dois modelos confundiam o motoboy, 21/12)
  if (config.logo && job.origin === 'DELIVERY' && ['ORDER', 'DELIVERY_SUMMARY', 'DRIVER'].includes(job.kind)) {
    const tpl = resolveTemplates(config.templates)[job.sector === 'GRILL' ? 'GRILL' : 'KITCHEN'];
    const copies = job.kind === 'ORDER' ? Math.min(Math.max(Number(tpl.copies) || 1, 1), 3) : 1;
    for (let i = 0; i < copies; i++) brandedDeliveryTicket(r, job, config, tpl);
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

const ONLINE = { PIX: 'Pix', CARTAO_ONLINE: 'Cartão', CREDITO: 'Crédito', DEBITO: 'Débito' };
const ON_DELIVERY = { PIX: 'Pix', DINHEIRO: 'Dinheiro', CARTAO_ENTREGA: 'Cartão', CARTAO_ONLINE: 'Cartão online', CREDITO: 'Crédito', DEBITO: 'Débito' };

/**
 * Cupom de delivery das lojas com marca (LOGO_FILE, Sanduba do Del). A ORDEM é a que o motoboy já
 * conhece do sistema antigo (foto do dono, 21/12): PARA ENTREGA, previsão, Pedido grande, Itens com
 * preço, Cliente, Pagamento com "Não cobrar"/"Cobrar do cliente" e totais. A CARA é da loja: logo,
 * faixas pretas nos títulos e agradecimento (o dono não quer cópia). Tem bebida: aviso BEBIDA.
 */
export function brandedDeliveryTicket(r, job, config, tpl = {}) {
  const payload = job.payload || {};
  // Na produção os dados do cliente vêm de job.delivery; na conferência e na via do motoboy, do payload
  const d = { ...payload, ...(job.delivery || {}) };
  const pickup = isPickup(job);
  const dineIn = isDineIn({ ...job, delivery: d });
  const items = job.items || [];
  // Letra base em altura dupla: a normal ficava pequena para ler na rua (pedido do dono, 21/12)
  const BASE = 3;
  const section = (title) => r.size(1).feed(1).banner(title.toUpperCase(), { size: BASE }).size(BASE);

  if (job.is_reprint) r.align('center').invert().bold().line(' 2ª VIA ').bold(false).invert(false);
  r.align('center');
  if (config.logo) r.image(config.logo);
  r.bold().line(`* ${String(config.restaurantName || '').toUpperCase()} *`).bold(false);
  r.banner(dineIn ? 'CONSUMO LOCAL' : pickup ? 'RETIRADA' : 'PARA ENTREGA', { size: 2 }).size(BASE);
  const createdAt = d.created_at || job.created_at;
  r.line(formatDateFull(createdAt));
  const eta = etaRange(createdAt, pickup ? config.pickupEta : config.deliveryEta);
  if (eta) r.line(`${pickup ? 'Pronto' : 'Entrega'} prevista: ${eta}`.replace('Pronto prevista', 'Previsão'));
  r.size(2).bold().line(`PEDIDO ${job.order_number}`).bold(false).size(BASE);
  if (d.driver_name) r.bold().line(`Motoboy: ${d.driver_name}`).bold(false);
  r.align('left');

  section('Itens');
  items.forEach((item, index) => {
    const price = item.unit_price != null ? brl(item.unit_price * item.quantity) : '';
    const name = `(${item.quantity}) ${pizzaParts(item.name).title}`;
    r.bold();
    if (price && name.length + price.length + 1 <= r.columns) r.pair(name, price);
    else { r.line(name); if (price) r.pair('', price); }
    r.bold(false);
    flavorLines(r, item);
    if (tpl.show_doneness !== false && item.doneness) r.line(`   Ponto: ${DONENESS[item.doneness] || item.doneness}`);
    if (tpl.show_notes !== false && item.notes) r.bold().line(`   Obs: ${String(item.notes).toUpperCase()}`).bold(false);
    if (index < items.length - 1) r.align('center').size(1).line('--------').size(BASE).align('left');
  });
  const orderNotes = payload.order_notes || d.notes;
  if (orderNotes && !dineIn) r.feed(1).size(3).bold().line(`OBS: ${String(orderNotes).toUpperCase()}`).bold(false).size(BASE);
  // No lugar do carimbo vermelho: o motoboy não esquece a bebida
  if (hasDrink(job)) r.feed(1).align('center').size(2).bold().line('*** BEBIDA ***').bold(false).size(BASE).align('left');

  section('Cliente');
  r.line(`Nome: ${d.customer_name || job.customer_name || 'Cliente'}`);
  if (d.phone) r.line(`Telefone: ${formatPhone(d.phone)}`);
  const hood = d.address_neighborhood || payload.neighborhood;
  if (!pickup) {
    const address = [
      [d.address_street, d.address_number && `N ${d.address_number}`].filter(Boolean).join(', '),
      d.address_complement,
      d.address_reference && `Referência: ${d.address_reference}`,
      hood && `Bairro: ${hood}`,
    ].filter(Boolean).join(' - ');
    if (address) r.line(`Entrega: ${address}`);
  }

  if (d.payment_method) {
    section('Pagamento');
    const method = d.payment_method;
    r.line(`Forma de Pagamento: ${d.paid_at && ONLINE[method] ? `Online - ${ONLINE[method]}` : ON_DELIVERY[method] || method}`);
    if (d.paid_at) r.line('Pagamento já realizado');
    if (!d.paid_at && method === 'DINHEIRO' && d.cash_change_for) {
      r.line(`Troco para: ${brl(d.cash_change_for)}`);
      if (d.total != null) r.bold().line(`Levar de troco: ${brl(d.cash_change_for - d.total)}`).bold(false);
    }
    // PIX ainda sem confirmação não imprime aviso (pedido do dono, 03/11)
    const notice = d.paid_at ? 'Não cobrar do cliente' : method === 'PIX' ? '' : `Cobrar do cliente${d.total != null ? `: ${brl(d.total)}` : ''}`;
    if (notice) r.feed(1).align('center').size(3).invert().bold().line(` ${notice.toUpperCase()} `).bold(false).invert(false).size(1).align('left').feed(1).size(BASE);
  }
  if (d.total != null) {
    if (!d.payment_method) r.divider();
    if (d.subtotal != null) r.pair('Subtotal:', brl(d.subtotal));
    if (!pickup && d.delivery_fee != null) r.pair('Taxa de entrega:', brl(d.delivery_fee));
    const value = brl(d.total);
    r.divider().size(2).bold().line('TOTAL:'.padEnd(Math.max(7, Math.floor(r.columns / 2) - value.length)) + value).bold(false).size(BASE);
  }
  r.size(1).feed(1).align('center').line('Agradecemos a preferência!').line('Volte sempre!').align('left');
  if (job.kind === 'ORDER' && (tpl.beep || config.beepOnOrder)) r.beep();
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
