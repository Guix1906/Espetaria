import { useEffect, useMemo, useRef, useState } from 'react';
import { Bike, Check, CheckCircle2, Copy, MessageCircle, Minus, Pencil, Plus, Search, ShoppingBag, Store, Trash2, X, type LucideIcon } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { extrasFor } from '../../lib/extras';
import { cashbackForOrder } from '../loyalty/loyalty';
import { useLoyalty } from '../loyalty/LoyaltyNotice';
import { formatBRL, formatDoneness } from '../../lib/formatters';
import { flavorLabel, flavorPrice, pizzaSizesFor } from '../../lib/pizza';
import { isLocalTable, tabCustomerName, tableLabel } from '../../lib/localTables';
import { outboxSettled } from '../../lib/orderOutbox';
import { getProductAvailability, productFlavors } from '../../lib/productAvailability';
import { publicAppUrl } from '../../lib/publicUrl';
import { useRemoteErrorStore } from '../../lib/remote';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { syncService } from '../../lib/syncService';
import { generateId } from '../../lib/utils';
import { CustomerSuggestions } from './CustomerSuggestions';
import { fieldsOf, filledBy, withoutFilled, type FoundCustomer } from './customerLookup';
import { buildWhatsAppLink } from '../../lib/whatsapp';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCartStore, type CartItem } from '../../stores/useCartStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useStockStore } from '../../stores/useStockStore';
import { useTableStore } from '../../stores/useTableStore';
import type { DeliveryOrder, OrderItem, Product, RestaurantTable, Tab } from '../../types/domain';
import { PizzaSheet } from '../pizza/PizzaSheet';
import { billLines } from '../waiter/tableItems';
import { WaiterDonenessModal } from '../waiter/WaiterDonenessModal';
import { useCardLinkProven } from './useCardLinkProven';
import { usePaymentLinks } from './paymentLinks';
import { useLinkNotice } from './useLinkNotice';
import { EMPTY_FORM, canReopen, customerMessage, editCart, editForm, editOrderPayload, fullMobile, isHandMarkedPix, maskPhoneInput, missingField, orderTotals, paidProblem, paymentOptions, phoneDigits, readDraft, staffOrderPayload, type StaffOrderForm, type StaffOrderResult, type StaffOrderType } from './staffOrder';

/** Rascunho próprio no carrinho do sistema: fecha sem querer e os itens continuam lá. */
const PANEL_CART = 'pedido-pelo-painel';
const KEY = 'ponto_pedido_painel_chave';
const DRAFT = 'ponto_pedido_painel_rascunho';
const EMPTY: CartItem[] = [];
// No computador tudo cabe na tela sem rolar (30/12, pedido do dono): só a lista de itens rola, e quando o pedido é grande
const FIELD = 'mt-1 h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base text-ink sm:text-sm lg:mt-0.5 lg:h-[38px] lg:!min-h-0 lg:px-2.5';
const LABEL = 'block min-w-0 text-sm text-ink-secondary lg:text-[13px] lg:leading-tight';
const TYPES: { id: StaffOrderType; label: string; icon: LucideIcon }[] = [
  { id: 'DELIVERY', label: 'Entrega', icon: Bike },
  { id: 'PICKUP', label: 'Retirada', icon: ShoppingBag },
  { id: 'LOCAL', label: 'Consumo no local', icon: Store },
];

/** Uma chave por pedido, guardada até ele ser confirmado: tocar de novo depois de a internet cair não duplica. */
function orderKey(scope: string, renew = false): string {
  try {
    const saved = renew ? null : sessionStorage.getItem(KEY + scope);
    if (saved) return saved;
    const key = generateId();
    sessionStorage.setItem(KEY + scope, key);
    return key;
  } catch { return generateId(); }
}

/** Último endereço (ou só o nome) de quem já comprou, pelo WhatsApp. */
async function findCustomer(phone: string): Promise<Partial<StaffOrderForm> | null> {
  const { data } = await supabase.from('delivery_orders')
    .select('customer_name, order_type, address_street, address_number, address_neighborhood, address_complement, address_reference')
    .in('phone', [phone, `55${phone}`]).order('created_at', { ascending: false }).limit(5);
  const last = data?.find((o) => o.order_type === 'DELIVERY');
  if (last) {
    return { name: last.customer_name ?? '', street: last.address_street ?? '', number: last.address_number ?? '', neighborhood: last.address_neighborhood ?? '',
      complement: last.address_complement ?? '', reference: last.address_reference ?? '' };
  }
  // Quem pedia no sistema antigo (032): o último endereço de lá, até o primeiro pedido aqui
  const mobile = fullMobile(phone);
  const { data: old } = await supabase.from('customer_addresses').select('name, street, number, neighborhood, complement, reference').eq('phone', mobile).maybeSingle();
  if (old) return { name: old.name ?? '', street: old.street, number: old.number, neighborhood: old.neighborhood ?? '', complement: old.complement ?? '', reference: old.reference ?? '' };
  const { data: known } = await supabase.from('customers').select('name').eq('phone', mobile).limit(1).maybeSingle();
  const name = data?.[0]?.customer_name || known?.name;
  return name ? { name } : null;
}

const knownText = (found: { street?: string | null; neighborhood?: string | null }) => (!found.street ? 'Cliente conhecido.' : found.neighborhood ? 'Cliente conhecido: confira o endereço.' : 'Cliente conhecido: confira o endereço e escolha o bairro.');

