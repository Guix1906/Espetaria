import { BRAND } from '../../lib/brand';
import { Button } from '../../components/ui/Button';
import { OptionGroup } from '../../components/ui/OptionGroup';
import { Stepper } from '../../components/ui/Stepper';
import { Check, ChevronDown, Minus, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatBRL, formatDoneness } from '../../lib/formatters';
import { MAX_EXTRAS, changeExtra, countExtras, extrasFor, withExtras, withoutExtras } from '../../lib/extras';
import { useStockStore } from '../../stores/useStockStore';
import type { ExtraChoice, Product } from '../../types/domain';
import type { MeatDoneness } from '../../types/enums';
import { WaiterSheet } from './WaiterSheet';
import { triggerHaptic } from '../../lib/haptics';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { productFlavors } from '../../lib/productAvailability';
import { expandUnits, groupUnits, type OrderUnit } from './orderUnits';

export interface MultiDonenessItem {
  /** Observação desta linha (arroz ou sabor próprio da unidade). */
  notes?: string;
  doneness: MeatDoneness | null;
  quantity: number;
}

export interface WaiterDonenessModalProps {
  product: Product | null;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (
    doneness: MeatDoneness | null,
    notes: string,
    quantity: number,
    multiDoneness?: MultiDonenessItem[],
    /** O produto com os adicionais escolhidos (nome e preço); sem adicionais, o próprio produto. */
    item?: Product
  ) => void;
  /** Quanto ainda dá para pedir (estoque do turno menos o rascunho). */
  maxQuantity?: number;
  /** Valores já escolhidos, ao alterar um item do rascunho. */
  initial?: { doneness: MeatDoneness | null; notes: string | null; quantity: number };
}

/** Só 3 pontos (os intermediários saíram do atendimento; o banco ainda aceita os antigos). */
export const DONENESS_OPTIONS: { value: MeatDoneness; label: string; description: string; swatch: string }[] = [
  { value: 'MAL_PASSADA', label: 'Mal passada', description: 'Selada por fora, centro vermelho.', swatch: '#A3282E' },
  { value: 'AO_PONTO', label: 'Ao ponto', description: 'Centro rosado. Padrão da casa.', swatch: '#D0673F' },
  { value: 'BEM_PASSADA', label: 'Bem passada', description: 'Totalmente cozida e bem tostada.', swatch: '#5A4A42' },
];
const COMMON_NOTES = BRAND.id === 'pontox'
  ? ['Entrada primeiro', 'Prato principal', 'Molho à parte', 'Sem cebola', 'Para compartilhar', 'Pouco sal']
  : ['Bem assado', 'Para levar', 'Sem sal grosso', 'Pouco sal', 'Mais torradinho', 'Cortar em aperitivo', 'Farofa à parte'];
const KITCHEN_COURSE_NOTES = ['Entrada primeiro', 'Prato principal', 'Servir junto', 'Molho à parte', 'Sem cebola', 'Para compartilhar'];
// O arroz sai daqui: é escolhido só entre os sabores do dia (Configurações)
// "Bem assado" e "Para levar": o que os garçons mais digitavam à mão na Sabor da Carne (27/12)
const ACOMPANHAMENTO_NOTES = BRAND.id === 'pontox' ? ['Sem cebola', 'Farofa à parte'] : ['Bem assado', 'Para levar', 'Sem cebola', 'Farofa à parte'];
export const NO_RICE = 'Sem arroz';
const NO_COUNTS: Record<string, number> = { MAL_PASSADA: 0, AO_PONTO: 0, BEM_PASSADA: 0 };
const DONENESS_THEME: Record<string, { activeBorder: string; activeBg: string; tag: string }> = {
  MAL_PASSADA: { activeBorder: 'border-rose-400', activeBg: 'bg-rose-50/80', tag: 'Suculenta' },
  AO_PONTO: { activeBorder: 'border-amber-400', activeBg: 'bg-amber-50/80', tag: 'Padrão da casa' },
  BEM_PASSADA: { activeBorder: 'border-stone-400', activeBg: 'bg-stone-100', tag: 'Bem tostada' },
};

