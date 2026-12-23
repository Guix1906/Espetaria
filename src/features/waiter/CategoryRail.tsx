import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Star } from 'lucide-react';

export const sectionDomId = (id: string) => `waiter-sec-${id}`;

/** Categoria que está no topo da lista: a última que já passou da linha do cabeçalho; no fim da página, a última. */
export function sectionAt(tops: { id: string; top: number }[], line: number, atEnd: boolean): string | null {
  if (!tops.length) return null;
  if (atEnd) return tops[tops.length - 1]!.id;
  let current = tops[0]!.id;
  for (const s of tops) if (s.top <= line) current = s.id;
  return current;
}

/**
 * Barra de categorias do cardápio corrido (celular do garçom, 23/12): acompanha a rolagem e serve de atalho.
 * Tem estado próprio: arrastar a lista só redesenha a barra, não os produtos.
 */
export function CategoryRail({ items, searching, onPick }: { items: { id: string; label: string }[]; searching: boolean; onPick: () => void }) {
  const [current, setCurrent] = useState(items[0]?.id ?? '');
  const bar = useRef<HTMLDivElement>(null);
  /** Posição da rolagem logo depois de tocar num atalho: até a pessoa arrastar, vale o que ela tocou. */
  const jumpedTo = useRef<number | null>(null);
  const ids = items.map((i) => i.id).join('|');

  const headerBottom = () => (bar.current?.closest('.subnav-sticky') ?? bar.current)?.getBoundingClientRect().bottom ?? 0;

  useEffect(() => {
    const area = document.getElementById('waiter-content');
    if (!area || searching) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      if (jumpedTo.current !== null) {
        if (Math.abs(area.scrollTop - jumpedTo.current) < 4) return;
        jumpedTo.current = null;
      }
      const tops = ids.split('|').flatMap((id) => {
        const el = document.getElementById(sectionDomId(id));
        return el ? [{ id, top: el.getBoundingClientRect().top }] : [];
      });
      const next = sectionAt(tops, headerBottom() + 40, area.scrollTop > 0 && area.scrollTop + area.clientHeight >= area.scrollHeight - 4);
      if (next) setCurrent(next);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
    area.addEventListener('scroll', onScroll, { passive: true });
    return () => { area.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, [ids, searching]);

  // A categoria atual fica sempre visível no meio da barra
  useEffect(() => {
    const el = bar.current;
    const chip = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (el && chip) el.scrollTo({ left: chip.offsetLeft - (el.clientWidth - chip.clientWidth) / 2, behavior: 'smooth' });
  }, [current, searching]);

  const jump = (id: string) => {
    // Se havia busca, a lista completa volta antes do salto (por isso o flushSync)
    flushSync(() => { onPick(); setCurrent(id); });
    const area = document.getElementById('waiter-content');
    const el = document.getElementById(sectionDomId(id));
    if (!area || !el) return;
    area.scrollTop += el.getBoundingClientRect().top - headerBottom() - 10;
    jumpedTo.current = area.scrollTop;
  };
  return (
    <div ref={bar} className="relative mx-auto mt-2 flex max-w-5xl gap-1.5 overflow-x-auto pb-0.5" aria-label="Categorias do cardápio">
      {items.map(({ id, label }, i) => {
        const on = !searching && id === current;
        return (
          <button key={id} type="button" aria-current={on} onClick={() => jump(id)}
            className={`flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-[14px] font-bold ${on ? 'border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600' : 'border-line bg-surface text-ink active:bg-surface-muted'}`}>
            {i === 0 && <Star className="h-4 w-4 shrink-0" aria-hidden="true" />}{label}
          </button>
        );
      })}
    </div>
  );
}
