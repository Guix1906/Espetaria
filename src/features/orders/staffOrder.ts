/** Pedido lançado no painel pela atendente (cliente que pediu pelo WhatsApp). Regras puras e testadas. */
import { extrasFromName, splitExtras } from '../../lib/extras';
import { isPizzaItemName, pizzaChoiceFromName } from '../../lib/pizza';
import type { CartItem } from '../../stores/useCartStore';
import type { DeliveryOrder, DeliveryPaymentMethod, MenuExtras, PizzaSize, Product } from '../../types/domain';

export type StaffOrderType = 'DELIVERY' | 'PICKUP' | 'LOCAL';
/** PIX_LINK e CARD_LINK: o cliente paga pelo link e só então vai para a cozinha. PIX_OK: comprovante já conferido (só ao editar, ou com o pagamento online desligado). */
export type StaffPayment = 'DINHEIRO' | 'CARTAO_ENTREGA' | 'PIX_LINK' | 'CARD_LINK' | 'PIX_OK';

export interface StaffOrderForm {
  type: StaffOrderType;
  phone: string;
  name: string;
  street: string;
  number: string;
  neighborhood: string;
  complement: string;
  reference: string;
  notes: string;
  payment: StaffPayment | null;
  changeFor: string;
}

export const EMPTY_FORM: StaffOrderForm = {
  type: 'DELIVERY', phone: '', name: '', street: '', number: '', neighborhood: '', complement: '', reference: '', notes: '', payment: null, changeFor: '',
};

/** Só dígitos, sem o 55 do Brasil. */
export const phoneDigits = (value: string) => value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

/** Número que veio do WhatsApp: celular antigo ainda chega sem o nono dígito, e o cadastro da loja tem sempre 11. */
export const fullMobile = (value: string) => phoneDigits(value).replace(/^(\d{2})([6-9]\d{7})$/, '$19$2');

/** Pedido começado pela conversa: endereço e pagamento já digitados voltam se a atendente fechar para conferir a mensagem. */
export const DRAFT_HOURS = 12;
export function readDraft(raw: string | null, now = Date.now()): StaffOrderForm | null {
  try {
    const saved = JSON.parse(raw ?? 'null') as { at?: number; form?: StaffOrderForm } | null;
    return saved?.form && now - (saved.at ?? 0) < DRAFT_HOURS * 3600000 ? { ...EMPTY_FORM, ...saved.form } : null;
  } catch { return null; }
}

/** "(99) 98409-9309" enquanto digita. */
export function maskPhoneInput(value: string): string {
  const d = phoneDigits(value).slice(0, 11);
  if (d.length <= 2) return d;
  const cut = d.length > 10 ? 7 : 6;
  return `(${d.slice(0, 2)}) ${d.slice(2, cut)}${d.length > cut ? `-${d.slice(cut)}` : ''}`;
}

export const parseMoney = (value: string): number | null => {
  const clean = value.trim().replace(/[R$\s]/g, '');
  if (!clean) return null;
  const n = Number(clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean);
  return Number.isFinite(n) ? n : NaN;
};

export interface Totals { subtotal: number; fee: number; cashback: number; total: number }

const cents = (v: number) => Math.round(v * 100) / 100;
export function orderTotals(items: Pick<CartItem, 'product' | 'quantity'>[], fee: number, cashback = 0): Totals {
  const subtotal = cents(items.reduce((s, i) => s + i.product.price * i.quantity, 0));
  return { subtotal, fee, cashback, total: cents(subtotal + fee - cashback) };
}