/** Detecta se o produto é um suco/bebida que precisa de escolha de sabor. */
function isJuiceProduct(product: Product): boolean {
  return /suco|refresco|bebida/i.test(product.name);
}

function DonenessForm({ product: given, onClose, onConfirm, maxQuantity, initial }: { product: Product; onClose: () => void; onConfirm: WaiterDonenessModalProps['onConfirm']; maxQuantity?: number; initial?: WaiterDonenessModalProps['initial'] }) {
  const isEditing = !!initial;
  const { settings } = useSettingsStore();
  const product = withoutExtras(given, useStockStore((s) => s.products));
  const extras = extrasFor(product, settings.menu_extras);
  const [picked, setPicked] = useState<ExtraChoice[]>(given.extras ?? []);
  const chosen = withExtras(product, picked, extras);
  const extraCount = (id: string) => picked.find((p) => p.id === id)?.qty ?? 0;
  const extrasFull = countExtras(picked) >= MAX_EXTRAS;
  const pickExtra = (id: string, delta: number) => { triggerHaptic(25); setPicked((list) => changeExtra(list, id, delta)); };

  const isCombo = /acompanhamento/i.test(product.name);
  const isRiceOnly = /arroz/i.test(product.name) && !isCombo;
  const isRiceOrCombo = isCombo || isRiceOnly;
  const isJuice = isJuiceProduct(product) || (product.sector === 'KITCHEN' && product.type === 'BEBIDA');
  const riceOptions = settings.daily_rice_flavors ?? [];
  // Lista do arroz não chegou neste aparelho: busca de novo em vez de sumir com a pergunta
  const riceMissing = isRiceOrCombo && riceOptions.length === 0;
  useEffect(() => { if (riceMissing) void useSettingsStore.getState().loadRemoteSettings(); }, [riceMissing]);
  // Sabores vêm só das Configurações do dia: sem cadastro, o grupo não aparece
  const flavors = productFlavors(product.description);
  const choices = flavors.length ? flavors : isRiceOrCombo && riceOptions.length ? (isCombo ? [...riceOptions, NO_RICE] : riceOptions) : isJuice && BRAND.id !== 'pontox' ? settings.daily_juice_flavors ?? [] : [];
  // Completo nunca sai sem o arroz escolhido (nem quando a lista ainda não chegou)
  const choiceRequired = flavors.length > 0 || isCombo;

  // Arroz/sabor fica separado da observação livre; os dois só se juntam ao salvar
  const initialTags = (initial?.notes ?? '').split(',').map((note) => note.trim()).filter(Boolean);
  const [choice, setChoice] = useState<string | null>(() => initialTags.find((tag) => choices.includes(tag)) ?? null);
  const [notes, setNotes] = useState(() => initialTags.filter((tag) => !choices.includes(tag)).join(', '));
  const [selectedDoneness, setSelectedDoneness] = useState<MeatDoneness | null>(initial?.doneness ?? null);
  const [quantity, setQuantity] = useState(initial?.quantity ?? 1);
  // Nenhum ponto vem marcado: o garçom sempre pergunta ao cliente
  const [donenessCounts, setDonenessCounts] = useState<Record<string, number>>(() => (
    initial?.doneness ? { ...NO_COUNTS, [initial.doneness]: initial.quantity } : NO_COUNTS
  ));
  // Arroz ou sabor de cada unidade: dois Completos podem ter arroz diferente
  const [unitChoices, setUnitChoices] = useState<Record<string, string | null>>({});
  const [showNotes, setShowNotes] = useState(!!notes);
  const [addedCount, setAddedCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const suggestedNotes = isJuice
    ? []
    : isCombo
      ? ACOMPANHAMENTO_NOTES
      : product.allows_doneness
        ? COMMON_NOTES
        : BRAND.id === 'pontox' && product.sector === 'KITCHEN'
          ? KITCHEN_COURSE_NOTES
          : [];
  const noteTags = notes.split(',').map((note) => note.trim()).filter(Boolean);

  const totalDonenessQuantity = Object.values(donenessCounts).reduce((sum, n) => sum + (n || 0), 0);
  const effectiveQuantity = product.allows_doneness && !isEditing ? totalDonenessQuantity : quantity;
  const canAddMore = maxQuantity === undefined || effectiveQuantity < maxQuantity;

  // Item antigo com ponto intermediário continua visível ao alterar
  const options = !selectedDoneness || DONENESS_OPTIONS.some((o) => o.value === selectedDoneness) ? DONENESS_OPTIONS
    : [...DONENESS_OPTIONS, { value: selectedDoneness, label: formatDoneness(selectedDoneness), description: 'Ponto escolhido antes.', swatch: '#C98A1B' }];

  const needsDoneness = product.allows_doneness && (isEditing ? !selectedDoneness : totalDonenessQuantity === 0);
  const units: OrderUnit[] = isEditing ? [] : expandUnits(DONENESS_OPTIONS.map((o) => o.value), product.allows_doneness ? donenessCounts : null, quantity);
  const choiceOf = (unit: OrderUnit, index: number) => (unit.key in unitChoices ? unitChoices[unit.key] ?? null : index === 0 && Object.keys(unitChoices).length === 0 ? choice : null);
  const pickChoice = (unit: OrderUnit | undefined, index: number, value: string | null) => {
    setErrorMessage(null);
    if (index === 0) setChoice(value);
    if (!unit) return;
    setUnitChoices((current) => {
      const seeded = Object.keys(current).length === 0 && units[0] ? { [units[0].key]: choice } : current;
      return { ...seeded, [unit.key]: value };
    });
  };
  const missingChoices = choiceRequired && !isEditing ? units.filter((unit, index) => !choiceOf(unit, index)).length : 0;
  const needsChoice = choiceRequired && (isEditing || units.length === 0 ? !choice : missingChoices > 0);
  const missingLabel = needsDoneness ? 'Escolha o ponto da carne' : needsChoice ? (flavors.length ? 'Escolha o sabor' : 'Escolha o arroz') + (units.length > 1 ? ` (falta ${missingChoices})` : '') : null;
  const canRepeat = !isEditing && (product.allows_doneness || choiceRequired);

  const updateDonenessCount = (d: MeatDoneness, delta: number) => {
    triggerHaptic(25);
    setErrorMessage(null);
    setDonenessCounts((prev) => {
      const current = prev[d] || 0;
      const next = Math.max(0, current + delta);
      if (delta > 0 && maxQuantity !== undefined && totalDonenessQuantity >= maxQuantity) {
        return prev;
      }
      return { ...prev, [d]: next };
    });
  };

  // Com até 1 espeto, tocar na linha troca o ponto; o "+" é que soma outro espeto
  const handleRowClick = (d: MeatDoneness) => {
    triggerHaptic(25);
    setErrorMessage(null);
    if (totalDonenessQuantity <= 1) setDonenessCounts({ ...NO_COUNTS, [d]: 1 });
  };

  const toggleNote = (tag: string) => {
    setNotes((noteTags.includes(tag) ? noteTags.filter((note) => note !== tag) : [...noteTags, tag]).join(', '));
  };

  const handleConfirm = (repeat = false) => {
    triggerHaptic(40);
    if (missingLabel) {
      setErrorMessage(`${missingLabel} para continuar.`);
      return;
    }
    setErrorMessage(null);
    const typedNotes = product.allows_notes ? notes.trim() : '';
    const finalNotes = [choice, typedNotes].filter(Boolean).join(', ');
    try {
      if (choiceRequired && !isEditing) {
        const byIndex = new Map(units.map((unit, index) => [unit.key, choiceOf(unit, index)]));
        const lines = groupUnits(units, (unit) => byIndex.get(unit.key) ?? null, typedNotes);
        onConfirm(lines[0]?.doneness ?? null, lines[0]?.notes ?? typedNotes, units.length, lines, chosen);
      } else if (product.allows_doneness && !isEditing) {
        const multi: MultiDonenessItem[] = Object.entries(donenessCounts)
          .filter(([_, q]) => q > 0)
          .map(([d, q]) => ({ doneness: d as MeatDoneness, quantity: q }));
        const primary = multi[0]?.doneness ?? null;
        onConfirm(primary, finalNotes, totalDonenessQuantity, multi, chosen);
      } else {
        onConfirm(product.allows_doneness ? selectedDoneness : null, finalNotes, quantity, undefined, chosen);
      }
      if (!repeat) { onClose(); return; }
      // Próximo espeto da mesma mesa, com outras escolhas
      setAddedCount((count) => count + effectiveQuantity);
      setDonenessCounts(NO_COUNTS);
      setQuantity(1);
      setChoice(null);
      setUnitChoices({});
      setPicked([]);
      setNotes('');
      setShowNotes(false);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Não foi possível adicionar este produto. Tente novamente.');
    }
  };

  return (
    <WaiterSheet label={`Personalizar ${product.name}`} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 pb-3">
        <div className="min-w-0"><h2 className="text-lg font-bold leading-tight text-ink">{product.name}</h2><p className="mt-0.5 font-mono text-base text-ink-muted">{formatBRL(chosen.price)} por unidade</p></div>
        <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line text-ink" aria-label="Fechar personalização" onClick={onClose}><X className="h-5 w-5" /></button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {addedCount > 0 && <p role="status" className="notice items-center border-emerald-200 bg-emerald-50 py-2 text-emerald-800"><Check className="h-4 w-4 shrink-0" aria-hidden="true" />{addedCount} {addedCount === 1 ? 'adicionado' : 'adicionados'} ao pedido. Escolha o próximo.</p>}
        {errorMessage && <div className="notice border-rose-200 bg-rose-50 text-rose-800" role="alert">{errorMessage}</div>}
        {(!product.allows_doneness || isEditing) && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-base font-semibold text-ink">Quantidade</span>
            <div className="flex items-center gap-2">
              <button type="button" className="flex h-11 w-11 items-center justify-center rounded-md border border-line disabled:opacity-40" aria-label="Diminuir quantidade" disabled={quantity <= 1} onClick={() => setQuantity(Math.max(1, quantity - 1))}><Minus className="h-4 w-4" /></button>
              <output aria-live="polite" className="w-8 text-center font-mono text-xl font-bold">{quantity}</output>
              <button type="button" className="flex h-11 w-11 items-center justify-center rounded-md border border-brand-200 bg-brand-50 text-brand-500 disabled:opacity-40" aria-label="Aumentar quantidade" disabled={maxQuantity !== undefined && quantity >= maxQuantity} onClick={() => setQuantity(maxQuantity !== undefined ? Math.min(maxQuantity, quantity + 1) : quantity + 1)}><Plus className="h-4 w-4" /></button>
            </div>
          </div>
        )}
        {product.allows_doneness && <fieldset className="space-y-2.5">
          <legend className="mb-2 text-base font-semibold text-ink">Ponto da carne <span className="font-normal text-ink-muted">· obrigatório</span></legend>
          {!isEditing && <p className="-mt-1 text-sm text-ink-muted">Toque no ponto para escolher. Pontos diferentes no mesmo pedido: use o + de cada um.</p>}
          {options.map((option) => {
            const on = selectedDoneness === option.value;
            const count = donenessCounts[option.value] || 0;
            const theme = DONENESS_THEME[option.value] || { activeBorder: 'border-brand-500', activeBg: 'bg-brand-50', tag: '' };
            if (!isEditing) {
              return (
                <div key={option.value} className={`flex items-center gap-2 rounded-xl border pr-2 transition-all duration-150 ${count > 0 ? `${theme.activeBorder} ${theme.activeBg} shadow-xs` : 'border-line bg-surface hover:border-line-strong'}`}>
                  <button type="button" aria-pressed={count > 0} onClick={() => handleRowClick(option.value)} className="flex min-h-[54px] min-w-0 flex-1 items-center justify-between gap-2.5 px-3.5 text-left">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="h-7 w-2 shrink-0 rounded-full shadow-xs" style={{ background: option.swatch }} aria-hidden="true" />
                      <div className="min-w-0">
                        <span className="block text-[17px] font-bold text-ink leading-tight">{option.label}</span>
                        <span className="block text-[12px] text-ink-muted leading-tight mt-0.5">{option.description}</span>
                      </div>
                    </div>
                    {theme.tag && (
                      <span className="hidden sm:inline-block shrink-0 text-xs font-medium text-ink-muted">
                        {theme.tag}
                      </span>
                    )}
                  </button>
                  {count > 0 ? (
                    <Stepper size={44} qty={count} label={option.label} plusDisabled={!canAddMore} onMinus={() => updateDonenessCount(option.value, -1)} onPlus={() => updateDonenessCount(option.value, 1)} />
                  ) : (
                    <button type="button" disabled={!canAddMore} onClick={() => updateDonenessCount(option.value, 1)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line-strong text-brand-600 hover:bg-brand-50 active:scale-95 disabled:opacity-40" aria-label={`Adicionar ${option.label}`}><Plus className="h-5 w-5" /></button>
                  )}
                </div>
              );
            }
            return (
              <label key={option.value} className={`flex min-h-[54px] cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-all duration-150 ${on ? `${theme.activeBorder} ${theme.activeBg} shadow-xs` : 'border-line bg-surface hover:border-line-strong'}`}>
                <input type="radio" name="meat-doneness" value={option.value} checked={on} onChange={() => { setSelectedDoneness(option.value); setErrorMessage(null); }} className="h-5 w-5 shrink-0 accent-brand-500" />
                <span className="h-7 w-2 shrink-0 rounded-full shadow-xs" style={{ background: option.swatch }} aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <span className="block text-[17px] font-bold text-ink leading-tight">{option.label}</span>
                  <span className="block text-[12px] text-ink-muted leading-tight mt-0.5">{option.description}</span>
                </div>
                {on && <Check className="h-5 w-5 text-brand-600 shrink-0" aria-hidden="true" />}
              </label>
            );
          })}
        </fieldset>}
        {riceMissing && !flavors.length && (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-base text-amber-900" role="status">
            Arroz do dia não carregou neste celular. Aguarde um instante; se não aparecer, peça ao gerente para cadastrar o arroz do dia.
          </p>
        )}
        {choices.length > 0 && (choiceRequired && units.length > 1
          ? units.map((unit, index) => (
              <OptionGroup key={unit.key} title={`${flavors.length ? 'Sabor' : 'Arroz'} do ${index + 1}º${unit.doneness ? ` · ${formatDoneness(unit.doneness)}` : ''}`} hint="obrigatório" options={choices} value={choiceOf(unit, index)} onChange={(value) => pickChoice(unit, index, value)} />
            ))
          : <OptionGroup title={flavors.length ? 'Sabor' : isRiceOrCombo ? 'Arroz do dia' : 'Sabor do dia'} hint={choiceRequired ? 'obrigatório' : 'opcional'} options={choices} value={choiceRequired && units[0] ? choiceOf(units[0], 0) : choice} onChange={(value) => (choiceRequired && !isEditing ? pickChoice(units[0], 0, value) : (setChoice(value), setErrorMessage(null)))} />)}
        {extras.length > 0 && (
          <details open={isEditing && picked.length > 0} className="group rounded-xl border border-line-strong">
            <summary className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 px-3.5 text-base font-semibold text-ink">Adicionais<span className="ml-auto font-normal text-ink-muted">{picked.length ? `+ ${formatBRL(chosen.price - product.price)}` : 'opcional'}</span><ChevronDown className="h-5 w-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
            {effectiveQuantity > 1 && <p className="px-3.5 pb-1 text-sm text-ink-muted">Vale para os {effectiveQuantity}. Só em um? Adicione ele separado.</p>}
            <ul className="divide-y divide-line px-3.5">
              {extras.map((extra) => (
                <li key={extra.id} className="flex min-h-[52px] items-center justify-between gap-3">
                  <span className="min-w-0 text-base text-ink">{extra.name} <span className="font-mono text-ink-muted">+ {formatBRL(extra.price)}</span></span>
                  {extraCount(extra.id)
                    ? <Stepper size={44} qty={extraCount(extra.id)} label={extra.name} plusDisabled={extrasFull} onMinus={() => pickExtra(extra.id, -1)} onPlus={() => pickExtra(extra.id, 1)} />
                    : <button type="button" disabled={extrasFull} onClick={() => pickExtra(extra.id, 1)} aria-label={`Adicionar ${extra.name}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line-strong text-brand-600 disabled:opacity-40"><Plus className="h-5 w-5" /></button>}
                </li>
              ))}
            </ul>
          </details>
        )}
        {product.allows_notes && <div>
          {suggestedNotes.length > 0 && <>
            <p className="mb-2 text-base font-semibold text-ink">Pedidos comuns <span className="font-normal text-ink-muted">· opcional</span></p>
            <div className="mb-2 flex flex-wrap gap-2">{suggestedNotes.map((tag) => {
              const on = noteTags.includes(tag);
              return <button key={tag} type="button" aria-pressed={on} onClick={() => toggleNote(tag)} className={`flex min-h-[44px] items-center gap-1.5 rounded-md border px-3 text-[15px] font-medium ${on ? 'border-brand-500 bg-brand-500 text-white' : 'border-line-strong bg-surface text-ink'}`}>{on && <Check className="h-4 w-4" aria-hidden="true" />}{tag}</button>;
            })}</div>
          </>}
          {showNotes || (!suggestedNotes.length && !choices.length && !product.allows_doneness) ? <>
            <label htmlFor="doneness-notes" className="mb-2 block text-base font-semibold text-ink">Observação</label>
            <textarea id="doneness-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder={isJuice ? 'Ex.: Com gelo, sem açúcar...' : isCombo ? 'Ex.: Pouco sal, sem vinagrete...' : 'Ex.: Sem cebola, gelo à parte...'} className="w-full rounded-lg border border-line-strong bg-surface p-3 text-base" />
          </> : <button type="button" onClick={() => setShowNotes(true)} className="min-h-[44px] text-base font-semibold text-brand-700">+ Escrever observação</button>}
        </div>}
      </div>
      <div className="shrink-0 space-y-2 border-t border-line px-4 pt-3" style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}>
        <Button size="lg" block onClick={() => handleConfirm()} disabled={!!missingLabel} className="justify-between font-semibold">
          <span>{missingLabel ?? (isEditing ? 'Salvar alteração' : `Adicionar ${effectiveQuantity} ${effectiveQuantity === 1 ? 'item' : 'itens'}`)}</span>
          {!missingLabel && <span className="font-mono font-bold">{formatBRL(chosen.price * effectiveQuantity)}</span>}
        </Button>
        {canRepeat && !missingLabel && <button type="button" onClick={() => handleConfirm(true)} className="min-h-[44px] w-full text-[15px] font-semibold text-brand-700">Adicionar e pedir outro diferente</button>}
      </div>
    </WaiterSheet>
  );
}

export function WaiterDonenessModal({ product, isOpen, onClose, onConfirm, maxQuantity, initial }: WaiterDonenessModalProps) {
  if (!isOpen || !product) return null;
  return <DonenessForm key={product.id} product={product} onClose={onClose} onConfirm={onConfirm} maxQuantity={maxQuantity} initial={initial} />;
}
