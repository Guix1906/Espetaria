import { useEffect, useState } from 'react';
import { formatBRL } from '../../../lib/formatters';
import { juiceLines, juicePricesDiffer, type JuiceOption } from '../../../lib/juiceGroup';
import type { Product } from '../../../types/domain';
import { SandubaProductView } from './SandubaSheets';

interface JuiceSheetProps {
  /** O item único da lista (foto e nome). */
  card: Product;
  options: JuiceOption[];
  closedText?: string | null;
  /** Item da sacola sendo editado, ou o sabor já escolhido fora daqui. */
  initial?: { qty: number; notes: string };
  editing?: boolean;
  onClose: () => void;
  onAdd: (groups: ReturnType<typeof juiceLines>) => string | null;
}

/** Todos os sabores do suco numa janela só, cada um com o seu preço (Sanduba, 01/01). */
export function JuiceSheet({ card, options, closedText = null, initial, editing = false, onClose, onAdd }: JuiceSheetProps) {
  const tags = (initial?.notes ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  const saved = tags.find((t) => options.some((o) => o.flavor === t)) ?? null;
  const [qty, setQty] = useState(initial?.qty ?? 1);
  const [choices, setChoices] = useState<(string | null)[]>(() => Array(initial?.qty ?? 1).fill(saved));
  const [notes, setNotes] = useState(tags.filter((t) => t !== saved).join(', '));
  const [flag, setFlag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose]);

  // Sabor que acabou com a janela aberta deixa de valer
  const picks = Array.from({ length: qty }, (_, i) => (options.some((o) => o.flavor === choices[i]) ? choices[i]! : null));
  const priceOf = (flavor: string | null) => options.find((o) => o.flavor === flavor)?.product.price;
  const missing = picks.some((c) => !c);
  const differ = juicePricesDiffer(options);
  const submit = () => {
    if (missing) { setFlag(true); return; }
    const e = onAdd(juiceLines(options, picks, notes));
    if (e) setError(e);
  };
  return (
    <SandubaProductView closedText={closedText} product={card} unitPrice={card.price} total={picks.reduce((sum, c) => sum + (priceOf(c) ?? card.price), 0)} editing={editing} extras={[]} picked={[]} onPicked={() => undefined} qty={qty} setQty={setQty}
      donenessOptions={[]} doneness={null} flagDoneness={false} onDoneness={() => undefined} needsDoneness={false} kind={null} kinds={[]} flagKind={false} onKind={() => undefined} writeFlavor={false} flagNotes={false}
      flavors={options.map((o) => o.flavor)} optionDetail={differ ? (flavor) => formatBRL(priceOf(flavor) ?? card.price) : undefined} choices={picks} flagChoice={flag && missing}
      onChoice={(index, value) => { setChoices((current) => { const next = [...current]; next[index] = value; return next; }); setFlag(false); setError(null); }}
      notes={notes} setNotes={setNotes} notesExample="Ex.: sem açúcar" error={error} missing={missing ? 'Escolha o sabor' : null} onClose={onClose} onSubmit={submit} />
  );
}
