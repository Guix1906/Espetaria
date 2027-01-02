import { Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { comboBlockedByBase, remainingFor } from '../../lib/comboStock';
import { formatBRL } from '../../lib/formatters';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useStockStore } from '../../stores/useStockStore';
import type { MeatDoneness } from '../../types/enums';
import type { Product } from '../../types/domain';
import { burgerOnlyProblem, hasBurger, isBurgerOnly } from '../../lib/burgerOnly';
import { DONENESS, ProductSheet, categoryOf, groupOrder } from './PublicMenuApp';
import { BRAND } from '../../lib/brand';
import { menuFlavors } from '../../lib/productAvailability';
import { PizzaSheet } from '../pizza/PizzaSheet';
import { flavorPrice, pizzaSizesFor } from '../../lib/pizza';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { extrasFor } from '../../lib/extras';
import { groupJuices, juiceCard, juiceLine, juiceOptions, juicePricesDiffer } from '../../lib/juiceGroup';
import { JuiceSheet } from './sanduba/JuiceSheet';

interface TableInfo { table_number: number; waiting_bill: boolean; is_open: boolean }
interface Line { key: string; product: Product; quantity: number; doneness: MeatDoneness | null; notes?: string }

const newKey = () => crypto.randomUUID();

/** Pedido do cliente pelo QR Code da mesa: entra na comanda como um pedido do salão. */
export function TableOrderPage({ token }: { token: string }) {
  const loadPublicMenu = useDeliveryStore((s) => s.loadPublicMenu);
  const products = useStockStore((s) => s.products);
  const categories = useStockStore((s) => s.categories);
  const stock = useStockStore((s) => s.dailyPrepStock);
  const [info, setInfo] = useState<TableInfo | null | undefined>(undefined);
  const [lines, setLines] = useState<Line[]>([]);
  const [choosing, setChoosing] = useState<Product | null>(null);
  const [pizza, setPizza] = useState<Product | null>(null);
  const [flavored, setFlavored] = useState<Product | null>(null);
  const dailyJuices = useSettingsStore((s) => s.settings.daily_juice_flavors);
  const juices = BRAND.id === 'pontox' ? [] : dailyJuices ?? [];
  const pizzaSizes = useSettingsStore((s) => s.settings.pizza_sizes);
  const menuExtras = useSettingsStore((s) => s.settings.menu_extras);
  const [reviewing, setReviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentNumber, setSentNumber] = useState<number | null>(null);
  // Mesma chave nas repetições: enviar duas vezes não duplica o pedido
  const orderKey = useRef(newKey());

  const load = async () => {
    if (!isSupabaseConfigured) { setInfo(null); return; }
    const { data, error: rpcError } = await supabase.rpc('get_table_qr_info', { p_token: token });
    setInfo(rpcError ? null : (data as TableInfo | null));
    await useSettingsStore.getState().loadRemoteSettings();
    await loadPublicMenu().catch(() => setError('Não foi possível atualizar o cardápio.'));
  };
  useEffect(() => {
    document.title = 'Pedido na mesa';
    void load();
    const id = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name;
  const withBurger = hasBurger(lines.map((l) => l.product), categoryName);
  const groups = useMemo(() => {
    const byName = new Map(categories.map((c) => [c.id, c.name]));
    const map = new Map<string, Product[]>();
    const shown = products.filter((p) => p.active && p.available && !comboBlockedByBase(p, products, stock) && (withBurger || !isBurgerOnly(p)));
    // Sanduba: sucos do copo e da jarra em um item só, como no cardápio
    (BRAND.id === 'pontox' ? groupJuices(shown, () => true) : shown).forEach((p) => {
      const name = categoryOf(p, byName.get(p.category_id));
      map.set(name, [...(map.get(name) ?? []), p]);
    });
    return groupOrder(categories.map((c) => c.name)).filter((c) => map.has(c)).map((c) => ({ name: c, items: map.get(c)! }));
  }, [products, categories, withBurger]);

  const remaining = (product: Product, except = 0) => {
    // Combo também ocupa o espeto e o arroz
    const left = remainingFor(product, products, stock, lines);
    return left === null ? Infinity : left + except;
  };

  const add = (product: Product, doneness: MeatDoneness | null, count = 1, notes = '') => {
    if (remaining(product) < count) return;
    const key = `${product.id}:${doneness ?? ''}${product.pizza || product.extras ? `:${product.name}:${notes}` : notes ? `:${notes}` : ''}`;
    setLines((cur) => cur.some((l) => l.key === key)
      ? cur.map((l) => (l.key === key ? { ...l, quantity: l.quantity + count } : l))
      : [...cur, { key, product, quantity: count, doneness, notes }]);
    setChoosing(null);
  };
  const change = (key: string, delta: number) =>
    setLines((cur) => cur.flatMap((l) => {
      if (l.key !== key) return [l];
      if (delta > 0 && remaining(l.product) <= 0) return [l];
      const quantity = l.quantity + delta;
      return quantity > 0 ? [{ ...l, quantity }] : [];
    }));

  const juiceOf = (p: Product | null) => {
    const line = BRAND.id === 'pontox' && p ? juiceLine(p.name) : null;
    const canSell = (x: Product) => x.available && remaining(x) > 0;
    const card = line && juiceCard(products, line, canSell);
    return line && card ? { card, options: juiceOptions(products, line, canSell) } : null;
  };
  const juice = juiceOf(flavored);
  const total = lines.reduce((s, l) => s + l.product.price * l.quantity, 0);
  const count = lines.reduce((s, l) => s + l.quantity, 0);

  const send = async () => {
    const alone = burgerOnlyProblem(lines.map((l) => l.product), categoryName);
    if (alone) { setError(alone); return; }
    setSending(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('create_table_qr_order', {
      p_token: token,
      p_idempotency_key: orderKey.current,
      p_items: lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity, doneness: l.doneness, notes: l.notes || null, pizza: l.product.pizza, extras: l.product.extras })),
    });
    setSending(false);
    if (rpcError) {
      setError(/estoque|esgot|dispon/i.test(rpcError.message) ? 'Um item acabou enquanto você pedia. Ajuste o pedido e envie de novo.' : 'Não foi possível enviar o pedido. Tente de novo ou chame o garçom.');
      void load();
      return;
    }
    setSentNumber((data as { order_number: number }).order_number);
    setLines([]);
    setReviewing(false);
    orderKey.current = newKey();
    void load();
  };

  const page = 'min-h-[100dvh] bg-canvas text-ink';
  const centered = (title: string, text: string) => (
    <main className={`${page} flex flex-col items-center justify-center gap-2 p-6 text-center`}>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="max-w-sm text-[15px] text-ink-secondary">{text}</p>
    </main>
  );

  if (info === undefined) return centered('Carregando...', 'Só um instante.');
  if (info === null) return centered('QR Code inválido', 'Chame o garçom para fazer o seu pedido.');
  if (!info.is_open) return centered('Ainda não abrimos', 'Chame o garçom para mais informações.');
  if (info.waiting_bill) return centered(`Mesa ${info.table_number}`, 'A conta desta mesa já foi pedida. Para pedir mais, chame o garçom.');

  if (sentNumber !== null) {
    return (
      <main className={`${page} flex flex-col items-center justify-center gap-3 p-6 text-center`}>
        <h1 className="text-2xl font-semibold">Pedido enviado</h1>
        <p className="text-[15px] text-ink-secondary">Pedido #{sentNumber} da mesa {info.table_number}. Já está indo para a produção.</p>
        <p className="text-[15px] text-ink-secondary">Para pagar, é só chamar o garçom.</p>
        <button type="button" className="btn-primary min-h-[44px]" onClick={() => setSentNumber(null)}>Pedir mais</button>
      </main>
    );
  }

  return (
    <main className={`${page} pb-28`}>
      <header className="sticky top-0 z-10 border-b border-line bg-surface px-4 py-3">
        <h1 className="text-xl font-semibold">Mesa {info.table_number}</h1>
        <p className="text-[13px] text-ink-muted">Escolha os itens e envie direto para a produção.</p>
      </header>
      {error && <p role="alert" className="mx-4 mt-3 rounded-md bg-rose-50 px-3 py-2 text-[15px] text-rose-900">{error}</p>}
      <div className="mx-auto max-w-2xl space-y-6 p-4">
        {groups.length === 0 && <p className="py-10 text-center text-ink-muted">Cardápio indisponível no momento. Chame o garçom.</p>}
        {groups.map((group) => (
          <section key={group.name} aria-label={group.name}>
            <h2 className="mb-2 text-lg font-semibold">{group.name}</h2>
            <ul className="space-y-2">
              {group.items.map((p) => {
                const soldOut = remaining(p) <= 0;
                const sizes = pizzaSizesFor(p, categories, pizzaSizes);
                return (
                  <li key={p.id} className="flex items-center gap-3 rounded-md border border-line bg-surface p-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{p.name}</p>
                      {p.description && <p className="text-[13px] text-ink-muted">{p.description}</p>}
                      {sizes.length < 2 && <p className="mt-0.5 font-mono text-sm">{juicePricesDiffer(juiceOf(p)?.options ?? []) && 'desde '}{formatBRL(sizes[0] ? flavorPrice(sizes[0], p)! : p.price)}</p>}
                    </div>
                    <button type="button" disabled={soldOut} aria-label={`Adicionar ${p.name}`} onClick={() => (sizes.length ? setPizza(p) : BRAND.id === 'pontox' && (menuFlavors(p, juices).length || extrasFor(p, menuExtras).length) ? setFlavored(p) : p.allows_doneness ? setChoosing(p) : add(p, null))} className="btn-secondary min-h-[44px] shrink-0 px-3">
                      {soldOut ? 'Limite' : <Plus className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {count > 0 && !reviewing && (
        <div className="fixed inset-x-0 bottom-0 border-t border-line bg-surface p-3">
          <button type="button" className="btn-primary min-h-[48px] w-full justify-center" onClick={() => setReviewing(true)}>Ver pedido · {count} {count === 1 ? 'item' : 'itens'} · {formatBRL(total)}</button>
        </div>
      )}

      {pizza && (
        <PizzaSheet publicMenu product={pizza} onClose={() => setPizza(null)}
          onAdd={(item, count, notes) => { if (remaining(item) < count) return 'Não há essa quantidade disponível.'; add(item, null, count, notes); return null; }} />
      )}

      {juice && (
        <JuiceSheet card={juice.card} options={juice.options} onClose={() => setFlavored(null)}
          onAdd={(list) => {
            if (list.some((g) => remaining(g.product) < g.lines.reduce((s, l) => s + l.qty, 0))) return 'Não há essa quantidade disponível.';
            list.forEach((g) => g.lines.forEach((l) => add(g.product, null, l.qty, l.notes)));
            setFlavored(null);
            return null;
          }} />
      )}
      {flavored && !juice && (
        <ProductSheet product={flavored} riceOptions={[]} juiceOptions={juices} onClose={() => setFlavored(null)}
          onAdd={(chosen, item) => {
            if (remaining(flavored) < chosen.reduce((s, l) => s + l.qty, 0)) return 'Não há essa quantidade disponível.';
            chosen.forEach((l) => add(item, l.doneness, l.qty, l.notes));
            setFlavored(null);
            return null;
          }} />
      )}

      {choosing && (
        <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={`Ponto da carne: ${choosing.name}`}>
          <div className="w-full max-w-md space-y-2 rounded-t-lg bg-surface p-4 sm:rounded-lg">
            <h2 className="text-lg font-semibold">{choosing.name}</h2>
            <p className="text-sm text-ink-muted">Escolha o ponto da carne</p>
            {DONENESS.map((d) => <button key={d.id} type="button" className="btn-secondary min-h-[44px] w-full justify-center" onClick={() => add(choosing, d.id)}>{d.label}</button>)}
            <button type="button" className="min-h-[44px] w-full text-sm font-medium text-ink-muted" onClick={() => setChoosing(null)}>Voltar</button>
          </div>
        </div>
      )}

      {reviewing && (
        <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label="Seu pedido">
          <div className="flex max-h-[90dvh] w-full max-w-md flex-col gap-3 rounded-t-lg bg-surface p-4 sm:rounded-lg">
            <h2 className="text-lg font-semibold">Seu pedido · Mesa {info.table_number}</h2>
            {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-[15px] text-rose-900">{error}</p>}
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
              {lines.map((l) => (
                <li key={l.key} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{l.product.name}</p>
                    {l.notes && <p className="text-[13px] text-ink-muted">“{l.notes}”</p>}
                    {l.doneness && <p className="text-[13px] text-ink-muted">{DONENESS.find((d) => d.id === l.doneness)?.label}</p>}
                  </div>
                  <button type="button" className="icon-button h-11 w-11" aria-label={`Tirar um ${l.product.name}`} onClick={() => change(l.key, -1)}><Minus className="h-4 w-4" aria-hidden="true" /></button>
                  <span className="w-6 text-center font-mono font-semibold">{l.quantity}</span>
                  <button type="button" className="icon-button h-11 w-11" aria-label={`Mais um ${l.product.name}`} onClick={() => change(l.key, 1)}><Plus className="h-4 w-4" aria-hidden="true" /></button>
                </li>
              ))}
            </ul>
            <p className="flex justify-between font-semibold"><span>Total</span><span className="font-mono">{formatBRL(total)}</span></p>
            <button type="button" className="btn-primary min-h-[48px] w-full justify-center" disabled={sending || count === 0} onClick={() => void send()}>{sending ? 'Enviando...' : 'Enviar pedido'}</button>
            <button type="button" className="min-h-[44px] w-full text-sm font-medium text-ink-muted" onClick={() => { setReviewing(false); setError(null); }}>Continuar escolhendo</button>
          </div>
        </div>
      )}
    </main>
  );
}
