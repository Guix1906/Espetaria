import { Plus, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BRAND } from '../../../lib/brand';
import { formatBRL } from '../../../lib/formatters';
import { flavorLabel, isPizzaCategory } from '../../../lib/pizza';
import type { DeliveryOrder, Product } from '../../../types/domain';
import { statusTitle } from '../OrderStatusView';
import { goodPhoto, groupFamilies, isCompactCategory, pizzaBackground, pizzaImage, pizzaToppings, topPicks } from './art';
import { useTopProducts } from './useTopProducts';

interface SandubaMenuProps {
  /** Categorias do cadastro, na ordem, já filtradas pela busca. */
  groups: { name: string; items: Product[] }[];
  isOpen: boolean;
  /** Linha abaixo de "Aberto agora" / "Fechado". */
  statusText: string;
  query: string;
  setQuery: (value: string) => void;
  isSoldOut: (product: Product) => boolean;
  qtyInCart: (id: string) => number;
  priceOf: (product: Product) => { price: number; from: boolean };
  onPick: (product: Product) => void;
  tracking: DeliveryOrder | null;
  onTracking: () => void;
  children?: ReactNode;
}

const HERO_MS = 5500;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const sectionId = (name: string) => `sd-${name.normalize('NFD').replace(/[^\w]+/g, '-').toLowerCase()}`;