/** Comanda aberta que recebe os itens. `onRelease`: mesa aberta por engano, ainda sem pedido. */
export interface ComandaTarget { table: RestaurantTable; tab: Tab; items: OrderItem[]; onRelease?: () => void }

/**
 * Lançar no painel o pedido que chegou pelo WhatsApp (entrega, retirada ou consumo no local).
 * Com `edit`, muda um que está em produção; com `comanda`, soma os itens na conta aberta da mesa ou do cliente.
 */
export function StaffOrderDialog({
  initialType = 'DELIVERY',
  initialCustomer,
  edit,
  comanda,
  onSent,
  onClose,
}: {
  initialType?: StaffOrderType;
  initialCustomer?: { name?: string; phone?: string };
  edit?: DeliveryOrder;
  comanda?: ComandaTarget;
  onSent?: () => void;
  onClose: () => void;
}) {
  const { products, categories: allCategories } = useStockStore();
  const stock = useStockStore((s) => s.dailyPrepStock);
  const settings = useSettingsStore((s) => s.settings);
  const shiftOpen = useShiftStore((s) => s.currentShift?.status === 'ABERTO');
  // Aberto por uma conversa: itens, dados e chave são só daquele cliente, para o pedido de um não ir no nome de outro
  const [customerPhone] = useState(() => fullMobile(initialCustomer?.phone ?? ''));
  // O pedido como estava ao abrir: se outra tela mudar no meio, o banco avisa em vez de apagar a mudança dela
  const [original] = useState(edit);
  const scope = original ? `-editar-${original.id}` : customerPhone && `-${customerPhone}`;
  // Na comanda o rascunho é o da própria mesa: pedido recusado ou tela recarregada devolve os itens aqui
  const CART = comanda ? comanda.table.id : PANEL_CART + scope;
  const draftCart = useCartStore((s) => s.tableCarts[CART]) ?? EMPTY;
  // Enquanto o banco confirma, a tela continua mostrando o que foi mandado e a conta de antes
  const [sent, setSent] = useState<{ items: CartItem[]; lines: ReturnType<typeof billLines>; total: number } | null>(null);
  const cart = sent?.items ?? draftCart;
  const { notify, requestChoice } = useFeedback();
  const { addItem, updateQuantity, updateItem, removeItem, clearCart, restoreItems } = useCartStore.getState();

  const emptyForm = (type: StaffOrderType): StaffOrderForm => ({ ...EMPTY_FORM, type, name: initialCustomer?.name?.trim() ?? '', phone: maskPhoneInput(customerPhone) });
  const [draft] = useState(() => { try { return original ? editForm(original) : scope ? readDraft(sessionStorage.getItem(DRAFT + scope)) : null; } catch { return null; } });
  const [form, setForm] = useState<StaffOrderForm>(() => draft ?? emptyForm(initialType));
  const [zones, setZones] = useState<{ name: string; fee: number }[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<{ product: Product; item?: CartItem } | null>(null);
  const [known, setKnown] = useState<string | null>(null);
  const [useCashback, setUseCashback] = useState(false);
  // Clientes guardados: procura pelo campo que a atendente acabou de mexer (nome ou telefone)
  const [lookFor, setLookFor] = useState(customerPhone);
  const pickedPhone = useRef('');
  /** O que o telefone preencheu sozinho: se o número mudar, isto era de outra pessoa e sai. */
  const filled = useRef<Partial<StaffOrderForm> | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<StaffOrderResult | null>(null);
  const [copied, setCopied] = useState(false);
  // Sem rascunho guardado, os itens que sobraram deste cliente são de outro dia
  useEffect(() => {
    // Rascunho esquecido de outro cliente desta mesa não entra nesta conta
    if (comanda) { useCartStore.getState().bindCartToTab(comanda.table.id, comanda.tab.id); void syncService.refreshStock(); return undefined; }
    if (!original) { if (scope && !draft) clearCart(CART); return undefined; }
    clearCart(CART);
    restoreItems(CART, editCart(original, products, settings.pizza_sizes, settings.menu_extras));
    return () => clearCart(CART);
  }, []);
  useEffect(() => {
    if (!scope || original || done || phoneDigits(form.phone) !== customerPhone) return;
    try { sessionStorage.setItem(DRAFT + scope, JSON.stringify({ at: Date.now(), form })); } catch { /* sem espaço: só não guarda */ }
  }, [form, done]);
  const set = (change: Partial<StaffOrderForm>) => { setForm((f) => ({ ...f, ...change })); setError(null); };

  useEffect(() => {
    if (!isSupabaseConfigured) { setZones(useDeliveryStore.getState().zones); return; }
    void supabase.from('delivery_zones').select('name, fee').eq('active', true).order('name')
      .then(({ data }) => { if (data) setZones(data.map((z) => ({ name: z.name, fee: Number(z.fee) }))); });
  }, []);

  // Cliente conhecido: preenche nome e endereço, sem apagar o que a atendente já digitou
  const phone = phoneDigits(form.phone);
  useEffect(() => {
    if (pickedPhone.current && pickedPhone.current === phone) return;
    pickedPhone.current = '';
    setKnown(null);
    const old = filled.current;
    if (old) { filled.current = null; setForm((f) => withoutFilled(f, old)); }
    if (!isSupabaseConfigured || phone.length < 10 || original) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void findCustomer(phone).then((found) => {
        if (!alive || !found) return;
        setKnown(knownText(found));
        setForm((f) => {
          // O apelido do WhatsApp dá lugar ao nome do cadastro; o que a atendente digitou fica
          const untouched = f.name.trim() === (initialCustomer?.name?.trim() ?? '');
          const next = { ...f, name: (untouched ? found.name || f.name : f.name || found.name) || '' };
          const result = f.street || f.number || f.neighborhood ? next : { ...next, street: found.street ?? '', number: found.number ?? '', neighborhood: found.neighborhood ?? '', complement: f.complement || (found.complement ?? ''), reference: f.reference || (found.reference ?? '') };
          filled.current = filledBy(f, result);
          return result;
        });
      }, () => undefined);
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [phone]);

  /** A lista fica por cima do endereço: some quando a atendente sai do nome e do telefone. */
  const leaveSuggestions = (to: EventTarget | null) => { if (!(to instanceof Element && to.closest('[data-cliente]'))) setLookFor(''); };
  /** Escolheu na lista: vale o que está guardado, sem procurar de novo. */
  const pickCustomer = (c: FoundCustomer) => {
    pickedPhone.current = c.phone;
    filled.current = null;
    set({ ...fieldsOf(c), phone: maskPhoneInput(c.phone), name: c.name || form.name });
    setKnown(knownText(c));
    setLookFor('');
  };

  const { cashback } = useLoyalty(form.phone);
  // Editando no mesmo bairro, vale a taxa que já estava combinada
  const agreedZone = original?.order_type !== 'PICKUP' ? original?.address_neighborhood : undefined;
  const fee = form.type !== 'DELIVERY' ? 0 : original && form.neighborhood === agreedZone ? original.delivery_fee : zones.find((z) => z.name === form.neighborhood)?.fee ?? 0;
  const subtotal = orderTotals(cart, 0).subtotal;
  const cashbackAvailable = original ? 0 : form.type !== 'LOCAL' && cashback ? cashbackForOrder(cashback.balance, subtotal, cashback.minUse) : 0;
  const totals = orderTotals(cart, fee, original ? original.cashback_used ?? 0 : useCashback ? cashbackAvailable : 0);
  const zoneNames = useMemo(() => [...zones.map((z) => z.name), ...(agreedZone ? [agreedZone] : [])], [zones]);
  // O mínimo só é cobrado de novo se a edição diminuiu os itens ou virou entrega
  const minimum = original && original.order_type !== 'PICKUP' && subtotal >= original.subtotal ? 0 : Number(settings.min_delivery_order ?? 0);
  const payments = paymentOptions({ type: form.type, editing: !!original, online: !!settings.pix_auto_enabled, card: useCardLinkProven() });
  // Rascunho de antes pode trazer uma forma que não existe mais ("PIX já recebido"): a atendente escolhe de novo
  const payment = payments.some((p) => p.id === form.payment) ? form.payment : null;
  const order: StaffOrderForm = { ...form, payment };
  const missing = comanda ? (cart.length ? null : 'Escolha pelo menos um item.') : missingField(order, cart, totals, zoneNames, minimum) ?? (original ? paidProblem(original, totals.total, payment) : null);

  const active = useMemo(() => products.filter((p) => p.active), [products]);
  const categories = useMemo(() => [...allCategories].filter((c) => c.active && active.some((p) => p.category_id === c.id)).sort((a, b) => a.display_order - b.display_order), [allCategories, active]);
  const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const term = plain(query.trim());
  const current = category ?? categories[0]?.id;
  const shown = active.filter((p) => (term ? plain(p.name).includes(term) : p.category_id === current)).sort((a, b) => a.display_order - b.display_order);
  const sizesOf = (p: Product) => pizzaSizesFor(p, allCategories, settings.pizza_sizes);
  const isOut = (p: Product) => !getProductAvailability(p, stock.find((s) => s.product_id === p.id)).isAvailable;

  const tryCart = (action: () => void): string | null => {
    try { action(); setError(null); return null; }
    catch (e) { const message = e instanceof Error ? e.message : 'Não foi possível adicionar o item.'; setError(message); return message; }
  };
  const pick = (p: Product) => {
    if (sizesOf(p).length || p.allows_doneness || productFlavors(p.description).length || extrasFor(p, settings.menu_extras).length || /suco|jarra/i.test(p.name)) setPicking({ product: p });
    else tryCart(() => addItem(CART, p, 1));
  };

  const local = !!comanda && isLocalTable(comanda.table);
  const customer = comanda && tabCustomerName(comanda.table, comanda.tab.customer_name);
  const target = comanda ? (local && customer ? customer : tableLabel(comanda.table)) : '';
  const already = sent?.lines ?? (comanda ? billLines(comanda.items) : []);
  const alreadyTotal = sent?.total ?? comanda?.tab.total ?? 0;

  /** Soma na comanda pelo mesmo caminho do garçom: fica guardado no aparelho até o banco confirmar. */
  const sendToTab = async ({ tab, items }: ComandaTarget) => {
    const shift = useShiftStore.getState().currentShift;
    if (!shift) throw new Error('Abra o turno para lançar pedidos.');
    const lines = cart;
    let refused = false;
    setSent({ items: lines, lines: billLines(items), total: tab.total });
    try {
      useTableStore.getState().addOrderAtomic(shift.id, tab.id,
        lines.map((i) => ({ productId: i.product.id, quantity: i.quantity, doneness: i.doneness, notes: i.notes || undefined, pizza: i.product.pizza, extras: i.product.extras })),
        useAuthStore.getState().currentProfile.id, form.notes.trim() || undefined,
        () => { refused = true; restoreItems(CART, lines); });
      clearCart(CART);
      const settled = await outboxSettled(CART);
      await new Promise((resolve) => setTimeout(resolve, 0)); // a recusa chega logo depois de sair da fila
      if (refused) throw new Error(useRemoteErrorStore.getState().lastError ?? 'O pedido não foi aceito. Confira os itens e tente de novo.');
      notify(settled ? `Lançado: ${target}. Já foi para a cozinha.` : 'Sem internet agora. O pedido está guardado e sai sozinho quando voltar. Não lance de novo.', settled ? 'success' : 'info');
      onClose();
    } finally { setSent(null); }
  };

  const close = async () => {
    if (comanda && sending) return;
    if (comanda && cart.length) {
      const answer = await requestChoice({ title: 'Sair sem lançar?', message: `Os itens escolhidos ainda não entraram na conta: ${target}.`, choices: [{ value: 'leave', label: 'Sair e apagar estes itens' }] });
      if (answer !== 'leave') return;
      clearCart(CART);
    }
    onClose();
  };

  const send = async () => {
    if (sending) return;
    if (missing) { setError(missing); return; }
    setSending(true);
    setError(null);
    try {
      if (comanda) { await sendToTab(comanda); return; }
      const { data, error: refused } = original
        ? await supabase.rpc('edit_delivery_order', { p_order_id: original.id, p_version: original.version ?? 0, p_changes: editOrderPayload(original, order, cart) })
        : await supabase.rpc('place_staff_order', { p_order: staffOrderPayload(order, cart, orderKey(scope), totals.cashback) });
      if (refused) {
        const offline = /fetch|network|timeout|abort|load failed/i.test(refused.message);
        throw new Error(offline ? 'Sem resposta do servidor. Confira a internet e toque de novo: o pedido não sai repetido.' : /edit_delivery_order.*(find|exist)|schema cache/i.test(refused.message) ? 'A edição ainda não está ligada no banco.' : refused.message);
      }
      const result = data as StaffOrderResult;
      onSent?.();
      // Link de PIX ou cartão (01/01, pedido do dono): a janela não fica aberta; o aviso do canto diz se o link saiu
      const closing = !!result.awaiting_payment && !original && !result.duplicate && !!result.id;
      if (!closing) setDone({ ...result, total: Number(result.total) });
      clearCart(CART);
      orderKey(scope, true);
      try { sessionStorage.removeItem(DRAFT + scope); } catch { /* nada a apagar */ }
      if (form.type === 'LOCAL') void syncService.hydrateAll(); else void useDeliveryStore.getState().pollDeliveryOrders();
      if (closing) {
        const sent = { ...result, total: Number(result.total) };
        const url = `${publicAppUrl()}/#/pedido/${sent.id}`;
        usePaymentLinks.getState().add({ id: sent.id!, orderNumber: sent.order_number, name: form.name, phone: form.phone, total: sent.total, url, whatsapp: buildWhatsAppLink(form.phone, customerMessage(form, sent, url)) });
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível lançar o pedido.');
    } finally { setSending(false); }
  };

  // Consumo no local é comanda: não tem página de acompanhamento
  const link = done?.id && form.type !== 'LOCAL' ? `${publicAppUrl()}/#/pedido/${done.id}` : null;
  // O link de pagamento sai sozinho pelo WhatsApp da loja (059); aqui só mostra se chegou a sair
  const notice = useLinkNotice(done?.awaiting_payment && !original ? done.id ?? null : null);
  const restart = () => { setDone(null); setForm(emptyForm(form.type)); setUseCashback(false); setKnown(null); setCopied(false); setError(null); setLookFor(''); pickedPhone.current = ''; filled.current = null; };
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'nearest' }); }, [error]);

  const input = (key: 'name' | 'street' | 'number' | 'complement' | 'reference', label: string, className = '', placeholder = '') => (
    <label className={`${LABEL} ${className}`}>{label}
      <input className={FIELD} value={form[key]} placeholder={placeholder} autoComplete="off" onChange={(e) => { set({ [key]: e.target.value }); if (key === 'name') setLookFor(e.target.value); }} />
    </label>
  );

  const launchButton = <button type="button" onClick={() => void send()} disabled={sending || !shiftOpen} className="btn-primary min-h-[52px] w-full text-base lg:min-h-[48px]">{sending ? (original ? 'Salvando...' : 'Lançando...') : original ? 'Salvar alteração' : comanda ? `Lançar na ${local ? `conta de ${target.split(' ')[0]}` : target}` : (payment === 'PIX_LINK' || payment === 'CARD_LINK') && form.type !== 'LOCAL' ? 'Lançar e gerar o link' : 'Lançar pedido'}</button>;

  return (
    <Dialog label={comanda ? `Lançar itens: ${target}` : original ? `Editar pedido ${original.order_number}` : 'Novo pedido'} onClose={() => void close()}>
      <div data-pedido-painel={done ? undefined : ''} className="dialog-panel flex h-full w-full max-w-[1440px] flex-col !overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5 lg:py-1.5">
          <div className="min-w-0 lg:flex lg:items-baseline lg:gap-3"><h2 className="font-semibold text-ink lg:shrink-0">{comanda ? `Lançar itens · ${target}` : original ? `Editar pedido #${original.order_number}` : 'Novo pedido'}</h2><p className="truncate text-sm text-ink-muted">{comanda ? [local ? 'Consumo local' : customer, 'Soma na conta que já está aberta'].filter(Boolean).join(' · ') : original ? 'Ao salvar, sai na impressora o cupom corrigido.' : 'Para lançar o que o cliente pediu pelo WhatsApp ou telefone.'}</p></div>
          <button type="button" onClick={() => void close()} className="btn-ghost h-11 w-11 shrink-0 px-0 lg:h-9 lg:!min-h-0" aria-label="Fechar"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>

        {done ? (
          <div className="flex-1 overflow-y-auto p-5">
            <div className="mx-auto max-w-lg space-y-4 py-6 text-center" role="status">
              <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-700" aria-hidden="true" />
              <h3 className="font-semibold text-ink">Pedido #{done.order_number} {original ? 'alterado' : done.awaiting_payment ? 'esperando o pagamento' : 'lançado'}</h3>
              <p className="text-ink-secondary">
                {original ? `O cupom corrigido já foi para a impressora. O total agora é ${formatBRL(done.total)}.`
                  : done.duplicate ? 'Este pedido já tinha entrado antes de a internet cair. Confira os itens dele na lista.'
                  : done.awaiting_payment ? `${form.name.trim().split(' ')[0]} paga ${formatBRL(done.total)} pelo link. A cozinha recebe assim que o pagamento cair. Sem pagamento em ${settings.pix_auto_minutes ?? 30} minutos, ele é cancelado sozinho.`
                  : form.type === 'LOCAL' ? `Já foi para a cozinha. Total de ${formatBRL(done.total)}, para receber no caixa: ele está em Salão, na aba Consumo local.`
                  : `Já foi para a cozinha. Total de ${formatBRL(done.total)}.`}
              </p>
              {done.awaiting_payment && !original && <p className={`rounded-md px-3 py-2.5 text-sm font-semibold ${notice === 'SENT' ? 'bg-emerald-50 text-emerald-900' : notice === 'MANUAL' ? 'bg-amber-50 text-amber-900' : 'bg-surface-muted text-ink-secondary'}`}>
                {notice === 'SENT' ? `Link enviado no WhatsApp ${maskPhoneInput(form.phone)}.` : notice === 'MANUAL' ? 'O link ainda não saiu sozinho. Mande pelo botão abaixo.' : 'Enviando o link para o WhatsApp do cliente...'}</p>}
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
                <a className={`${done.awaiting_payment && notice === 'MANUAL' ? 'btn-primary' : 'btn-secondary'} min-h-[48px] px-4`} href={buildWhatsAppLink(form.phone, customerMessage(form, done, link, !!original))} target="_blank" rel="noreferrer">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />{done.awaiting_payment ? (notice === 'SENT' ? 'Mandar de novo' : 'Mandar o link no WhatsApp') : 'Avisar no WhatsApp'}</a>
                {link && <button type="button" className="btn-secondary min-h-[48px] px-4" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true)); }}>
                  {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? 'Link copiado' : 'Copiar o link'}</button>}
              </div>
              <div className="flex justify-center gap-2 border-t border-line pt-4">
                <button type="button" className="btn-ghost" onClick={onClose}>Fechar</button>
                {!original && <button type="button" className="btn-secondary min-h-[44px] px-4" onClick={restart}><Plus className="h-4 w-4" aria-hidden="true" />Lançar outro</button>}
              </div>
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_480px] xl:grid-cols-[minmax(0,1fr)_540px] lg:overflow-hidden">
            {/* Cardápio: no computador as categorias ficam em coluna à esquerda e os itens em uma linha (30/12, pedido do dono) */}
            <section aria-label="Cardápio" className="flex min-h-0 flex-col border-b border-line p-4 lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-3 lg:gap-y-2.5 lg:border-b-0 lg:border-r lg:py-3">
              <label className="relative block lg:col-start-2">
                <span className="sr-only">Buscar item</span>
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 lg:top-[11px] text-ink-muted" aria-hidden="true" />
                <input type="search" className={`${FIELD} !mt-0 !pl-9`} placeholder="Buscar item" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <div className="mt-3 flex shrink-0 gap-1.5 overflow-x-auto pb-1.5 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:min-h-0 lg:flex-col lg:gap-0.5 lg:overflow-y-auto lg:overflow-x-hidden lg:pb-0" role="group" aria-label="Categorias">
                {categories.map((c) => (
                  <button key={c.id} type="button" aria-pressed={!term && c.id === current} onClick={() => { setCategory(c.id); setQuery(''); }} className={`choice h-10 shrink-0 whitespace-nowrap px-3 lg:h-auto lg:!min-h-[31px] lg:w-full lg:!justify-start lg:whitespace-normal lg:px-2.5 lg:py-1 lg:text-left lg:!text-[13px] lg:leading-tight ${!term && c.id === current ? '' : 'lg:!border-transparent lg:!bg-transparent lg:hover:!bg-surface-muted'}`}>{c.name}</button>
                ))}
              </div>
              <ul aria-label="Itens do cardápio" className="mt-2 grid max-h-[46vh] grid-cols-1 content-start gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:col-start-2 lg:mt-0 lg:max-h-none lg:min-h-0 lg:grid-cols-[repeat(auto-fill,minmax(250px,1fr))] lg:gap-1.5">
                {shown.map((p) => {
                  const sizes = sizesOf(p);
                  const out = isOut(p);
                  const count = cart.filter((i) => i.product.id === p.id).reduce((s, i) => s + i.quantity, 0);
                  return (
                    <li key={p.id}>
                      <button type="button" disabled={out} onClick={() => pick(p)} className="flex min-h-[60px] w-full items-center gap-3 rounded-md border border-line bg-surface px-3 py-2 text-left hover:border-brand-400 disabled:opacity-50 lg:h-full lg:min-h-[46px] lg:gap-2 lg:py-1.5">
                        <span className="min-w-0 flex-1 lg:flex lg:items-center lg:justify-between lg:gap-2">
                          <span className="block text-[15px] font-semibold leading-tight text-ink">{sizes.length ? flavorLabel(p.name) : p.name}</span>
                          <span className="mt-0.5 block text-sm text-ink-muted lg:mt-0 lg:shrink-0 lg:whitespace-nowrap">{out ? 'Esgotado' : sizes.length > 1 ? 'Tamanhos' : formatBRL(sizes[0] ? flavorPrice(sizes[0], p)! : p.price)}</span>
                        </span>
                        {count > 0 ? <span className="flex h-7 min-w-[28px] items-center justify-center rounded bg-brand-500 px-1.5 font-mono text-sm font-bold text-white">{count}</span> : <Plus className="h-5 w-5 shrink-0 text-ink-muted" aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
                {shown.length === 0 && <li className="py-8 text-center text-sm text-ink-muted sm:col-span-2">Nenhum item encontrado.</li>}
              </ul>
            </section>

            {/* Pedido */}
            <section aria-label="Dados do pedido" onFocus={(e) => leaveSuggestions(e.target)} className="flex min-h-0 flex-col bg-surface-soft">
              <div className="flex min-h-0 flex-1 flex-col gap-5 p-4 lg:gap-2.5 lg:overflow-y-auto lg:px-4 lg:py-3 [&>*]:shrink-0">
                {!comanda && <div className={`grid gap-2 ${original ? 'grid-cols-2' : 'grid-cols-3'}`} role="group" aria-label="Tipo do pedido">
                  {TYPES.filter((t) => !original || t.id !== 'LOCAL').map(({ id, label, icon: Icon }) => (
                    <button key={id} type="button" aria-pressed={form.type === id} onClick={() => set({ type: id })} className="choice min-h-[60px] flex-col px-1 text-center leading-tight lg:!min-h-[38px] lg:flex-row"><Icon className="h-5 w-5 lg:h-4 lg:w-4" aria-hidden="true" />{label}</button>
                  ))}
                </div>}

                <div className="relative space-y-3 lg:space-y-2">
                  {!comanda && <div data-cliente="" className="space-y-3 lg:space-y-0" onBlur={(e) => leaveSuggestions(e.relatedTarget)}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-2">
                    <label className={LABEL}>WhatsApp
                      <input className={FIELD} type="tel" inputMode="tel" autoComplete="off" placeholder="(99) 90000-0000" value={maskPhoneInput(form.phone)} onChange={(e) => { set({ phone: e.target.value }); setLookFor(e.target.value); }} />
                    </label>
                    {input('name', 'Nome')}
                  </div>
                  {!original && <CustomerSuggestions query={lookFor} form={form} onPick={pickCustomer} onDismiss={() => setLookFor('')} />}
                  </div>}
                  {initialCustomer && !customerPhone && !phone && <p role="status" className="text-sm text-amber-900">O WhatsApp não mostrou o número deste contato. Digite aqui.</p>}
                  {known && <p role="status" className="text-sm font-semibold text-emerald-800 lg:text-[13px] lg:leading-tight">{known}</p>}
                  {!comanda && form.type === 'DELIVERY' && (
                    <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3 lg:grid-cols-[168px_minmax(0,1fr)_76px] lg:gap-2">
                      <label className={`${LABEL} col-span-2 lg:col-span-1`}>Bairro
                        <select className={FIELD} value={form.neighborhood} onChange={(e) => set({ neighborhood: e.target.value })}>
                          <option value="">Escolha</option>
                          {agreedZone && !zones.some((z) => z.name === agreedZone) && <option value={agreedZone}>{agreedZone} · {formatBRL(original!.delivery_fee)}</option>}
                          {zones.map((z) => <option key={z.name} value={z.name}>{z.name} · {formatBRL(z.name === agreedZone ? original!.delivery_fee : z.fee)}</option>)}
                        </select>
                      </label>
                      {input('street', 'Rua')}{input('number', 'Número')}
                    </div>
                  )}
                  <div className={`grid grid-cols-1 gap-3 lg:gap-2 ${!comanda && form.type === 'DELIVERY' ? 'sm:grid-cols-2 lg:grid-cols-3' : ''}`}>
                  {!comanda && form.type === 'DELIVERY' && <>{input('complement', 'Complemento', '', 'Opcional')}{input('reference', 'Referência', '', 'Opcional')}</>}
                  <label className={`${LABEL} ${!comanda && form.type === 'DELIVERY' ? 'sm:col-span-2 lg:col-span-1' : ''}`}>{comanda ? 'Observação para a cozinha (opcional)' : form.type === 'DELIVERY' ? 'Recado ao entregador' : form.type === 'PICKUP' ? 'Recado do pedido (opcional)' : 'Observação para a cozinha (opcional)'}
                    <input className={FIELD} value={form.notes} maxLength={300} autoComplete="off" placeholder={!comanda && form.type === 'DELIVERY' ? 'Opcional' : undefined} onChange={(e) => set({ notes: e.target.value })} />
                  </label>
                  </div>
                </div>

                <div className={`lg:flex lg:min-h-[92px] lg:flex-1 lg:!shrink lg:flex-col ${original || comanda ? 'order-first' : ''}`}>
                  <div className="mb-2 flex lg:mb-1 lg:shrink-0 items-center justify-between"><h3 className="!text-base font-semibold text-ink">{comanda ? 'Itens novos' : 'Itens'}</h3>
                    {cart.length > 0 && !original && !sent && <button type="button" className="text-sm font-semibold text-rose-700 hover:underline lg:!min-h-0" onClick={() => clearCart(CART)}>Limpar</button>}</div>
                  {cart.length === 0 ? <p className="rounded-md border border-dashed border-line-strong px-3 py-5 text-center text-sm text-ink-muted lg:py-3">Toque nos itens do cardápio.</p> : (
                    <ul aria-label="Itens do pedido" className="divide-y divide-line rounded-md border border-line bg-surface lg:min-h-0 lg:overflow-y-auto">
                      {cart.map((i) => (
                        <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2.5 lg:flex-nowrap lg:gap-2 lg:px-2 lg:py-1">
                          <div className="flex w-full items-start justify-between gap-3 lg:order-2 lg:w-auto lg:min-w-0 lg:flex-1 lg:items-center lg:gap-2">
                            <p className="min-w-0 text-[15px] font-semibold leading-snug text-ink lg:text-sm lg:leading-tight">{i.product.name}
                              {(i.doneness || i.notes) && <span className="block text-sm font-normal text-ink-secondary lg:text-[13px]">{[i.doneness && formatDoneness(i.doneness), i.notes].filter(Boolean).join(' · ')}</span>}</p>
                            <span className="shrink-0 font-mono text-sm text-ink">{formatBRL(i.product.price * i.quantity)}</span>
                          </div>
                          <div className="contents">
                            <div className="flex shrink-0 items-center rounded-md border border-line-strong lg:order-1">
                              <button type="button" className="flex h-9 w-10 items-center justify-center lg:h-8 lg:!min-h-0 lg:w-7 lg:!min-w-0" onClick={() => updateQuantity(CART, i.id, -1)} aria-label={`Tirar 1 ${i.product.name}`}><Minus className="h-4 w-4" /></button>
                              <output className="min-w-[1.75rem] text-center lg:min-w-[1.25rem] font-mono text-sm font-bold">{i.quantity}</output>
                              <button type="button" className="flex h-9 w-10 items-center justify-center lg:h-8 lg:!min-h-0 lg:w-7 lg:!min-w-0" onClick={() => tryCart(() => updateQuantity(CART, i.id, 1))} aria-label={`Mais 1 ${i.product.name}`}><Plus className="h-4 w-4" /></button>
                            </div>
                            <div className="flex shrink-0 lg:order-3">
                              {(!original || canReopen(i)) && <button type="button" className="flex h-9 items-center gap-1 px-2 text-sm font-semibold text-ink-secondary lg:h-8 lg:!min-h-0 lg:!min-w-0" title="Alterar" aria-label={`Alterar ${i.product.name}`} onClick={() => setPicking({ product: i.product, item: i })}><Pencil className="h-3.5 w-3.5 lg:h-4 lg:w-4" aria-hidden="true" /><span className="lg:hidden">Alterar</span></button>}
                              <button type="button" className="flex h-9 w-9 items-center justify-center text-ink-muted lg:h-8 lg:!min-h-0 lg:w-8 lg:!min-w-0" onClick={() => removeItem(CART, i.id)} aria-label={`Remover ${i.product.name}`}><Trash2 className="h-4 w-4" /></button>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {comanda ? (
                  <div>
                    <h3 className="mb-2 flex items-baseline justify-between !text-base font-semibold text-ink"><span>Já na conta</span><span className="font-mono text-sm">{formatBRL(alreadyTotal)}</span></h3>
                    {already.length ? (
                      <ul className="space-y-1 rounded-md bg-surface-muted px-3 py-2.5 text-sm text-ink-secondary lg:max-h-[30vh] lg:overflow-y-auto">
                        {already.map((l) => <li key={l.key} className="flex justify-between gap-3"><span className="min-w-0">{l.quantity}× {l.name}</span><span className="shrink-0 font-mono">{formatBRL(l.total)}</span></li>)}
                      </ul>
                    ) : <p className="rounded-md bg-surface-muted px-3 py-2.5 text-sm text-ink-secondary">Ainda sem pedido.{comanda.onRelease && !cart.length && <> Abriu por engano? <button type="button" onClick={comanda.onRelease} className="font-semibold text-rose-700 underline">Liberar a mesa</button></>}</p>}
                  </div>
                ) : original?.paid_at && !isHandMarkedPix(original) ? <p className="rounded-md bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">Já está pago ({formatBRL(original.total)}). Dá para trocar itens, desde que o total continue o mesmo.</p>
                  : form.type === 'LOCAL' ? <p className="rounded-md bg-surface-muted px-3 py-2.5 text-sm text-ink-secondary">Abre uma comanda no nome do cliente. O pagamento é no caixa.</p> : (
                  <div className="relative">
                    <h3 className="mb-2 flex items-center justify-between gap-3 !text-base font-semibold text-ink lg:mb-1 lg:min-h-[32px]">Pagamento{payment !== 'DINHEIRO' && <span className="hidden text-[13px] font-normal text-ink-muted lg:inline">{payments.find((p) => p.id === payment)?.hint}</span>}</h3>
                    <div className={`grid grid-cols-2 gap-2 ${payments.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`} role="group" aria-label="Forma de pagamento">
                      {payments.map((p) => (
                        <button key={p.id} type="button" aria-pressed={payment === p.id} onClick={() => set({ payment: p.id })} title={p.hint} className="choice min-h-[56px] flex-col !items-start !gap-0 px-3 py-2 text-left lg:!min-h-[38px] lg:!items-center lg:px-1 lg:py-1 lg:text-center lg:!text-[13px] lg:leading-tight">
                          {p.label}<span className="text-xs font-normal text-ink-muted lg:hidden">{p.hint}</span></button>
                      ))}
                    </div>
                    {payment === 'DINHEIRO' && <label className="mt-3 block text-sm text-ink-secondary lg:absolute lg:right-0 lg:top-0 lg:mt-0 lg:flex lg:items-center lg:gap-2"><span className="lg:shrink-0">Troco para (opcional)</span>
                      <input className={`${FIELD} lg:!mt-0 lg:!h-8 lg:!w-24`} inputMode="decimal" placeholder="Ex.: 50" value={form.changeFor} onChange={(e) => set({ changeFor: e.target.value.replace(/[^\d,.]/g, '') })} /></label>}
                    {original && isHandMarkedPix(original) && <p role="status" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 lg:mt-1 lg:py-1 lg:text-[13px] lg:leading-tight">{payment === 'PIX_OK' ? 'Marcado como pago no PIX. Se não caiu, troque aqui.' : 'Ao salvar, sai um cupom novo com o valor para cobrar.'}</p>}
                    {cashbackAvailable > 0 && <label className="mt-3 flex cursor-pointer items-center gap-2.5 rounded-md bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900 lg:mt-2 lg:py-1.5">
                      <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={useCashback} onChange={(e) => setUseCashback(e.target.checked)} />Usar o cashback do cliente: {formatBRL(cashbackAvailable)} de desconto</label>}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-line bg-surface p-4 lg:space-y-1.5 lg:py-2.5">
                {comanda && <p className="flex justify-between text-sm text-ink-muted"><span>Já na conta {formatBRL(alreadyTotal)} + agora {formatBRL(subtotal)}</span></p>}
                {!comanda && (fee > 0 || totals.cashback > 0) && <p className="flex justify-between text-sm text-ink-muted"><span>Itens {formatBRL(totals.subtotal)}{fee > 0 && ` + entrega ${formatBRL(fee)}`}{totals.cashback > 0 && ` − cashback ${formatBRL(totals.cashback)}`}</span></p>}
                {!shiftOpen && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{original ? 'Abra o turno para editar pedidos.' : 'Abra o turno para lançar pedidos.'}</p>}
                {error && <p ref={errorRef} role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
                <div className="space-y-2 lg:flex lg:items-center lg:gap-4 lg:space-y-0">
                <p className="flex items-baseline justify-between lg:shrink-0 lg:flex-col lg:justify-start"><span className="font-semibold text-ink lg:text-[13px] lg:leading-tight">{comanda ? 'A conta fica em' : 'Total'}</span><span className="font-mono text-2xl font-bold text-ink">{formatBRL(comanda ? alreadyTotal + subtotal : totals.total)}</span></p>
                {launchButton}
                </div>
              </div>
            </section>
          </div>
        )}
      </div>

      {picking && sizesOf(picking.product).length > 0 && (
        <PizzaSheet key={picking.item?.id ?? picking.product.id} product={picking.product} initial={picking.item ? { quantity: picking.item.quantity, notes: picking.item.notes } : undefined} onClose={() => setPicking(null)}
          onAdd={(pizza, quantity, notes) => {
            const old = picking.item;
            if (old) removeItem(CART, old.id);
            const problem = tryCart(() => addItem(CART, pizza, quantity, null, notes));
            if (problem && old) restoreItems(CART, [old]);
            return problem;
          }} />
      )}
      <WaiterDonenessModal
        product={picking?.product ?? null}
        isOpen={!!picking && sizesOf(picking.product).length === 0}
        onClose={() => setPicking(null)}
        initial={picking?.item ? { doneness: picking.item.doneness, notes: picking.item.notes, quantity: picking.item.quantity } : undefined}
        onConfirm={(doneness, notes, quantity, lines, product) => {
          if (!picking) return;
          const chosen = product ?? picking.product;
          tryCart(() => {
            if (picking.item) updateItem(CART, picking.item.id, { doneness, notes, quantity, product: chosen });
            else if (lines?.length) lines.filter((l) => l.quantity > 0).forEach((l) => addItem(CART, chosen, l.quantity, l.doneness, l.notes ?? notes));
            else addItem(CART, chosen, quantity, doneness, notes);
          });
        }}
      />
    </Dialog>
  );
}
