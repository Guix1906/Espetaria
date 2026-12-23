import { BRAND } from '../../lib/brand';
import { tableLabel } from '../../lib/localTables';
import { Button } from '../../components/ui/Button';
import { AlertCircle, Minus, Pencil, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { formatBRL } from '../../lib/formatters';
import { remainingFor } from '../../lib/comboStock';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCartStore } from '../../stores/useCartStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useStockStore } from '../../stores/useStockStore';
import { DONENESS_OPTIONS, WaiterDonenessModal } from './WaiterDonenessModal';
import { useTableStore } from '../../stores/useTableStore';
import type { RestaurantTable } from '../../types/domain';
import { WaiterSheet } from './WaiterSheet';
import { PizzaSheet } from '../pizza/PizzaSheet';
import { extrasFor } from '../../lib/extras';
import { useSettingsStore } from '../../stores/useSettingsStore';

interface WaiterCartDrawerProps { table: RestaurantTable; isOpen: boolean; onClose: () => void; onSuccess: () => void; }

export function WaiterCartDrawer({ table, isOpen, onClose, onSuccess }: WaiterCartDrawerProps) {
  const { getCart, clearCart, getCartTotal, updateQuantity, removeItem, updateItem, addItem } = useCartStore();
  const { addOrderAtomic, getTabByTableId } = useTableStore();
  const { currentShift } = useShiftStore();
  const { currentProfile } = useAuthStore();
  const { dailyPrepStock, products } = useStockStore();
  const menuExtras = useSettingsStore((s) => s.settings.menu_extras);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  if (!isOpen) return null;
  const items = getCart(table.id);
  const total = getCartTotal(table.id);
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const activeTab = getTabByTableId(table.id);
  const editing = items.find((item) => item.id === editingId) ?? null;
  // Para onde vai cada cupom (mesma regra do printer-bridge: "com acompanhamento" e sucos saem na cozinha para preparo)
  const isJuice = (name: string) => /suco|refresco|jarra/i.test(name);
  const sectorSummary = (BRAND.id === 'pontox'
    ? ([['KITCHEN', 'cozinha'], ['BAR', 'bar']] as const).map(([sector, label]) => {
        const units = items
          .filter((i) => (sector === 'KITCHEN' ? i.product.sector === 'KITCHEN' || i.product.sector === 'GRILL' : i.product.sector === 'BAR'))
          .reduce((sum, i) => sum + i.quantity, 0);
        return units ? `${label} (${units})` : null;
      })
    : ([['GRILL', 'churrasqueira'], ['KITCHEN', 'cozinha']] as const).map(([sector, label]) => {
        const units = items.filter((i) => {
          if (isJuice(i.product.name)) {
            return sector === 'KITCHEN';
          }
          if (sector === 'KITCHEN') {
            return i.product.sector === 'KITCHEN' || (i.product.sector === 'GRILL' && /acompanhamento/i.test(i.product.name));
          }
          return i.product.sector === 'GRILL' || i.product.sector === 'BAR';
        }).reduce((sum, i) => sum + i.quantity, 0);
        return units ? `${label} (${units})` : null;
      })
  ).filter(Boolean).join(' · ');

  // Limite de estoque ao aumentar: mostra o motivo em vez de falhar calado
  const run = (action: () => void) => {
    try { action(); setErrorMessage(null); } catch (error: unknown) { setErrorMessage(error instanceof Error ? error.message : 'Não foi possível alterar o item.'); }
  };
  // Na alteração, o próprio item volta a contar como disponível
  const editMax = (() => {
    if (!editing) return undefined;
    const left = remainingFor(editing.product, products, dailyPrepStock, items.filter((i) => i.id !== editing.id));
    return left === null ? undefined : Math.max(1, left);
  })();

  const handleSendOrder = async () => {
    if (isSubmitting) return;
    if (!currentShift || currentShift.status !== 'ABERTO') { setErrorMessage('Abra um turno antes de enviar o pedido.'); return; }
    if (!items.length) { setErrorMessage('Adicione um produto antes de enviar o pedido.'); return; }
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      // Comanda sumiu deste celular: busca no banco ou abre outra, em vez de travar o garçom
      const tab = activeTab ?? await useTableStore.getState().ensureOpenTab(table.id, currentProfile.id, currentShift.id);
      if (!tab) throw new Error('Não foi possível abrir a comanda desta mesa. Tente de novo.');
      addOrderAtomic(currentShift.id, tab.id, items.map((item) => ({ productId: item.product.id, quantity: item.quantity, doneness: item.doneness, notes: item.notes || undefined, pizza: item.product.pizza, extras: item.product.extras })), currentProfile.id, undefined, () => useCartStore.getState().restoreItems(table.id, items));
      clearCart(table.id);
      onSuccess();
      onClose();
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Não foi possível enviar o pedido. Tente novamente.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <WaiterSheet label={`Revisar pedido da mesa ${table.number}`} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 pb-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-500"><ShoppingBag className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0"><h2 className="text-xl font-semibold leading-tight text-ink">Revisar pedido · {tableLabel(table)}</h2><p className="mt-0.5 text-base text-ink-muted">{count} {count === 1 ? 'item' : 'itens'}</p></div>
        </div>
        <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line text-ink" onClick={onClose} aria-label="Fechar revisão do pedido"><X className="h-5 w-5" /></button>
      </div>
      {errorMessage && <div className="notice mx-4 mt-3 border-rose-200 bg-rose-50 text-rose-800" role="alert"><AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />{errorMessage}</div>}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {items.length ? <ul className="space-y-2.5">{items.map((item) => (
          <li key={item.id} className="rounded-lg border border-line bg-white p-3.5">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-xl font-bold leading-tight text-ink"><span className="font-mono text-brand-700">{item.quantity}x</span> {item.product.name}</h3>
              <button type="button" className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center text-ink-muted" onClick={() => removeItem(table.id, item.id)} aria-label={`Remover ${item.product.name}`}><Trash2 className="h-4 w-4" /></button>
            </div>
            {item.product.allows_doneness && (
              <div className="mt-1 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={`Ponto de ${item.product.name}`}>
                {DONENESS_OPTIONS.map((option) => (
                  <button key={option.value} type="button" role="radio" aria-checked={item.doneness === option.value} onClick={() => run(() => updateItem(table.id, item.id, { quantity: item.quantity, doneness: option.value, notes: item.notes }))}
                    className={`h-10 rounded-md border text-base font-medium ${item.doneness === option.value ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800 ring-1 ring-inset ring-brand-600' : 'border-line-strong bg-white text-ink'}`}>{option.label}</button>
                ))}
              </div>
            )}
            {item.notes && <p className="mt-2 text-base text-ink-secondary">Obs.: {item.notes}</p>}
            {(item.product.allows_notes || item.product.pizza) && (
              <button type="button" onClick={() => { setErrorMessage(null); setEditingId(item.id); }} className="mt-1.5 flex min-h-[40px] items-center gap-1.5 text-base font-medium text-brand-700 underline underline-offset-2">
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />{item.product.pizza ? 'Alterar pizza' : extrasFor(item.product, menuExtras).length ? 'Alterar item' : item.notes ? 'Alterar observação' : 'Adicionar observação'}
              </button>
            )}
            <div className="mt-2 flex items-center justify-between gap-3">
              <div><p className="font-mono text-[17px] font-bold text-brand-700">{formatBRL(item.product.price * item.quantity)}</p><p className="font-mono text-base text-ink-muted">{formatBRL(item.product.price)} cada</p></div>
              <div className="flex items-center gap-2">
                <button type="button" className="flex h-11 w-11 items-center justify-center rounded-md border border-line-strong" onClick={() => run(() => updateQuantity(table.id, item.id, -1))} aria-label={`Diminuir ${item.product.name}`}><Minus className="h-4 w-4" /></button>
                <output className="w-7 text-center font-mono text-lg font-bold" aria-live="polite">{item.quantity}</output>
                <button type="button" className="flex h-11 w-11 items-center justify-center rounded-md border border-brand-200 bg-brand-50 text-brand-500" onClick={() => run(() => updateQuantity(table.id, item.id, 1))} aria-label={`Aumentar ${item.product.name}`}><Plus className="h-4 w-4" /></button>
              </div>
            </div>
          </li>
        ))}</ul> : <div className="rounded-xl bg-canvas p-6 text-center"><ShoppingBag className="mx-auto mb-3 h-8 w-8 text-ink-muted" aria-hidden="true" /><p className="text-base text-ink-muted">Nenhum item neste rascunho.</p><button type="button" onClick={onClose} className="btn-secondary mt-4">Escolher produtos</button></div>}
      </div>
      {items.length > 0 && (
        <div className="space-y-3 border-t border-line px-4 pt-3" style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[17px] text-ink-secondary">Subtotal deste pedido</span><span className="font-mono text-[24px] font-bold text-brand-700">{formatBRL(total)}</span></div>
          <Button size="lg" block disabled={isSubmitting} onClick={handleSendOrder} className="font-semibold">{isSubmitting ? 'Validando e enviando...' : 'Enviar à produção'}</Button>
          <p className="text-center text-base text-ink-secondary">Imprime em: {sectorSummary}</p>
        </div>
      )}
      {editing?.product.pizza && (
        <PizzaSheet key={editing.id} product={editing.product} initial={{ quantity: editing.quantity, notes: editing.notes }} onClose={() => setEditingId(null)}
          onAdd={(pizza, quantity, notes) => {
            // Troca o item inteiro (tamanho e sabores mudam o preço); se não der, o rascunho volta como estava
            removeItem(table.id, editing.id);
            try { addItem(table.id, pizza, quantity, null, notes); return null; }
            catch (error: unknown) {
              useCartStore.getState().restoreItems(table.id, [editing]);
              return error instanceof Error ? error.message : 'Não foi possível alterar a pizza.';
            }
          }} />
      )}
      <WaiterDonenessModal
        product={editing?.product ?? null}
        isOpen={!!editing && !editing.product.pizza}
        onClose={() => setEditingId(null)}
        maxQuantity={editMax}
        initial={editing ? { doneness: editing.doneness, notes: editing.notes, quantity: editing.quantity } : undefined}
        onConfirm={(doneness, notes, quantity, _lines, product) => { if (editing) updateItem(table.id, editing.id, { doneness, notes, quantity, product }); }}
      />
    </WaiterSheet>
  );
}
