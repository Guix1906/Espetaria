import { Banknote, Bike, Check, ChevronLeft, Coins, CreditCard, MapPin, Plus, QrCode, ShoppingBag, UtensilsCrossed } from 'lucide-react';
import { Suspense, useRef, useState, type ReactNode } from 'react';
import { lazyNamed } from '../../../lib/lazyWithReload';
import type { LatLng } from '../../courier/cityGraph';
import { BRAND } from '../../../lib/brand';
import { formatBRL, formatDoneness } from '../../../lib/formatters';
import type { DeliveryPaymentMethod, Product } from '../../../types/domain';
import type { MeatDoneness } from '../../../types/enums';
import { LoyaltyNotice, type CashbackView } from '../../loyalty/LoyaltyNotice';
import { goodPhoto, itemParts, pizzaBackground } from './art';
import { PHONE_MAX_LENGTH } from '../customerPhone';
import { Quantity } from './SandubaSheets';
import type { SavedAddress } from './useSavedAddress';

const HousePicker = lazyNamed(() => import('../../courier/HousePicker'), 'HousePicker');

export interface BagLine { id: string; productId: string; product: Product; quantity: number; doneness?: MeatDoneness | null; notes?: string | null }

export function SandubaTop({ title, onBack }: { title: string; onBack: () => void }) {
  return <div className="sd-top"><button type="button" onClick={onBack} aria-label="Voltar" className="sd-round"><ChevronLeft className="sd-ic" /></button><h1>{title}</h1></div>;
}

const lineDetail = (line: BagLine) => [itemParts(line.product.name).detail, line.doneness && formatDoneness(line.doneness), line.notes && `“${line.notes}”`].filter(Boolean).join(' · ');

