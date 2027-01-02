/**
 * Mensagens do WhatsApp do SANDUBA DO DEL (29/12): avisos do pedido e boas-vindas do robô.
 * Este arquivo existe duas vezes, IGUAIS (um teste cobra): src/lib/sandubaMessages.ts (prévia no painel)
 * e supabase/functions/sanduba-whatsapp/messages.ts (envia de verdade). Sem importações, de propósito.
 */
export interface MessageTemplate { enabled: boolean; text: string }

export interface MessageOrder {
  id: string;
  customer_name?: string | null;
  order_number: number | string;
  order_type?: string | null;
  notes?: string | null;
  status?: string | null;
  total: number | string;
  delivery_fee: number | string;
  payment_method: string;
  cash_change_for?: number | string | null;
  paid_at?: string | null;
  cashback_used?: number | string | null;
  address_street?: string | null;
  address_number?: string | null;
  address_neighborhood?: string | null;
  driver_name?: string | null;
  cancel_reason?: string | null;
  /** Cancelado em até 1 hora do pagamento online: o dinheiro volta sozinho (064). */
  refunding?: boolean;
  items?: { quantity: number; product_name: string }[];
}

export const SANDUBA_TEMPLATES: Record<'PAYMENT_LINK' | 'CONFIRMED' | 'PAID' | 'PREPARING' | 'READY' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED', MessageTemplate> = {
  // Só no pedido lançado pela equipe para pagar online (01/01): o link vai sozinho quando a operadora finaliza
  PAYMENT_LINK: {
    enabled: true,
    text: 'Olá, {nome}! Anotamos seu pedido *#{pedido}* no {loja}.\n\n{itens}\n\n{modalidade}\nTotal: *{total}*{cashback}\nPagamento: {pagamento}\n\nPara confirmar, pague por aqui: {link}\n\nAssim que o pagamento cair, seu pedido vai para a cozinha. Sem o pagamento no prazo, ele é cancelado sozinho.',
  },
  CONFIRMED: {
    enabled: true,
    text: 'Olá, {nome}! Recebemos seu pedido *#{pedido}* no {loja}.\n\n{itens}\n\n{modalidade}\nTotal: *{total}*{cashback}\nPagamento: {cobranca}\n\n{proximo_aviso}\n\nAcompanhe: {link}',
  },
  PAID: {
    enabled: true,
    text: '{nome}, pagamento confirmado! Recebemos *{total}* do seu pedido *#{pedido}*.\n\n{itens}\n\n{modalidade}\n\n{proximo_aviso}\n\nAcompanhe: {link}',
  },
  PREPARING: {
    enabled: true,
    text: '{nome}, seu pedido *#{pedido}* já está em preparo.\n{proximo_aviso}\n\nAcompanhe: {link}',
  },
  // Entrega também recebe (01/01, pedido do dono), quando a equipe toca em "Mandar para entrega"
  READY: {
    enabled: true,
    text: '{nome}, seu pedido *#{pedido}* está pronto{aviso_pronto}\n\nTotal: *{total}*\nPagamento: {cobranca}\n\nAcompanhe: {link_entrega}',
  },
  OUT_FOR_DELIVERY: {
    enabled: true,
    text: '{nome}, seu pedido *#{pedido}* saiu para entrega com {entregador}.\n\nTotal: *{total}*\nPagamento: {cobranca}\n\nAcompanhe: {link}',
  },
  // Não é enviada: fechar o turno conclui os pedidos e mandaria mensagem a todos de uma vez
  DELIVERED: { enabled: false, text: 'Pedido *#{pedido}* entregue. Obrigado pela preferência, {nome}. Bom apetite!' },
  CANCELLED: {
    enabled: true,
    text: '{nome}, seu pedido *#{pedido}* no {loja} foi cancelado.\nMotivo: {motivo}\n{devolucao}\n\nSe tiver alguma dúvida, é só responder esta mensagem.',
  },
  // O Mercado Pago confirmou a devolução (064)
  REFUNDED: {
    enabled: true,
    text: '{nome}, o valor de *{total}* do pedido *#{pedido}* no {loja} foi devolvido.\n{destino_devolucao}',
  },
};

const brl = (value: unknown) => `R$ ${(Number(value) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.')}`;
const PAYMENT: Record<string, string> = { PIX: 'PIX', DINHEIRO: 'Dinheiro', CARTAO_ENTREGA: 'Cartão', CARTAO_ONLINE: 'Cartão online', CREDITO: 'Cartão de crédito', DEBITO: 'Cartão de débito' };

