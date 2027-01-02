import { Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { OptionGroup } from '../../../components/ui/OptionGroup';
import { formatBRL } from '../../../lib/formatters';
import { flavorLabel, flavorPrice } from '../../../lib/pizza';
import { choiceLabel } from '../../../lib/productAvailability';
import { MAX_EXTRAS, changeExtra, countExtras } from '../../../lib/extras';
import type { ExtraChoice, MenuExtra, PizzaSize, Product } from '../../../types/domain';
import type { MeatDoneness } from '../../../types/enums';
import { goodPhoto, pizzaBackground } from './art';
import { sheetText, type ItemKind } from './itemRules';
import './sanduba.css';

/** Janela que sobe do rodapé: tela cheia no celular, centralizada no notebook. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sdel sd-shade" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={label} className="sd-sheet no-scrollbar" onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}
export const Close = ({ onClose }: { onClose: () => void }) => <button type="button" onClick={onClose} aria-label="Fechar" className="sd-round sd-close"><X className="sd-ic" /></button>;

export function Quantity({ value, onChange, min = 1, max = 99, label }: { value: number; onChange: (delta: number) => void; min?: number; max?: number; label?: string }) {
  return (
    <div className="sd-step">
      <button type="button" disabled={value <= min} onClick={() => onChange(-1)} aria-label={`Diminuir${label ? ` ${label}` : ''}`}><Minus className="h-5 w-5" /></button>
      <b aria-live="polite">{value}</b>
      <button type="button" disabled={value >= max} onClick={() => onChange(1)} aria-label={`Aumentar${label ? ` ${label}` : ''}`}><Plus className="h-5 w-5" /></button>
    </div>
  );
}

/* ---------- pizza ---------- */

/** A pizza se forma com a foto de cada sabor escolhido. Só desenho: preço e nome vêm da PizzaSheet. */
function PizzaPie({ flavors, scale, slice }: { flavors: Product[]; scale: number; slice: boolean }) {
  // Só o sabor que acabou de entrar vem deslizando
  const seen = useRef(new Set(flavors.map((f) => f.id)));
  const fresh = flavors.filter((f) => !seen.current.has(f.id)).map((f) => f.id);
  useEffect(() => { seen.current = new Set(flavors.map((f) => f.id)); });
  if (!flavors.length) return <div className="sd-pie"><div className="sd-none">Escolha o primeiro sabor</div></div>;
  const angle = slice ? 60 : 360 / flavors.length;
  return (
    <div className="sd-pie" aria-hidden="true" style={{ transform: `scale(${scale})` }}>
      {flavors.map((flavor, i) => {
        const from = slice ? 150 : i * angle;
        const middle = ((from + angle / 2) * Math.PI) / 180;
        const [dx, dy] = [Math.sin(middle), -Math.cos(middle)];
        const gap = flavors.length > 1 ? 4 : 0;
        const mask = angle < 360 ? `conic-gradient(from ${from}deg, #000 0 ${angle}deg, transparent ${angle + 0.3}deg)` : undefined;
        return (
          <div key={flavor.id} className={fresh.includes(flavor.id) ? 'is-new' : undefined} style={{
            backgroundImage: pizzaBackground(flavor), WebkitMaskImage: mask, maskImage: mask,
            left: dx * gap, right: -dx * gap, top: dy * gap, bottom: -dy * gap,
            ...(slice ? { transform: 'translateY(-70px) scale(1.7)', transformOrigin: '50% 75%' } : {}),
            ['--dx' as string]: `${dx * 190}px`, ['--dy' as string]: `${dy * 190}px`,
          }} />
        );
      })}
    </div>
  );
}

/** Rodapé com a loja fechada: quando abre e quanto custa o que foi montado. */
const ClosedFoot = ({ text, total }: { text: string; total: number }) => <div role="status" aria-disabled="true" className="sd-gold">{text}{total > 0 && <span className="sd-r">{formatBRL(total)}</span>}</div>;

export interface SandubaPizzaProps {
  closedText?: string | null;
  base: Product; sizes: PizzaSize[]; size: PizzaSize | null; flavors: Product[]; max: number; full: boolean; mixedPrices: boolean;
  groups: { name: string; items: Product[] }[];
  quantity: number; notes: string; error: string | null; missing: string | null; total: number; editing: boolean;
  chooseSize: (id: string) => void; toggle: (id: string) => void; setQuantity: (update: (q: number) => number) => void; setNotes: (value: string) => void;
  onClose: () => void; onSubmit: () => void;
}

export function SandubaPizzaView({ closedText, base, sizes, size, flavors, max, full, mixedPrices, groups, quantity, notes, error, missing, total, editing, chooseSize, toggle, setQuantity, setNotes, onClose, onSubmit }: SandubaPizzaProps) {
  // Sem tamanho escolhido ainda não há lista de sabores: mostra o que foi tocado no cardápio
  const shown = size ? flavors : [base];
  const slice = !!size && /fatia/i.test(size.label);
  const whole = sizes.filter((s) => !/fatia/i.test(s.label));
  const position = size ? whole.findIndex((s) => s.id === size.id) : whole.length - 1;
  const scale = slice ? 0.8 : 0.76 + 0.24 * (whole.length > 1 ? Math.max(position, 0) / (whole.length - 1) : 1);
  const sizesRef = useRef<HTMLDivElement>(null);
  const flavorsRef = useRef<HTMLDivElement>(null);
  const mix = !!size && max > 1;
  const mixable = sizes.some((s) => s.max_flavors > 1);
  // Escolheu um tamanho que aceita mais de um sabor: a janela desce sozinha até os sabores (pedido do dono, 27/12)
  const goToFlavors = useRef(false);
  useEffect(() => {
    if (!goToFlavors.current) return;
    goToFlavors.current = false;
    if (mix) flavorsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [mix, size?.id]);
  const pickSize = (id: string) => { goToFlavors.current = id !== size?.id; chooseSize(id); };
  const submit = () => {
    if (!missing) { onSubmit(); return; }
    const el = size ? flavorsRef.current : sizesRef.current;
    el?.scrollIntoView({ behavior: 'smooth', block: size ? 'start' : 'center' });
    el?.classList.remove('sd-need'); void el?.offsetWidth; el?.classList.add('sd-need');
  };
  return (
    <Sheet label="Montar pizza" onClose={onClose}>
      <div className="sd-stage is-pizza"><div className="sd-rays" aria-hidden="true" /><Close onClose={onClose} /><PizzaPie flavors={shown} scale={scale} slice={slice} /></div>
      <div className="sd-grow pb-7">
        <div className="sd-head">
          <h2>{mixable ? 'Monte sua pizza' : flavorLabel(base.name)}</h2>
          <p aria-live="polite">{shown.length ? shown.map((f) => `${shown.length > 1 ? `1/${shown.length} ` : ''}${flavorLabel(f.name)}`).join(' + ') : 'Nenhum sabor escolhido'}</p>{(!mixable || (size && max === 1)) && shown.length === 1 && shown[0]!.description && <p className="sd-about">{shown[0]!.description}</p>}
        </div>
        <div className="sd-blk" ref={sizesRef}>
          <h3>{mixable ? '1. Escolha o tamanho' : 'Tamanho'}</h3>
          <div role="radiogroup" aria-label="Tamanho da pizza" className="sd-three">
            {sizes.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={s.id === size?.id} onClick={() => pickSize(s.id)} className="sd-opt">
                <b>{s.label}</b>{formatBRL(flavorPrice(s, base) ?? 0)}<small>{s.max_flavors > 1 ? `até ${s.max_flavors} sabores` : '1 sabor'}</small>
              </button>
            ))}
          </div>
        </div>
        {mix && (
          <div className="sd-blk sd-pick" role="group" aria-label="Sabores" ref={flavorsRef}>
            <div className="sd-pick-top">
              <h3>2. Escolha os sabores</h3>
              <p aria-live="polite"><b>{flavors.length} de até {max}.</b> {full ? 'Para trocar, tire um dos escolhidos.' : flavors.length ? `Escolha mais ${max - flavors.length} ou siga assim.` : 'Escolha pelo menos 1.'}</p>
            </div>
            {mixedPrices && <p>Vale o preço do sabor mais caro.</p>}
            {groups.map((group) => (
              <div key={group.name}>
                <p className="sd-group">{group.name}</p>
                <div className="sd-flavors">
                  {group.items.map((p) => {
                    const on = flavors.some((f) => f.id === p.id);
                    return (
                      <button key={p.id} type="button" aria-pressed={on} disabled={!on && full} onClick={() => toggle(p.id)} className="sd-opt">
                        <span className="sd-thumb" aria-hidden="true" style={{ backgroundImage: pizzaBackground(p, true) }} /><span>{flavorLabel(p.name)}{p.description && <small>{p.description}</small>}</span>
                        <span className="sd-r">{on ? 'Tirar' : mixedPrices ? formatBRL(flavorPrice(size, p) ?? 0) : ''}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="sd-blk"><label htmlFor="pizza-notes">Observação <i>(opcional)</i></label><input id="pizza-notes" value={notes} maxLength={140} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: sem cebola" /></div>
      </div>
      <div className="sd-foot">
        {error && <p role="alert" className="sd-err mb-2">{error}</p>}
        {closedText ? <ClosedFoot text={closedText} total={total} /> : <div className="sd-buy">
          <Quantity value={quantity} max={30} onChange={(d) => setQuantity((q) => q + d)} />
          <button type="button" aria-disabled={!!missing} onClick={submit} className="sd-gold">{missing ?? <><span className="text-left">{editing ? 'Salvar' : 'Adicionar'}{mix && <small className="sd-with">{flavors.length} {flavors.length > 1 ? 'sabores' : 'sabor'}</small>}</span><span className="sd-r">{formatBRL(total)}</span></>}</button>
        </div>}
      </div>
    </Sheet>
  );
}

/* ---------- lanche, combo, batata... ---------- */

const FIRST_EXTRAS = 6;

/** Adicionais pagos: os seis primeiros à vista e o resto num toque. O escolhido nunca fica escondido. */
function Extras({ extras, picked, onPicked, qty }: { extras: MenuExtra[]; picked: ExtraChoice[]; onPicked: (update: (picked: ExtraChoice[]) => ExtraChoice[]) => void; qty: number }) {
  const [all, setAll] = useState(extras.length <= FIRST_EXTRAS + 1);
  const countOf = (id: string) => picked.find((p) => p.id === id)?.qty ?? 0;
  const shown = all ? extras : extras.filter((e, i) => i < FIRST_EXTRAS || countOf(e.id) > 0);
  const change = (id: string, delta: number) => onPicked((current) => changeExtra(current, id, delta));
  const full = countExtras(picked) >= MAX_EXTRAS;
  return (
    <div className="sd-blk" role="group" aria-label="Adicionais">
      <h3>Adicionais</h3>
      <p aria-live="polite">{full ? `Chegou ao limite de ${MAX_EXTRAS} por item.` : qty > 1 ? `Opcional. Vale para os ${qty}.` : 'Opcional.'}</p>
      <ul className="sd-extras">
        {shown.map((e) => {
          const count = countOf(e.id);
          return (
            <li key={e.id} className={count ? 'is-on' : undefined}>
              <span><b>{e.name}</b>+ {formatBRL(e.price)}</span>
              {count
                ? <Quantity value={count} min={0} max={full ? count : MAX_EXTRAS} label={e.name} onChange={(d) => change(e.id, d)} />
                : <button type="button" disabled={full} onClick={() => change(e.id, 1)} aria-label={`Adicionar ${e.name}, ${formatBRL(e.price)}`} className="sd-round"><Plus className="sd-ic" /></button>}
            </li>
          );
        })}
      </ul>
      {!all && <button type="button" onClick={() => setAll(true)} className="sd-ghost sd-more">Ver todos os {extras.length} adicionais</button>}
    </div>
  );
}

const MEAT: Record<string, string> = { MAL_PASSADA: '#d8485a', AO_PONTO: '#c97a72', BEM_PASSADA: '#8a5540' };

export interface SandubaProductProps {
  closedText?: string | null;
  /** Total quando cada unidade tem o seu preço (sucos); sem ele vale preço x quantidade. */
  total?: number; optionDetail?: (option: string) => string; notesExample?: string;
  product: Product; editing: boolean; /** Preço de um, já com os adicionais. */ unitPrice: number;
  extras: MenuExtra[]; picked: ExtraChoice[]; onPicked: (update: (picked: ExtraChoice[]) => ExtraChoice[]) => void; qty: number; setQty: (update: (q: number) => number) => void;
  donenessOptions: { id: MeatDoneness; label: string }[]; doneness: MeatDoneness | null; onDoneness: (id: MeatDoneness) => void; flagDoneness: boolean;
  /** Sabores do dia (suco...): um por unidade. */
  flavors: string[]; choices: (string | null)[]; onChoice: (index: number, value: string | null) => void; flagChoice: boolean;
  /** Carne (gado ou frango) ou arroz: um por unidade. */
  kind: ItemKind | null; kinds: (string | null)[]; onKind: (index: number, value: string | null) => void; flagKind: boolean;
  needsDoneness: boolean; /** Sorvete sem lista: o cliente escreve o sabor. */ writeFlavor: boolean; flagNotes: boolean;
  notes: string; setNotes: (value: string) => void; error: string | null; missing: string | null; onClose: () => void; onSubmit: () => void;
}

export function SandubaProductView({ closedText, total, optionDetail, notesExample = 'Ex.: sem cebola', kind, kinds, onKind, flagKind, needsDoneness, writeFlavor, flagNotes, product, editing, unitPrice, extras, picked, onPicked, qty, setQty, donenessOptions, doneness, onDoneness, flagDoneness, flavors, choices, onChoice, flagChoice, notes, setNotes, error, missing, onClose, onSubmit }: SandubaProductProps) {
  const photo = goodPhoto(product);
  const choicesRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const about = sheetText(product.description);
  const submit = () => {
    if (missing) {
      const el = writeFlavor ? notesRef.current : choicesRef.current;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.classList.remove('sd-need'); void el?.offsetWidth; el?.classList.add('sd-need');
    }
    onSubmit();
  };
  return (
    <Sheet label={product.name} onClose={onClose}>
      {photo ? <div className="sd-photo"><img src={photo} alt="" /><Close onClose={onClose} /></div> : <div className="sd-plain"><button type="button" onClick={onClose} aria-label="Fechar" className="sd-round"><X className="sd-ic" /></button></div>}
      <div className="sd-grow pb-7">
        <div className="sd-head"><h2>{product.name}</h2>{about && <p>{about}</p>}</div>
        <div ref={choicesRef}>
          {kind && (
            <div className="sd-blk space-y-4">
              {Array.from({ length: qty }, (_, i) => <OptionGroup key={i} title={qty > 1 ? `${kind.label} do ${i + 1}º` : kind.label} hint="escolha 1" options={kind.options} value={kinds[i] ?? null} onChange={(value) => onKind(i, value)} />)}
              {flagKind && <p role="alert" className="sd-err">{kind.label === 'Carne' ? 'Escolha a carne para continuar.' : 'Escolha o arroz para continuar.'}</p>}
            </div>
          )}
          {needsDoneness && (
            <div className="sd-blk">
              <h3>Ponto da carne</h3>
              {flagDoneness && !doneness ? <p role="alert" className="sd-err">Escolha o ponto da carne para continuar.</p> : <p>{qty > 1 ? `Vale para os ${qty}.` : 'Escolha um.'}</p>}
              <div role="radiogroup" aria-label="Ponto da carne" className="sd-three">
                {donenessOptions.map((d) => (
                  <button key={d.id} type="button" role="radio" aria-checked={doneness === d.id} onClick={() => onDoneness(d.id)} className="sd-opt">
                    <svg viewBox="0 0 72 34" width="72" height="34" aria-hidden="true"><rect width="72" height="34" rx="15" fill="#4a2012" /><rect x="6" y="7" width="60" height="20" rx="10" fill="#7b3d22" /><rect x="11" y="11" width="50" height="12" rx="6" fill={MEAT[d.id]} /></svg>{d.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {flavors.length > 0 && (
            <div className="sd-blk space-y-4">
              {Array.from({ length: qty }, (_, i) => <OptionGroup key={i} title={qty > 1 ? `${choiceLabel(product.description)} do ${i + 1}º` : choiceLabel(product.description)} hint="escolha 1" options={flavors} detail={optionDetail} value={choices[i] ?? null} onChange={(value) => onChoice(i, value)} />)}
              {flagChoice && <p role="alert" className="sd-err">{choiceLabel(product.description) === 'Bebida' ? 'Escolha a bebida para continuar.' : 'Escolha o sabor para continuar.'}</p>}
            </div>
          )}
        </div>
        {extras.length > 0 && <Extras extras={extras} picked={picked} onPicked={onPicked} qty={qty} />}
        <div className="sd-blk" ref={notesRef}><label htmlFor="pm-notes">{writeFlavor ? 'Qual sabor?' : <>Observação <i>(opcional)</i></>}</label><input id="pm-notes" value={notes} maxLength={140} onChange={(e) => setNotes(e.target.value)} placeholder={writeFlavor ? 'Escreva o sabor' : notesExample} />{flagNotes && <p role="alert" className="sd-err">Escreva o sabor para continuar.</p>}</div>
      </div>
      <div className="sd-foot">
        {error && <p role="alert" className="sd-err mb-2">{error}</p>}
        {closedText ? <ClosedFoot text={closedText} total={total ?? unitPrice * qty} /> : <div className="sd-buy">
          <Quantity value={qty} onChange={(d) => setQty((q) => Math.max(1, q + d))} />
          <button type="button" aria-disabled={!!missing} onClick={submit} className="sd-gold">{missing ?? <>{editing ? 'Salvar' : 'Adicionar'}<span className="sd-r">{formatBRL(total ?? unitPrice * qty)}</span></>}</button>
        </div>}
      </div>
    </Sheet>
  );
}