/** O que falta para poder enviar; null = tudo certo. A ordem é a da tela, de cima para baixo. */
export function missingField(form: StaffOrderForm, items: unknown[], totals: Totals, zones: string[], minDelivery: number): string | null {
  if (!items.length) return 'Escolha pelo menos um item.';
  const phone = phoneDigits(form.phone);
  // Sem número pode (01/01, pedido do dono); pela metade não, senão o aviso vai para outra pessoa
  if (phone && (phone.length < 10 || phone.length > 11)) return 'Confira o WhatsApp do cliente, com DDD, ou apague o número.';
  if (form.name.trim().length < 2) return 'Informe o nome do cliente.';
  if (form.type === 'DELIVERY') {
    if (!zones.includes(form.neighborhood)) return 'Escolha o bairro.';
    if (form.street.trim().length < 3) return 'Informe a rua.';
    if (!form.number.trim()) return 'Informe o número da casa (ou S/N).';
    if (totals.subtotal < minDelivery) return `O pedido mínimo para entrega é de R$ ${minDelivery.toFixed(2).replace('.', ',')}, sem contar a taxa.`;
  }
  if (form.type === 'LOCAL') return null;
  if (!form.payment) return 'Escolha a forma de pagamento.';
  if (form.payment === 'DINHEIRO') {
    const change = parseMoney(form.changeFor);
    if (change !== null && !(change >= totals.total)) return 'O troco precisa ser para um valor maior que o total.';
  }
  return null;
}

/** Corpo da RPC place_staff_order. O preço quem calcula é o banco. */
export function staffOrderPayload(form: StaffOrderForm, items: CartItem[], key: string, cashback = 0) {
  const delivery = form.type === 'DELIVERY';
  const method: DeliveryPaymentMethod | undefined = form.type === 'LOCAL' || !form.payment ? undefined : form.payment === 'CARD_LINK' ? 'CARTAO_ONLINE' : form.payment === 'PIX_LINK' || form.payment === 'PIX_OK' ? 'PIX' : form.payment;
  const change = form.payment === 'DINHEIRO' ? parseMoney(form.changeFor) : null;
  return {
    order_type: form.type,
    idempotency_key: key,
    customer_name: form.name.trim(),
    phone: phoneDigits(form.phone),
    notes: form.notes.trim() || null,
    ...(delivery ? {
      address_street: form.street.trim(), address_number: form.number.trim(), address_neighborhood: form.neighborhood,
      address_complement: form.complement.trim() || null, address_reference: form.reference.trim() || null,
    } : {}),
    ...(method ? { payment_method: method, pix_received: form.payment === 'PIX_OK', cash_change_for: change } : {}),
    ...(cashback > 0 && form.type !== 'LOCAL' ? { cashback } : {}),
    items: items.map((i) => ({ product_id: i.product.id, quantity: i.quantity, doneness: i.doneness, notes: i.notes, pizza: i.product.pizza, extras: i.product.extras })),
  };
}

/** Só enquanto está em produção (mesma regra do banco, 042). */
export const isEditableOrder = (order: Pick<DeliveryOrder, 'status'>) => ['PENDING', 'CONFIRMED', 'PREPARING'].includes(order.status);

/** Pedido que já entrou → formulário para editar. */
export function editForm(order: DeliveryOrder): StaffOrderForm {
  const change = order.cash_change_for;
  return {
    type: order.order_type === 'PICKUP' ? 'PICKUP' : 'DELIVERY',
    phone: maskPhoneInput(order.phone), name: order.customer_name,
    street: order.address_street ?? '', number: order.address_number ?? '', neighborhood: order.address_neighborhood ?? '',
    complement: order.address_complement ?? '', reference: order.address_reference ?? '', notes: order.notes ?? '',
    // Pago online não muda de forma: o valor aqui só libera o botão
    payment: order.paid_at ? 'PIX_OK' : order.payment_method === 'DINHEIRO' || order.payment_method === 'CARTAO_ENTREGA' ? order.payment_method : null,
    changeFor: change ? String(change).replace('.', ',') : '',
  };
}

/** Itens do pedido no formato da sacola, com o nome e o preço combinados. O id é o do item no banco. */
export function editCart(order: DeliveryOrder, products: Product[], sizes?: PizzaSize[] | null, menuExtras?: MenuExtras | null): CartItem[] {
  return order.items.map((i) => {
    const base = products.find((p) => p.id === i.product_id);
    const pizza = isPizzaItemName(i.product_name) ? pizzaChoiceFromName(i.product_name, products, sizes) : null;
    const extras = pizza ? null : extrasFromName(i.product_name, menuExtras);
    return {
      id: i.id, quantity: i.quantity, doneness: i.doneness ?? null, notes: i.notes ?? null,
      product: { ...(base ?? ({ id: i.product_id, active: false } as Product)), name: i.product_name, price: i.unit_price, ...(pizza ? { pizza } : {}), ...(extras?.length ? { extras } : {}) },
    };
  });
}