export function sandubaVariables(order: MessageOrder, store: string, appUrl: string): Record<string, string> {
  const pickup = order.order_type === 'PICKUP';
  const dineIn = pickup && /^CONSUMIR NO LOCAL/i.test(order.notes?.trim() ?? '');
  const paid = !!order.paid_at;
  const where = dineIn ? 'na loja' : pickup ? 'na retirada' : 'na entrega';
  const label = PAYMENT[order.payment_method] ?? order.payment_method;
  const change = order.payment_method === 'DINHEIRO' && Number(order.cash_change_for) > 0 && !paid ? `, troco para ${brl(order.cash_change_for)}` : '';
  const address = [[order.address_street, order.address_number].filter((t) => t?.trim()).join(', '), order.address_neighborhood].filter((t) => t?.trim()).join(', ');
  const place = dineIn ? 'Para comer na loja' : pickup ? 'Para retirar na loja' : address;
  const fee = Number(order.delivery_fee) > 0 ? `taxa ${brl(order.delivery_fee)}` : 'sem taxa';
  const waiting = !['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].includes(order.status ?? '') && !(pickup && order.status === 'READY');
  return {
    nome: String(order.customer_name ?? '').trim().split(/\s+/)[0] || 'cliente',
    pedido: String(order.order_number),
    itens: (order.items ?? []).map((i) => `• ${i.quantity}x ${i.product_name}`).join('\n'),
    total: brl(order.total),
    taxa: brl(order.delivery_fee),
    cashback: Number(order.cashback_used) > 0 ? ` (já com ${brl(order.cashback_used)} de cashback)` : '',
    pagamento: label,
    troco: change,
    cobranca: paid ? `${label} (já pago)` : ['DINHEIRO', 'CARTAO_ENTREGA', 'CREDITO', 'DEBITO'].includes(order.payment_method) ? `${label} ${where}${change}` : label,
    endereco: place,
    modalidade: pickup ? place : `Entrega em: ${address} (${fee})`,
    entregador: order.driver_name?.trim() || 'nosso entregador',
    motivo: order.cancel_reason?.trim() ?? '',
    devolucao: order.refunding ? `O valor pago está voltando para você automaticamente. ${order.payment_method === 'PIX' ? 'Ele cai na conta que fez o PIX.' : 'No cartão, aparece na fatura.'}` : paid ? 'Sobre o valor já pago, fale com a gente por aqui.' : '',
    destino_devolucao: order.payment_method === 'PIX' ? 'O dinheiro voltou para a conta que fez o PIX.' : 'No cartão, a devolução aparece na fatura.',
    proximo_aviso: !waiting ? '' : pickup ? 'Avisamos por aqui quando estiver pronto.' : 'Avisamos por aqui quando sair para entrega.',
    aviso_pronto: pickup ? '. Pode buscar no balcão!' : ' e já vai sair para entrega.',
    link_entrega: pickup || !appUrl ? '' : `${appUrl.replace(/\/$/, '')}/#/pedido/${order.id}`,
    loja: store,
    link: appUrl ? `${appUrl.replace(/\/$/, '')}/#/pedido/${order.id}` : '',
  };
}

/** Troca {palavra} pelo valor; linha que ficou só com o rótulo ("Motivo:") some. */
export function renderSanduba(text: string, vars: Record<string, string>): string {
  return text.split('\n').filter((line) => {
    const keys = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
    if (!keys.length || keys.some((k) => !(k in vars) || vars[k])) return true;
    return !/^[\p{L}\s]*:?\s*$/u.test(line.replace(/\{\w+\}/g, ''));
  }).join('\n')
    .replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? vars[key]! : match))
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** Aviso que ficou para trás não vai mais: ligar o WhatsApp no meio da noite não manda mensagem atrasada. */
export const NOTICE_MAX_AGE_MIN = 30;
export function noticeSkipReason(event: string, status: string | null | undefined, ageMs: number): string | null {
  if (ageMs > NOTICE_MAX_AGE_MIN * 60_000) return 'Mensagem antiga: não enviada.';
  if (event === 'PAYMENT_LINK') return status === 'AWAITING_PAYMENT' ? null : 'O pedido não está mais esperando o pagamento: não enviada.';
  const passed: Record<string, string[]> = {
    CONFIRMED: ['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'], PAID: ['DELIVERED', 'CANCELLED'],
    PREPARING: ['READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'], READY: ['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'], OUT_FOR_DELIVERY: ['DELIVERED', 'CANCELLED'],
  };
  return passed[event]?.includes(status ?? '') ? 'O pedido já passou desta etapa: não enviada.' : null;
}

/** Primeira resposta do robô em cada conversa. closedText vazio = aberta. */
export function welcomeText(options: { store: string; menuUrl: string; name?: string | null; closedText?: string | null; deliveryPaused?: boolean }): string {
  const first = String(options.name ?? '').trim().split(/\s+/)[0] ?? '';
  const name = /^\p{L}{2,15}$/u.test(first) ? `, ${first.charAt(0).toUpperCase()}${first.slice(1).toLowerCase()}` : '';
  const lines = [`Olá${name}! Que bom ter você aqui no *${options.store}*.`, ''];
  if (options.closedText) {
    lines.push(options.closedText.startsWith('abre') ? `Agora estamos fechados: ${options.closedText}.` : 'Neste momento não estamos recebendo pedidos pelo cardápio.', '', 'Você já pode ver o cardápio completo, com fotos e preços:');
  } else {
    if (options.deliveryPaused) lines.push('As entregas de hoje já encerraram, mas você pode retirar ou comer na loja.', '');
    lines.push('Veja o cardápio completo, com fotos e preços, e faça seu pedido por aqui:');
  }
  lines.push(options.menuUrl, '', 'Se tiver alguma dúvida, é só escrever que eu te ajudo.');
  return lines.join('\n');
}

/** Só um cumprimento? Então as boas-vindas bastam e a IA nem é chamada. */
export function isGreetingOnly(text: string): boolean {
  const words = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length > 8) return false;
  return words.every((w) => /^(o+i+e*|ola+|opa+|e|ei+|a+i|hey|hello|alo+|bom|boa|boas|dia|tarde|noite|tudo|td|bem|blz|beleza|certo|com|vc|voce|voces|vcs|pessoal|gente|moco|moca|amigo|amiga|salve|por|favor|pfv|cardapio|menu|o|quero|queria|gostaria|de|ver|manda|me|mande|link|fazer|um|pedido|pedir)$/.test(w));
}
