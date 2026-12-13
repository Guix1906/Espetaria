import React, { useState } from 'react';
import { ArrowLeftRight, Check, Minus, Plus, Search, X } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { triggerHaptic } from '../../lib/haptics';
import { useAuthStore } from '../../stores/useAuthStore';
import { isLocalTable, tableShortLabel } from '../../lib/localTables';
import { useTableStore } from '../../stores/useTableStore';
import type { RestaurantTable, Tab } from '../../types/domain';
import { formatBRL } from '../../lib/formatters';

const pad2 = (n: number) => String(n).padStart(2, '0');

interface TableTransferModalProps {
  sourceTable: RestaurantTable;
  currentTab: Tab;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newTable: RestaurantTable) => void;
}

export const TableTransferModal: React.FC<TableTransferModalProps> = ({
  sourceTable,
  currentTab,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { tables, getTabOrderItems, transferTableAtomic, transferItemsAtomic } = useTableStore();
  const { currentProfile } = useAuthStore();
  const { notify } = useFeedback();

  const [mode, setMode] = useState<'TAB' | 'ITEMS'>('TAB');
  const [itemQty, setItemQty] = useState<Record<string, number>>({});
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;
  const sourceLabel = tableShortLabel(sourceTable, currentTab.customer_name);
  const activeItems = getTabOrderItems(currentTab.id).filter((i) => i.status !== 'CANCELLED');
  const selectedMoves = activeItems
    .map((item) => ({ item, quantity: Math.min(item.quantity, itemQty[item.id] || 0) }))
    .filter((entry) => entry.quantity > 0);
  const movedUnits = selectedMoves.reduce((s, e) => s + e.quantity, 0);

  const candidateTables = tables
    .filter((t) => {
      if (t.id === sourceTable.id || t.active === false || isLocalTable(t)) return false;
      if (mode === 'TAB') return t.status === 'LIVRE' || !t.status;
      return true;
    })
    .sort((a, b) => a.number - b.number);

  const filtered = search.trim()
    ? candidateTables.filter((t) => String(t.number).includes(search.trim()))
    : candidateTables;

  const targetTable = tables.find((t) => t.id === selectedTargetId);

  const stepItem = (id: string, max: number, delta: number) => {
    const next = Math.max(0, Math.min(max, (itemQty[id] || 0) + delta));
    setItemQty((prev) => {
      const copy = { ...prev, [id]: next };
      if (next === 0) delete copy[id];
      return copy;
    });
  };

  const handleConfirm = async () => {
    if (!targetTable) {
      notify('Selecione uma mesa de destino para transferir.', 'error');
      return;
    }
    if (mode === 'ITEMS' && selectedMoves.length === 0) {
      notify('Escolha pelo menos 1 item para transferir.', 'error');
      return;
    }
    setIsSubmitting(true);
    triggerHaptic(40);

    try {
      if (mode === 'ITEMS') {
        await transferItemsAtomic(
          currentTab.id,
          targetTable.id,
          selectedMoves.map((m) => ({ orderItemId: m.item.id, quantity: m.quantity })),
          currentProfile.id
        );
        triggerHaptic(70);
        notify(
          `${movedUnits} ${movedUnits === 1 ? 'item transferido' : 'itens transferidos'} para a Mesa ${pad2(targetTable.number)}!`,
          'success'
        );
      } else {
        transferTableAtomic(currentTab.id, targetTable.id, currentProfile.id);
        triggerHaptic(70);
        notify(
          `Atendimento transferido de ${sourceLabel} para a Mesa ${pad2(targetTable.number)}!`,
          'success'
        );
      }
      onSuccess(targetTable);
      onClose();
    } catch (err: unknown) {
      triggerHaptic(80);
      notify(
        err instanceof Error ? err.message : 'Não foi possível transferir.',
        'error'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog label="Trocar mesa" onClose={onClose} placement="sheet">
      <div className="dialog-panel flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-2xl sm:rounded-2xl border border-line bg-surface p-4 sm:p-6 shadow-card space-y-4">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 border border-brand-200">
              <ArrowLeftRight className="h-6 w-6" />
            </span>
            <div>
              <h3 className="text-xl font-bold text-ink">Transferir atendimento</h3>
              <p className="text-sm text-ink-muted">
                Origem: <strong className="text-ink">{sourceLabel}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-ink-muted hover:bg-surface-soft hover:text-ink"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Resumo + modo */}
        <div className="rounded-xl border border-line bg-surface-soft p-3 text-base flex items-center justify-between">
          <div>
            <span className="font-semibold text-ink block">{currentTab.customer_name || 'Comanda aberta'}</span>
            <span className="text-sm text-ink-muted">{currentTab.people_count} {currentTab.people_count === 1 ? 'pessoa' : 'pessoas'}</span>
          </div>
          <div className="text-right">
            <span className="text-sm text-ink-muted block">Consumo atual</span>
            <span className="font-mono text-base font-bold text-brand-700">{formatBRL(currentTab.total)}</span>
          </div>
        </div>

        {activeItems.length > 0 && (
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-muted p-1" role="group" aria-label="Tipo de transferência">
            {([['TAB', 'Comanda inteira'], ['ITEMS', 'Só alguns itens']] as const).map(([m, label]) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => { setMode(m); setSelectedTargetId(null); }}
                className={`h-10 rounded-md text-sm font-bold transition ${mode === m ? 'bg-surface text-brand-800 shadow-sm ring-1 ring-brand-600' : 'text-ink-secondary hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {mode === 'ITEMS' && (
          <div className="space-y-1.5 max-h-40 overflow-y-auto rounded-xl border border-line bg-surface-soft p-2">
            <p className="px-1 text-xs font-semibold text-ink-secondary">Quais itens vão para a outra mesa?</p>
            {activeItems.map((item) => {
              const qty = itemQty[item.id] || 0;
              return (
                <div key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{item.quantity}x {item.product_name}</p>
                    <p className="text-xs font-mono text-ink-muted">{formatBRL(item.unit_price)}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button type="button" disabled={qty <= 0} onClick={() => stepItem(item.id, item.quantity, -1)} className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface disabled:opacity-35" aria-label={`Tirar ${item.product_name}`}>
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-6 text-center font-mono text-sm font-bold">{qty}</span>
                    <button type="button" disabled={qty >= item.quantity} onClick={() => stepItem(item.id, item.quantity, 1)} className="flex h-8 w-8 items-center justify-center rounded-md border border-brand-500 bg-brand-50 text-brand-700 disabled:opacity-35" aria-label={`Mover ${item.product_name}`}>
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Campo de busca rápida */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            inputMode="numeric"
            placeholder="Buscar número da mesa..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 w-full rounded-xl border border-line bg-surface pl-10 pr-4 text-base text-ink placeholder:text-ink-muted focus:border-brand-600 focus:outline-none"
          />
        </div>

        {/* Grade de mesas de destino */}
        <div className="flex-1 overflow-y-auto space-y-2">
          <p className="text-sm font-semibold text-ink-secondary">
            {mode === 'TAB' ? `Mesas livres (${candidateTables.length}):` : `Mesa de destino (${candidateTables.length}):`}
          </p>
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-base text-ink-muted">
              {search.trim() ? `Nenhuma mesa encontrada com o número "${search}".` : 'Não há outras mesas disponíveis no momento.'}
            </div>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 max-h-48 overflow-y-auto p-1">
              {filtered.map((t) => {
                const isSelected = selectedTargetId === t.id;
                const isOccupied = t.status === 'OCUPADA' || t.status === 'AGUARDANDO_CONTA';
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic(20);
                      setSelectedTargetId(t.id);
                    }}
                    className={`flex h-14 flex-col items-center justify-center rounded-xl border-2 font-mono transition active:scale-95 ${
                      isSelected
                        ? 'border-brand-600 bg-brand-50 text-brand-900 shadow-sm'
                        : isOccupied
                          ? 'border-amber-500/50 bg-amber-50/40 text-ink hover:border-amber-600'
                          : 'border-emerald-600/40 bg-white text-ink hover:border-emerald-600'
                    }`}
                  >
                    <span className="text-lg font-bold">{pad2(t.number)}</span>
                    <span className="text-xs font-sans text-ink-muted">
                      {isSelected ? '✓ Escolhida' : isOccupied ? 'Ocupada' : 'Livre'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Ação de confirmação */}
        <div className="border-t border-line pt-3 space-y-2">
          {targetTable && (
            <div className="flex items-center justify-center gap-2 text-base font-semibold text-ink py-1">
              <span>{mode === 'ITEMS' ? `${movedUnits} ${movedUnits === 1 ? 'item' : 'itens'} de ${sourceLabel}` : sourceLabel}</span>
              <ArrowLeftRight className="h-4 w-4 text-brand-600" />
              <span className="text-brand-700 font-bold">Mesa {pad2(targetTable.number)}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="btn-secondary h-12 text-[15px]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={!targetTable || isSubmitting || (mode === 'ITEMS' && selectedMoves.length === 0)}
              className="btn-primary h-12 text-[15px] flex items-center justify-center gap-2"
            >
              <Check className="h-4 w-4" />
              <span>{isSubmitting ? 'Transferindo...' : mode === 'ITEMS' ? 'Transferir itens' : 'Confirmar troca'}</span>
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
