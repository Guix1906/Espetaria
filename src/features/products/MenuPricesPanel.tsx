import { memo, useState, type KeyboardEvent } from 'react';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { StatusTag } from '../../components/ui/StatusTag';
import { formatBRL } from '../../lib/formatters';
import { flavorLabel, flavorPrice, isPizzaCategory } from '../../lib/pizza';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useStockStore } from '../../stores/useStockStore';
import type { Category, PizzaSize } from '../../types/domain';
import { extraKey, oddChanges, parseMenuPrice, priceText, productKey, reviewPrices, savePrices, sizeKey, usePriceDraft } from './menuPrices';

/** Valor do filtro de categoria que mostra só os adicionais. */
export const EXTRAS_FILTER = 'EXTRAS';

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Enter vai para o próximo preço, como numa planilha. */
function goToNext(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const fields = [...document.querySelectorAll<HTMLInputElement>('input[data-preco]:not(:disabled)')];
  const next = fields[fields.indexOf(event.currentTarget) + (event.shiftKey ? -1 : 1)];
  if (next) next.focus();
  else event.currentTarget.blur();
}

/** Um preço. Mudou = fundo amarelo e o valor de hoje embaixo; valor que não dá para salvar = vermelho. */
const PriceInput = memo(function PriceInput({ id, label, price, disabled, optional, compact }: { id: string; label: string; price: number; disabled?: boolean; optional?: boolean; compact?: boolean }) {
  const typed = usePriceDraft((s) => s.draft[id]);
  const setPrice = usePriceDraft((s) => s.setPrice);
  const value = typed === undefined ? price : parseMenuPrice(typed);
  const wrong = Number.isNaN(value) || (value === 0 && !optional);
  const changed = !wrong && value !== price;
  // "!": .app-shell pinta todo campo de branco
  const tone = wrong ? '!border-rose-600 !bg-rose-50' : changed ? '!border-amber-600 !bg-amber-50 font-semibold' : 'border-line-strong bg-surface';
  return (
    <span className="block">
      <span className="relative block">
        {!compact && <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-muted">R$</span>}
        <input
          data-preco
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Preço de ${label}`}
          aria-invalid={wrong}
          disabled={disabled}
          value={typed ?? priceText(price)}
          placeholder={optional ? 'não vende' : ''}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setPrice(id, e.target.value)}
          onKeyDown={goToNext}
          className={`h-11 w-full rounded-md border text-right text-base tabular-nums text-ink placeholder:text-xs placeholder:text-ink-muted focus:border-ink focus:outline-none disabled:opacity-60 ${compact ? 'px-2' : 'pl-9 pr-3'} ${tone}`}
        />
      </span>
      {(wrong || changed) && (
        <span className={`mt-0.5 block text-right text-xs tabular-nums ${wrong ? 'text-rose-700' : 'text-amber-900'}`}>{price > 0 ? `era ${priceText(price)}` : 'não vendia'}</span>
      )}
    </span>
  );
});

/** Produtos → Preços: todos os valores do cardápio à vista, com um botão só para salvar. */
export function MenuPricesPanel({ search, categoryId, categories }: { search: string; categoryId: string; categories: Category[] }) {
  const products = useStockStore((s) => s.products);
  const allSizes = useSettingsStore((s) => s.settings.pizza_sizes);
  const extras = useSettingsStore((s) => s.settings.menu_extras);
  // Tamanhos e adicionais ficam nas configurações da loja, que o banco só deixa o proprietário mudar
  const isMaster = useAuthStore((s) => s.currentProfile.role) === 'MASTER';
  const sizes = allSizes?.filter((s) => s.active) ?? [];

  const query = plain(search.trim());
  const groups = categories
    .filter((c) => categoryId === 'ALL' || c.id === categoryId)
    .map((category) => ({ category, items: products.filter((p) => p.category_id === category.id && plain(`${p.name} ${p.description ?? ''}`).includes(query)) }))
    .filter((g) => g.items.length > 0);
  const extraItems = categoryId === 'ALL' || categoryId === EXTRAS_FILTER ? (extras?.items ?? []).filter((e) => plain(e.name).includes(query)) : [];

  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-secondary">
        Toque no valor, digite o novo e aperte Enter para ir ao próximo. Nada muda no cardápio até tocar em Salvar preços.
        {!isMaster && ' Os tamanhos de pizza e os adicionais só o proprietário altera.'}
      </p>
      {groups.length === 0 && extraItems.length === 0 && <EmptyState title="Nenhum item encontrado" description="Nada corresponde à busca ou à categoria." />}
      {groups.map(({ category, items }) => {
        const bySize = isPizzaCategory(category.name) && sizes.length > 0;
        return (
          <section key={category.id} aria-label={category.name} className="surface-card p-4">
            <h2 className="text-base font-bold text-ink">{category.name}</h2>
            {bySize ? (
              <PizzaPrices items={items} sizes={sizes} canEditSizes={isMaster} />
            ) : (
              <ul className="mt-2 grid gap-x-8 sm:grid-cols-2 2xl:grid-cols-3">
                {items.map((p) => (
                  <PriceRow key={p.id} name={p.name} off={!p.active && 'Pausado'}>
                    <PriceInput id={productKey(p.id)} label={p.name} price={Number(p.price)} />
                  </PriceRow>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {extraItems.length > 0 && (
        <section aria-label="Adicionais" className="surface-card p-4">
          <h2 className="text-base font-bold text-ink">Adicionais</h2>
          <ul className="mt-2 grid gap-x-8 sm:grid-cols-2 2xl:grid-cols-3">
            {extraItems.map((e) => (
              <PriceRow key={e.id} name={e.name} off={!e.active && 'Desligado'}>
                <PriceInput id={extraKey(e.id)} label={`adicional ${e.name}`} price={e.price} disabled={!isMaster} />
              </PriceRow>
            ))}
          </ul>
        </section>
      )}
      <SaveBar />
    </div>
  );
}

function PriceRow({ name, off, children }: { name: string; off: string | false; children: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 border-b border-line py-2">
      <span className="min-w-0 text-[15px] text-ink">{name}{off && <span className="ml-2 inline-block"><StatusTag kind="reserved">{off}</StatusTag></span>}</span>
      <span className="w-[120px] shrink-0">{children}</span>
    </li>
  );
}

/** Pizza: uma linha por sabor e uma coluna por tamanho. No celular, os tamanhos ficam embaixo do nome. */
function PizzaPrices({ items, sizes, canEditSizes }: { items: ReturnType<typeof useStockStore.getState>['products']; sizes: PizzaSize[]; canEditSizes: boolean }) {
  const columns = { '--cols': `minmax(0,1fr) repeat(${sizes.length}, minmax(0,92px))` } as React.CSSProperties;
  return (
    <div style={columns}>
      <p className="mt-0.5 text-sm text-ink-muted">Em branco: o sabor não é vendido naquele tamanho.</p>
      <div aria-hidden="true" className="mt-2 hidden gap-2 border-b border-line pb-2 text-right text-sm font-semibold text-ink-muted lg:grid lg:[grid-template-columns:var(--cols)]">
        <span className="text-left">Sabor</span>{sizes.map((s) => <span key={s.id}>{s.label}</span>)}
      </div>
      <ul className="divide-y divide-line">
        {items.map((p) => (
          <li key={p.id} className="grid grid-cols-3 items-start gap-2 py-2.5 lg:py-2 lg:[grid-template-columns:var(--cols)]">
            <span className="col-span-3 min-w-0 text-[15px] font-medium text-ink lg:col-span-1 lg:self-center">{flavorLabel(p.name)}{!p.active && <span className="ml-2 inline-block"><StatusTag kind="reserved">Pausado</StatusTag></span>}</span>
            {sizes.map((s) => (
              <span key={s.id} className="block">
                <span aria-hidden="true" className="mb-0.5 block text-xs text-ink-secondary lg:hidden">{s.label}</span>
                <PriceInput id={sizeKey(s, p.id)} label={`${flavorLabel(p.name)}, ${s.label}`} price={flavorPrice(s, p) ?? 0} compact optional={Boolean(s.prices)} disabled={Boolean(s.prices) && !canEditSizes} />
              </span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SaveBar() {
  const { draft, clear } = usePriceDraft();
  const products = useStockStore((s) => s.products);
  const settings = useSettingsStore((s) => s.settings);
  const [saving, setSaving] = useState(false);
  const { notify } = useFeedback();
  const confirm = useConfirm();
  const { changes, invalid } = reviewPrices(draft, { products, sizes: settings.pizza_sizes, extras: settings.menu_extras });
  if (!changes.length && !invalid.length) return null;

  const save = async () => {
    const odd = oddChanges(changes);
    if (odd.length) {
      const list = odd.slice(0, 5).map((c) => `${c.label}: de ${formatBRL(c.from)} para ${formatBRL(c.to)}`).join('; ');
      const ok = await confirm({ title: 'Confira estes preços', message: `A diferença é grande. ${list}${odd.length > 5 ? ` e mais ${odd.length - 5}` : ''}. Está certo?`, confirmText: 'Está certo, salvar', cancelText: 'Corrigir', variant: 'warning' });
      if (!ok) return;
    }
    setSaving(true);
    try {
      const saved = await savePrices(changes);
      clear(saved);
      if (saved.length === changes.length) notify(saved.length === 1 ? 'Preço salvo. O cardápio já mostra o valor novo.' : `${saved.length} preços salvos. O cardápio já mostra os valores novos.`, 'success');
      else notify(`${saved.length} de ${changes.length} preços foram salvos. Os que faltam continuam em amarelo: confira a internet e toque em Salvar de novo.`, 'error');
    } catch {
      notify('Os preços não foram salvos. Confira a internet e toque em Salvar de novo.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="region" aria-label="Salvar preços" className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-strong bg-surface p-3 shadow-floating">
      <p aria-live="polite" className="min-w-0 text-sm font-semibold text-ink">
        {invalid.length > 0
          ? <span className="text-rose-700">Confira o valor de {invalid.slice(0, 2).join(' e ')}{invalid.length > 2 ? ` e mais ${invalid.length - 2}` : ''}</span>
          : changes.length === 1 ? '1 preço alterado' : `${changes.length} preços alterados`}
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary min-h-[44px]" disabled={saving} onClick={() => clear()}>Desfazer</button>
        <button type="button" className="btn-primary min-h-[44px] px-5" disabled={saving || invalid.length > 0} onClick={() => void save()}>{saving ? 'Salvando...' : 'Salvar preços'}</button>
      </div>
    </div>
  );
}