/** Produto, tamanho ou adicional que saiu do cardápio: dá para mudar a quantidade ou tirar, mas não reabrir as opções. */
export const canReopen = (item: CartItem) =>
  item.product.active && (!isPizzaItemName(item.product.name) || !!item.product.pizza) && (!splitExtras(item.product.name).extras.length || !!item.product.extras?.length);

/** "PIX já recebido" marcado pela equipe (058): pode estar errado e ser corrigido. O que o Mercado Pago confirmou não muda. */
export const isHandMarkedPix = (order: DeliveryOrder) => !!order.paid_at && order.payment_method === 'PIX' && !(order as { pix_provider_id?: string | null }).pix_provider_id;

/** Pedido pago não muda de valor (o banco também recusa); corrigido para dinheiro ou maquininha, deixa de estar pago. */
export function paidProblem(order: DeliveryOrder, total: number, payment: StaffPayment | null = 'PIX_OK'): string | null {
  if (isHandMarkedPix(order) && payment !== 'PIX_OK') return null;
  const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;
  return order.paid_at && Math.abs(order.total - total) > 0.004
    ? `Este pedido já está pago (${brl(order.total)}) e ficaria em ${brl(total)}. Para acrescentar, lance outro pedido; para diminuir, cancele, devolva o valor e lance de novo.`
    : null;
}

/** Corpo da RPC edit_delivery_order: item igual ao do pedido vai com o id (mantém o preço combinado); o resto entra como novo. */
export function editOrderPayload(order: DeliveryOrder, form: StaffOrderForm, items: CartItem[]) {
  const { idempotency_key: _key, items: lines, ...rest } = staffOrderPayload(form, items, '');
  return {
    ...rest,
    items: lines.map((line, index) => {
      const item = items[index]!;
      const old = order.items.find((i) => i.id === item.id);
      return old && old.product_id === item.product.id && old.product_name === item.product.name ? { id: old.id, ...line } : line;
    }),
  };
}

export interface StaffOrderResult { id?: string; order_number: number; total: number; awaiting_payment: boolean; duplicate: boolean }

/** Formas de pagamento da tela. Com o pagamento online ligado, PIX e cartão em pedido novo só pelo link (01/01, pedido do dono). */
export function paymentOptions({ type, editing, online, card }: { type: StaffOrderType; editing: boolean; online: boolean; card: boolean }): { id: StaffPayment; label: string; hint: string }[] {
  const delivery = type === 'DELIVERY';
  const link = online && !editing;
  return [
    ...(link ? [{ id: 'PIX_LINK' as const, label: 'PIX pelo link', hint: 'Vai para a cozinha quando pagar' }] : []),
    ...(link && card ? [{ id: 'CARD_LINK' as const, label: 'Cartão pelo link', hint: 'Vai para a cozinha quando pagar' }] : []),
    { id: 'DINHEIRO', label: 'Dinheiro', hint: delivery ? 'Paga ao entregador' : 'Paga na retirada' },
    { id: 'CARTAO_ENTREGA', label: 'Maquininha', hint: delivery ? 'Cartão na entrega' : 'Cartão na retirada' },
    ...(link ? [] : [{ id: 'PIX_OK' as const, label: 'PIX já recebido', hint: 'Só se o dinheiro já caiu' }]),
  ];
}

/** Mensagem pronta para a atendente mandar ao cliente. */
export function customerMessage(form: StaffOrderForm, result: StaffOrderResult, link: string | null, edited = false): string {
  const first = form.name.trim().split(/\s+/)[0] ?? '';
  const total = `R$ ${result.total.toFixed(2).replace('.', ',')}`;
  if (edited) return `Olá, ${first}! Seu pedido #${result.order_number} no Sanduba do Del foi alterado como combinado. O total agora é ${total}.${link ? ` Acompanhe por aqui: ${link}` : ''}`;
  const head = `Olá, ${first}! Seu pedido #${result.order_number} no Sanduba do Del ficou em ${total}.`;
  if (result.awaiting_payment) return `${head} Para confirmar, pague por aqui: ${link}`;
  if (!link) return `${head} Já está em preparo.`;
  return `${head} Já está em preparo. Acompanhe por aqui: ${link}`;
}
