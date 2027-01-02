import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { withoutSideRule } from '../../../lib/sideOnly';
import { formatBRL } from '../../../lib/formatters';
import type { Product } from '../../../types/domain';
import { goodPhoto } from './art';
import { Close, Quantity, Sheet } from './SandubaSheets';

/** Depois do lanche, da pizza ou de outro prato: as batatas do cadastro, com um toque para pôr e um para seguir sem. */
export function FriesSheet({ dish, options, onClose, onAdd }: { dish: string; options: Product[]; onClose: () => void; /** Devolve o motivo quando o item não entrou. */ onAdd: (list: { product: Product; qty: number }[]) => string | null }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose]);
  const change = (id: string, delta: number) => { setError(null); setQty((now) => ({ ...now, [id]: Math.max(0, (now[id] ?? 0) + delta) })); };
  const chosen = options.map((product) => ({ product, qty: qty[product.id] ?? 0 })).filter((line) => line.qty > 0);
  const total = chosen.reduce((sum, line) => sum + line.product.price * line.qty, 0);
  return (
    <Sheet label="Quer batata junto?" onClose={onClose}>
      <div className="sd-fries-top"><Close onClose={onClose} /></div>
      <div className="sd-grow pb-5">
        <div className="sd-head"><h2>Quer batata junto?</h2><p>{dish} já está na sacola.</p></div>
        <div className="sd-blk">
          <ul className="sd-extras sd-fries" aria-label="Batatas">
            {options.map((p) => {
              const count = qty[p.id] ?? 0;
              const photo = goodPhoto(p);
              return (
                <li key={p.id} className={count ? 'is-on' : undefined}>
                  {photo && <span className="sd-thumb" aria-hidden="true" style={{ backgroundImage: `url("${photo}")` }} />}
                  <span className="sd-fries-text"><b>{p.name.replace(/^Porção de /i, '')}</b>{p.description && <small>{withoutSideRule(p.description)}</small>}{formatBRL(p.price)}</span>
                  {count
                    ? <Quantity value={count} min={0} label={p.name} onChange={(d) => change(p.id, d)} />
                    : <button type="button" onClick={() => change(p.id, 1)} aria-label={`Adicionar ${p.name}, ${formatBRL(p.price)}`} className="sd-round"><Plus className="sd-ic" /></button>}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="sd-foot">
        {error && <p role="alert" className="sd-err mb-2">{error}</p>}
        {chosen.length
          ? <button type="button" onClick={() => setError(onAdd(chosen))} className="sd-gold">Adicionar batata<span className="sd-r">{formatBRL(total)}</span></button>
          : <button type="button" onClick={onClose} className="sd-ghost">Seguir sem batata</button>}
      </div>
    </Sheet>
  );
}