/** Itens da sacola: usados na tela do celular e na coluna do notebook. */
export function SandubaBagLines({ cart, isPizza, onEdit, onChange }: { cart: BagLine[]; isPizza: (p: Product) => boolean; onEdit: (id: string) => void; onChange: (line: BagLine, delta: number) => void }) {
  return (
    <ul>
      {cart.map((line) => {
        const { title } = itemParts(line.product.name);
        const round = isPizza(line.product);
        const photo = goodPhoto(line.product);
        const detail = lineDetail(line);
        return (
          <li key={line.id} className="sd-line">
            <span aria-hidden="true" className={`sd-pic ${round ? 'is-round' : photo ? '' : 'is-logo'}`} style={{ backgroundImage: round ? pizzaBackground(line.product, true) : `url("${(photo ?? BRAND.logo).replace(/["\\\n]/g, encodeURIComponent)}")` }} />
            <div><b>{title}</b>{detail && <small>{detail}</small>}</div>
            <div className="sd-q">
              <span className="sd-price">{formatBRL(line.product.price * line.quantity)}</span>
              <button type="button" onClick={() => onEdit(line.id)} className="sd-edit" aria-label={`Editar ${title}`}>Editar</button>
              <Quantity min={0} value={line.quantity} label={title} onChange={(d) => onChange(line, d)} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

interface BagProps {
  /** Itens abaixo do mínimo (esfirra, mini burguer). */ short?: string[];
  cart: BagLine[]; subtotal: number; isOpen: boolean; error: string | null; feeNote: string | null; suggestions: Product[];
  isPizza: (p: Product) => boolean; onEdit: (id: string) => void; onChange: (line: BagLine, delta: number) => void;
  onSuggestion: (p: Product) => void; onBack: () => void; onMenu: () => void; onContinue: () => void;
}

export function SandubaBag({ short = [], cart, subtotal, isOpen, error, feeNote, suggestions, isPizza, onEdit, onChange, onSuggestion, onBack, onMenu, onContinue }: BagProps) {
  return (
    <div className="sd-page sd-narrow flex flex-col">
      <SandubaTop title="Sua sacola" onBack={onBack} />
      {error && <p role="alert" className="sd-note">{error}</p>}
      {!isOpen && <p className="sd-note">A loja está fechada agora. Sua sacola fica guardada até a gente abrir.</p>}
      {cart.length ? (
        <>
          <div className="sd-pad flex-1 pb-7">
            {short.map((text) => <p key={text} role="status" className="sd-short">{text}</p>)}
            <SandubaBagLines cart={cart} isPizza={isPizza} onEdit={onEdit} onChange={onChange} />
            {suggestions.map((p) => (
              <button key={p.id} type="button" onClick={() => onSuggestion(p)} className="sd-more" aria-label={`Adicionar ${p.name}, ${formatBRL(p.price)}`}>
                {goodPhoto(p) && <img src={goodPhoto(p)!} alt="" />}
                <span>Leve também<b>{p.name}</b><span className="sd-price">{formatBRL(p.price)}</span></span>
                <span className="sd-plus" aria-hidden="true"><Plus className="sd-ic" /></span>
              </button>
            ))}
            <button type="button" onClick={onMenu} className="sd-ghost mt-5">Adicionar mais itens</button>
          </div>
          <div className="sd-foot">
            {feeNote && <p className="mb-3 text-[16px]">{feeNote}</p>}
            <button type="button" disabled={!isOpen} onClick={onContinue} className="sd-gold">{isOpen ? <>Finalizar pedido<span className="sd-r">{formatBRL(subtotal)}</span></> : 'Loja fechada no momento'}</button>
          </div>
        </>
      ) : (
        <div className="sd-empty"><h2>Sua sacola está vazia</h2><button type="button" onClick={onMenu} className="sd-gold">Ver o cardápio</button></div>
      )}
    </div>
  );
}

type Mode = 'DELIVERY' | 'DINE_IN' | 'PICKUP';
interface Customer { name: string; phone: string; neighborhood: string; street: string; number: string; complement: string; reference: string; courierNote: string; /** Casa marcada no mapa (opcional). */ pin?: LatLng | null }
type FieldKey = 'name' | 'phone' | 'neighborhood' | 'street' | 'number';
type OptionalKey = 'complement' | 'reference' | 'courierNote';
const isOptional = (key: string): key is OptionalKey => ['complement', 'reference', 'courierNote'].includes(key);

interface CheckoutProps {
  /** Itens abaixo do mínimo para a forma de receber escolhida. */ short?: string[];
  cart: BagLine[]; subtotal: number; fee: number; feeKnown: boolean; total: number;
  mode: Mode; modes: { id: Mode; label: string }[]; onMode: (mode: Mode) => void; address?: string; eta: string;
  /** Consumo local vira comanda com o nome: sem endereço e com pagamento próprio. */
  tableMode: boolean; dinePayment: ReactNode;
  customer: Customer; saveCustomer: (patch: Partial<Customer>) => void; maskPhone: (raw: string) => string; validPhone: (phone: string) => boolean;
  zones: { name: string; fee: number }[];
  /** Endereço de quem já pediu com este WhatsApp, resumido (o completo só a loja vê). */
  saved?: SavedAddress | null; usingSaved?: boolean; onSaved?: (use: boolean) => void;
  payments: { id: DeliveryPaymentMethod; label: string; hint: string }[]; payment: DeliveryPaymentMethod; onPayment: (id: DeliveryPaymentMethod) => void; cashFields: ReactNode;
  /** Saldo de cashback do WhatsApp digitado (null = sem programa ou número incompleto). */
  cashback?: (CashbackView & { available: number; used: number; onToggle: () => void }) | null;
  isOpen: boolean; sending: boolean; error: string | null; onBack: () => void; onSend: () => void;
}

const MODE_ICON = { DELIVERY: Bike, PICKUP: ShoppingBag, DINE_IN: UtensilsCrossed };
const PAY_ICON: Record<string, typeof Bike> = { PIX: QrCode, DINHEIRO: Banknote };

/** Finalização em uma tela só: como receber, dados, pagamento e resumo. */
export function SandubaCheckout({ short = [], cart, subtotal, fee, feeKnown, total, mode, modes, onMode, address, eta, tableMode, dinePayment, customer, saveCustomer, maskPhone, validPhone, zones, saved, usingSaved = false, onSaved, payments, payment, onPayment, cashFields, cashback, isOpen, sending, error, onBack, onSend }: CheckoutProps) {
  const [tried, setTried] = useState(false);
  const [picking, setPicking] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const delivery = mode === 'DELIVERY';
  const problems: Partial<Record<FieldKey, string>> = {};
  if (customer.name.trim().length < 2) problems.name = 'Escreva o seu nome.';
  if (!validPhone(customer.phone)) problems.phone = 'Confira o número com DDD.';
  if (delivery && !usingSaved) {
    if (!zones.some((z) => z.name === customer.neighborhood)) problems.neighborhood = 'Escolha o bairro.';
    if (!customer.street.trim()) problems.street = 'Escreva a rua.';
    if (!customer.number.trim()) problems.number = 'Falta o número.';
  }
  // Quanto este pedido devolve: produtos sem a entrega e sem o cashback usado
  const paysOnline = payment === 'PIX' || payment === 'CARTAO_ONLINE';
  const earns = !tableMode && cashback?.enabled ? Math.round((subtotal - cashback.used) * cashback.pct) / 100 : 0;
  const send = () => {
    const first = (['name', 'phone', 'neighborhood', 'street', 'number'] as FieldKey[]).find((key) => problems[key]);
    setTried(true);
    if (!first) { onSend(); return; }
    const field = formRef.current?.querySelector<HTMLElement>(`#pm-${first}`);
    field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    field?.focus({ preventScroll: true });
  };
  const field = (key: FieldKey | OptionalKey, label: ReactNode, control: ReactNode, hint?: ReactNode) => {
    const problem = isOptional(key) ? undefined : problems[key];
    return (
      <div className={`sd-f ${problem && tried ? 'is-bad' : !problem && customer[key].trim() ? 'is-ok' : ''}`}>
        <label htmlFor={`pm-${key}`}>{label}</label>
        <div className="sd-field">{control}</div>
        {problem && tried && <p role="alert" className="sd-err">{problem}</p>}
        {hint}
      </div>
    );
  };
  const text = (key: FieldKey | OptionalKey, props: React.InputHTMLAttributes<HTMLInputElement>) => <input id={`pm-${key}`} value={customer[key]} onChange={(e) => saveCustomer({ [key]: e.target.value })} {...props} />;

  return (
    <div className="sd-page">
      <div className="mx-auto max-w-[1080px]"><SandubaTop title="Finalizar pedido" onBack={onBack} /></div>
      <div className="sd-checkout sd-narrow lg:max-w-[1080px]" ref={formRef}>
        <div className="pb-7">
          <section className="sd-blk" style={{ paddingTop: 10 }}>
            <h2>Como você quer receber?</h2>
            <div role="radiogroup" aria-label="Como você quer receber" className="sd-three">
              {modes.map((m) => { const Icon = MODE_ICON[m.id]; return <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} onClick={() => onMode(m.id)} className="sd-opt"><Icon className="mx-auto mb-2 h-7 w-7" aria-hidden="true" />{m.label}</button>; })}
            </div>
            <p className="sd-hint">{delivery ? `Chega em ${eta}.` : <>{tableMode ? 'Seu pedido fica numa comanda com o seu nome. O que pedir na loja entra na mesma conta.' : `Fica pronto em ${eta}. Avisamos no seu WhatsApp.`}{address && ` Endereço: ${address}.`}</>}</p>
            {short.map((item) => <p key={item} role="status" className="sd-short">{item}</p>)}
          </section>
          <section className="sd-blk">
            <h2>Seus dados</h2>
            {field('name', 'Seu nome', text('name', { autoComplete: 'name' }))}
            {field('phone', 'WhatsApp', <input id="pm-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="(99) 99999-9999" maxLength={PHONE_MAX_LENGTH} value={maskPhone(customer.phone)} onChange={(e) => saveCustomer({ phone: maskPhone(e.target.value) })} />,
              <><p className="sd-hint">{tableMode ? 'A equipe usa o nome e o WhatsApp para achar o seu pedido.' : 'A confirmação e o link para acompanhar chegam neste número.'}</p>{!tableMode && <LoyaltyNotice phone={customer.phone} />}</>)}
            {/* Quem já tem o endereço preenchido neste aparelho não precisa do resumido */}
            {delivery && saved && (usingSaved || !customer.street.trim() || !customer.number.trim()) && (
              <div role="status" className={`sd-saved ${usingSaved ? 'is-on' : ''}`}>
                <MapPin className="sd-ic" aria-hidden="true" />
                <p>{usingSaved ? 'Vamos entregar em' : 'Entregar no mesmo endereço?'}<b>{saved.street}</b><span>{saved.neighborhood}</span>
                  <small>{usingSaved ? 'O endereço completo já está com a loja.' : 'Aparece resumido para proteger você.'}</small></p>
                <button type="button" onClick={() => onSaved?.(!usingSaved)} className={usingSaved ? 'sd-ghost' : 'sd-gold'}>{usingSaved ? 'Usar outro endereço' : 'Entregar neste endereço'}</button>
              </div>
            )}
            {delivery && usingSaved && field('courierNote', <>Recado para o entregador <i>(opcional)</i></>, text('courierNote', { autoComplete: 'off', maxLength: 140, placeholder: 'Ex.: campainha quebrada, ligar' }))}
            {delivery && !usingSaved && (
              <>
                {field('neighborhood', 'Bairro', <select id="pm-neighborhood" autoComplete="address-level3" value={customer.neighborhood} onChange={(e) => saveCustomer({ neighborhood: e.target.value })}>
                  <option value="">Escolha o bairro</option>
                  {zones.map((z) => <option key={z.name} value={z.name}>{z.name} · {formatBRL(z.fee)}</option>)}
                </select>)}
                <div className="sd-two">
                  {field('street', 'Rua', text('street', { autoComplete: 'address-line1' }))}
                  {field('number', 'Número', text('number', { inputMode: 'numeric', autoComplete: 'address-line2' }))}
                </div>
                <button type="button" onClick={() => setPicking(true)} className={`sd-pin ${customer.pin ? 'is-on' : ''}`}>
                  <span aria-hidden="true">{customer.pin ? <Check className="sd-ic" /> : <MapPin className="sd-ic" />}</span>
                  <span>{customer.pin ? 'Casa marcada no mapa' : 'Marcar minha casa no mapa'}<small>{customer.pin ? 'Toque para mudar' : 'Opcional. Você vê a moto chegando e a distância certa.'}</small></span>
                </button>
                {picking && <Suspense fallback={null}><HousePicker initial={customer.pin ?? null} street={customer.street} onClose={() => setPicking(false)} onConfirm={(pin) => { saveCustomer({ pin }); setPicking(false); }} /></Suspense>}
                {field('complement', <>Complemento <i>(opcional)</i></>, text('complement', { autoComplete: 'address-line3', maxLength: 80, placeholder: 'Ex.: casa azul, portão branco' }))}
                {field('reference', <>Ponto de referência <i>(opcional)</i></>, text('reference', { autoComplete: 'off', maxLength: 120, placeholder: 'Ex.: perto da praça' }))}
                {field('courierNote', <>Recado para o entregador <i>(opcional)</i></>, text('courierNote', { autoComplete: 'off', maxLength: 140, placeholder: 'Ex.: campainha quebrada, ligar' }), <p className="sd-hint">Sai no cupom da entrega. Observação do lanche fica no próprio item.</p>)}
              </>
            )}
          </section>
          <section className="sd-blk">
            <h2>Pagamento</h2>
            {tableMode ? <div className="mt-3">{dinePayment}</div> : (
              <>
                <div role="radiogroup" aria-label="Forma de pagamento" className="sd-pays">
                  {payments.map((p) => { const Icon = PAY_ICON[p.id] ?? CreditCard; return <button key={p.id} type="button" role="radio" aria-checked={payment === p.id} onClick={() => onPayment(p.id)} className="sd-opt"><Icon className="h-7 w-7" aria-hidden="true" /><span>{p.label}<small>{p.hint}</small></span></button>; })}
                </div>
                {payment === 'DINHEIRO' && <div className="sd-cash">{cashFields}</div>}
                {cashback && cashback.available > 0 && (
                  <div className="sd-pays mt-4">
                    <button type="button" role="checkbox" aria-checked={cashback.used > 0} onClick={cashback.onToggle} className="sd-opt"><Coins className="h-7 w-7" aria-hidden="true" /><span>Quero usar meu cashback<small>{formatBRL(cashback.available)} de desconto agora{cashback.expiresAt && `. Vale até ${new Date(cashback.expiresAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`}</small></span></button>
                  </div>
                )}
                {earns > 0 && <p className="sd-hint">{cashback!.onlineOnly && !paysOnline ? `Pagando online você ganha ${formatBRL(earns)} de cashback.` : `Este pedido te dá ${formatBRL(earns)} de cashback, para usar em até ${cashback!.days} dias.`}</p>}
              </>
            )}
          </section>
        </div>
        <aside className="sd-aside">
          <section className="sd-blk pb-6">
            <h2>Resumo</h2>
            <ul className="sd-sum">
              {cart.map((line) => <li key={line.id}><span>{line.quantity}x {itemParts(line.product.name).title}{lineDetail(line) && <small>{lineDetail(line)}</small>}</span><span>{formatBRL(line.product.price * line.quantity)}</span></li>)}
              <li><span>Produtos</span><span>{formatBRL(subtotal)}</span></li>
              <li><span>{delivery ? 'Entrega' : 'Taxa'}</span><span>{!delivery ? 'Grátis' : feeKnown ? formatBRL(fee) : 'escolha o bairro'}</span></li>
              {!!cashback?.used && <li><span>Cashback</span><span>−{formatBRL(cashback.used)}</span></li>}
              <li className="sd-tot"><span>Total</span><span>{formatBRL(total)}</span></li>
            </ul>
          </section>
          <div className="sd-foot hidden lg:block">{sendButton(false)}</div>
        </aside>
        <div className="sd-foot lg:hidden">{sendButton(true)}</div>
      </div>
    </div>
  );

  function sendButton(mobile: boolean) {
    const online = !tableMode && payment === 'CARTAO_ONLINE';
    return (
      <>
        {error && <p role={mobile ? 'alert' : undefined} className="sd-err mb-2">{error}</p>}
        <button type="button" disabled={sending || !cart.length || !isOpen} onClick={send} className="sd-gold">{!isOpen ? 'Loja fechada no momento' : sending ? 'Enviando...' : <>{online ? 'Ir para o pagamento' : 'Enviar pedido'}<span className="sd-r">{formatBRL(total)}</span></>}</button>
      </>
    );
  }
}