/** Cardápio do Sanduba: vitrine com a pizza girando, abas juntas por família e itens com foto grande. */
export function SandubaMenu({ groups, isOpen, statusText, query, setQuery, isSoldOut, qtyInCart, priceOf, onPick, tracking, onTracking, children }: SandubaMenuProps) {
  const families = useMemo(() => groupFamilies(groups), [groups]);
  const topIds = useTopProducts();
  const top = topPicks(topIds, groups, (p, category) => !isSoldOut(p) && (isPizzaCategory(category) || !!goodPhoto(p)));
  const [active, setActive] = useState('');
  const [searching, setSearching] = useState(false);
  const catsRef = useRef<HTMLElement>(null);
  const current = families.some((f) => f.name === active) ? active : families[0]?.name ?? '';

  // Aba acesa conforme a rolagem
  useEffect(() => {
    if (searching) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      let name = families[0]?.name ?? '';
      for (const f of families) {
        const el = document.getElementById(sectionId(f.name));
        if (el && el.getBoundingClientRect().top <= 170) name = f.name;
      }
      setActive(name);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, [families, searching]);
  useEffect(() => {
    const bar = catsRef.current;
    const chip = bar?.querySelector<HTMLElement>('[aria-current="true"]');
    if (bar && chip) bar.scrollTo({ left: chip.offsetLeft - bar.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' });
  }, [current]);
  const jumpTo = (name: string) => {
    const el = document.getElementById(sectionId(name));
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 60, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };

  const closeSearch = () => { setSearching(false); setQuery(''); window.scrollTo(0, 0); };
  // Pizza com vários tamanhos: sem valor na lista (pedido do dono, 23/12); o preço aparece ao escolher o tamanho
  const priceTag = (p: Product) => { const { price, from } = priceOf(p); return from ? null : <span className="sd-price">{formatBRL(price)}</span>; };
  const spokenPrice = (p: Product) => { const { price, from } = priceOf(p); return from ? 'escolha o tamanho' : formatBRL(price).replace(/\s/g, ' '); };

  const tile = (p: Product, pizza: boolean) => {
    const out = isSoldOut(p);
    const count = qtyInCart(p.id);
    return (
      <li key={p.id} className={pizza ? 'is-pizza' : undefined}>
        <button type="button" disabled={out} onClick={() => onPick(p)} aria-label={`${p.name}, ${out ? 'esgotado' : spokenPrice(p)}`} className={`sd-tile ${pizza ? 'is-pizza' : ''} ${out ? 'is-out' : ''}`}>
          <figure>
            {pizza ? <PizzaDisc product={p} /> : <img src={goodPhoto(p)!} alt="" loading="lazy" decoding="async" />}
            {!out && <span className="sd-add" aria-hidden="true">{count || <Plus className="sd-ic" />}</span>}
          </figure>
          <b>{pizza ? flavorLabel(p.name) : p.name}</b>
          {p.description && <small>{pizza ? pizzaToppings(p.description) : p.description}</small>}
          {out ? <span className="sd-out">Esgotado</span> : priceTag(p)}
        </button>
      </li>
    );
  };
  const row = (p: Product, compact: boolean) => {
    const out = isSoldOut(p);
    const photo = compact ? goodPhoto(p) : null;
    const count = qtyInCart(p.id);
    return (
      <li key={p.id}>
        <button type="button" disabled={out} onClick={() => onPick(p)} aria-label={`${p.name}, ${out ? 'esgotado' : spokenPrice(p)}`} className={`${out ? 'is-out' : ''} ${compact ? 'is-compact' : ''}`}>
          {compact && <span className="sd-mini" aria-hidden="true">{photo && <img src={photo} alt="" loading="lazy" decoding="async" />}</span>}
          <span><b>{p.name}</b>{p.description && <small>{p.description}</small>}{compact && (out ? <span className="sd-out">Esgotado</span> : priceTag(p))}</span>
          {!compact && (out ? <span className="sd-out">Esgotado</span> : priceTag(p))}
          {!out && <span className={`sd-plus ${count ? 'is-on' : ''}`} aria-hidden="true">{count || <Plus className="sd-ic" />}</span>}
        </button>
      </li>
    );
  };
  const items = (list: Product[], pizza: boolean, compact: boolean) => {
    if (compact) return <ul className="sd-rows">{list.map((p) => row(p, true))}</ul>;
    const withPhoto = pizza ? list : list.filter((p) => goodPhoto(p));
    const plain = pizza ? [] : list.filter((p) => !goodPhoto(p));
    return (
      <>
        {withPhoto.length > 0 && <ul className="sd-tiles">{withPhoto.map((p) => tile(p, pizza))}</ul>}
        {plain.length > 0 && <ul className="sd-rows">{plain.map((p) => row(p, false))}</ul>}
      </>
    );
  };

  const live = tracking && (
    <button type="button" onClick={onTracking} className="sd-live">
      <span className="sd-pulse" aria-hidden="true" />
      <span><b>{statusTitle(tracking)}</b><small>Pedido {tracking.order_number}</small></span>
      <span>Acompanhar</span>
    </button>
  );

  return (
    <>
      <h1 className="sr-only">{BRAND.name}</h1>
      {live}
      {searching ? (
        <div className="sd-search">
          <input autoFocus type="search" aria-label="Buscar no cardápio" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ex.: camarão, cheddar" />
          <button type="button" onClick={closeSearch} aria-label="Fechar a busca" className="sd-round"><X className="sd-ic" /></button>
        </div>
      ) : (
        <>
          <Hero groups={groups} isOpen={isOpen} statusText={statusText} isSoldOut={isSoldOut} onPick={onPick} onSearch={() => { setSearching(true); window.scrollTo(0, 0); }} />
          {families.length > 0 && (
            <nav ref={catsRef} aria-label="Categorias" className="sd-cats">
              {families.map((f) => <button key={f.name} type="button" aria-current={f.name === current} onClick={() => jumpTo(f.name)}>{f.name}</button>)}
            </nav>
          )}
        </>
      )}
      {children}
      {families.length === 0 && <p className="sd-empty">{query ? `Nada encontrado para “${query}”.` : 'Cardápio indisponível no momento.'}</p>}
      {!searching && top.length > 0 && (
        <section className="sd-family sd-most" aria-label="Mais pedidos">
          <h2>Mais pedidos</h2>
          <ul className="sd-tiles">{top.map(({ product, category }) => tile(product, isPizzaCategory(category)))}</ul>
        </section>
      )}
      {families.map((family) => {
        const all = family.groups.flatMap((g) => g.items);
        // Destaque da família: o item mais completo (mais caro) que tem foto boa. Na busca não há destaque
        const featured = searching || isPizzaCategory(family.groups[0]!.name) || isCompactCategory(family.name) ? null
          : all.filter((p) => goodPhoto(p) && !isSoldOut(p)).sort((a, b) => b.price - a.price)[0] ?? null;
        return (
          <section key={family.name} id={sectionId(family.name)} className="sd-family">
            <h2>{family.name}</h2>
            {family.name === 'Pizzas' && !searching && <p>Massa semi-italiana. A maioria leva molho e mussarela, mais o recheio de cada sabor.</p>}
            {featured && (
              <button type="button" onClick={() => onPick(featured)} aria-label={`${featured.name}, ${spokenPrice(featured)}`} className="sd-big">
                <img src={goodPhoto(featured)!} alt="" loading="lazy" decoding="async" />
                <span><b>{featured.name}{featured.description && <small>{featured.description.split('\n')[0]}</small>}</b><i className="sd-price sd-pill not-italic">{formatBRL(priceOf(featured).price)}<Plus className="sd-ic" aria-hidden="true" /></i></span>
              </button>
            )}
            {family.groups.map((g) => {
              const list = g.items.filter((p) => p.id !== featured?.id);
              if (!list.length) return null;
              return (
                <div key={g.name}>
                  {family.groups.length > 1 && g.name !== family.name && <h3 className="sd-sub">{g.name}</h3>}
                  {items(list, isPizzaCategory(g.name), isCompactCategory(g.name))}
                </div>
              );
            })}
          </section>
        );
      })}
      <footer className="sd-end"><img src={BRAND.logo} alt="" width={120} height={120} loading="lazy" />{BRAND.tagline}</footer>
    </>
  );
}

/** Pizza redonda da lista: só baixa a foto quando está chegando na tela. */
function PizzaDisc({ product }: { product: Product }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!ref.current || !('IntersectionObserver' in window)) { setNear(true); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { setNear(true); io.disconnect(); } }, { rootMargin: '400px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return <span ref={ref} aria-hidden="true" style={near ? { backgroundImage: pizzaBackground(product) } : undefined} />;
}

/** Vitrine: até cinco pizzas da casa, uma por vez. Tocar abre a montagem com aquele sabor. */
function Hero({ groups, isOpen, statusText, isSoldOut, onPick, onSearch }: Pick<SandubaMenuProps, 'groups' | 'isOpen' | 'statusText' | 'isSoldOut' | 'onPick'> & { onSearch: () => void }) {
  const pizzas = groups.filter((g) => isPizzaCategory(g.name)).flatMap((g) => g.items).filter((p) => pizzaImage(p) && !isSoldOut(p)).slice(0, 5);
  const total = pizzas.length;
  const [index, setIndex] = useState(0);
  const pizza = pizzas[index % Math.max(total, 1)];
  useEffect(() => {
    if (total < 2 || reducedMotion()) return;
    // Troca só com a vitrine à vista; tocar numa bolinha recomeça a contagem
    const timer = window.setTimeout(() => { if (window.scrollY < 300 && !document.hidden) setIndex((i) => (i + 1) % total); else setIndex((i) => i + total); }, HERO_MS);
    return () => window.clearTimeout(timer);
  }, [index, total]);
  return (
    <div className="sd-hero">
      <div className="sd-rays" aria-hidden="true" />
      <header>
        <img src={BRAND.logo} alt={BRAND.name} width={74} height={74} />
        <p className="sd-open"><span className={`sd-dot ${isOpen ? '' : 'is-closed'}`} aria-hidden="true" />{isOpen ? 'Aberto agora' : 'Fechado'}<small>{statusText}</small></p>
        <button type="button" onClick={onSearch} aria-label="Buscar no cardápio" className="sd-round"><Search className="sd-ic" /></button>
      </header>
      {pizza && (
        <>
          <div key={`t-${pizza.id}`} className="sd-say"><h2>{flavorLabel(pizza.name)}</h2>{pizza.description && <p>{pizza.description}</p>}</div>
          <button key={`w-${pizza.id}`} type="button" onClick={() => onPick(pizza)} aria-label={`Montar pizza ${flavorLabel(pizza.name)}`} className="sd-wheel"><span style={{ backgroundImage: pizzaBackground(pizza) }} /></button>
          {total > 1 && <div className="sd-dots">{pizzas.map((p, i) => <button key={p.id} type="button" onClick={() => setIndex(i)} aria-label={`Ver ${flavorLabel(p.name)}`} aria-current={p.id === pizza.id}><i /></button>)}</div>}
          <button type="button" onClick={() => onPick(pizza)} className="sd-gold sd-cta">Quero esta pizza</button>
        </>
      )}
    </div>
  );
}

/** O item escolhido "voa" até a barra da sacola (só enfeite: some sozinho e respeita movimento reduzido). */
export function flyToBag(product: Product, pizza: boolean) {
  const background = pizza ? pizzaBackground(product, true) : `url("${(goodPhoto(product) ?? BRAND.logo).replace(/["\\\n]/g, encodeURIComponent)}")`;
  if (reducedMotion() || !('animate' in Element.prototype)) return;
  const el = document.createElement('div');
  el.className = 'sd-fly';
  el.style.backgroundImage = background;
  document.body.append(el);
  const [w, h] = [window.innerWidth, window.innerHeight];
  const at = (x: number, y: number, rest: string) => ({ transform: `translate(${x}px, ${y}px) ${rest}` });
  const left = Math.max(0, (w - 532) / 2);
  el.animate([at(w / 2 - 45, h * 0.2, 'scale(2.2)'), { ...at(w * 0.6, h * 0.35, 'scale(1.5) rotate(140deg)'), offset: 0.45 }, at(left - 6, h - 90, 'scale(.3) rotate(360deg)')], { duration: 850, easing: 'cubic-bezier(.5,0,.6,1)' })
    .finished.catch(() => undefined).finally(() => el.remove());
}
