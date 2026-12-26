import {
  AlertCircle,
  Ban,
  Banknote,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Store,
  Trash2,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Dialog } from '../../components/ui/Dialog';
import { BRAND } from '../../lib/brand';
import { formatBRL } from '../../lib/formatters';
import { isComboProduct } from '../../lib/comboStock';
import { loadLastClosedShiftPrep } from '../../lib/lastShift';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { PrepItemInput, useStockStore } from '../../stores/useStockStore';
import type { Product } from '../../types/domain';

interface ShiftOpenModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type PrepValue = { quantity: string; cubas: string };

const toNumber = (v: string) => (v.trim() === '' ? null : Math.max(0, Number(v.replace(',', '.')) || 0));
const isRice = (p: Product) => /^arroz(\b|$)/i.test(p.name.trim());

const DEFAULT_RICE_OPTIONS = [
  'Arroz Branco',
  'Baião de Dois',
  'Arroz Carreteiro',
  'Arroz de Alho',
  'Arroz com Brócolis',
  'Arroz à Grega',
  'Arroz de Cenoura',
  'Arroz de Cuxá',
  'Arroz de Fava',
];

const DEFAULT_NON_SKEWER = '8';
// Acima disso a abertura pede confirmação (arroz fica de fora: as porções passam de 100)
const SUSPICIOUS_QTY = 200;
const SUSPICIOUS_CUBAS = 30;
const DEFAULT_RICE_PORTIONS = '130';
const PONTOX_SECTOR_LABELS: Record<string, string> = {
  ALL: 'Todos',
  KITCHEN: 'Cozinha',
  BAR: 'Bar',
  GRILL: 'Churrasqueira',
};

export const ShiftOpenModal: React.FC<ShiftOpenModalProps> = ({ isOpen, onClose }) => {
  const isSanduba = BRAND.id === 'pontox';
  const { products, categories, updateProduct } = useStockStore();
  const { openShift } = useShiftStore();
  const { currentProfile } = useAuthStore();
  const { settings, updateSettings } = useSettingsStore();
  // Janela do próprio sistema: a do Windows (window.confirm) deixa os campos sem aceitar digitação no programa do PC
  const confirm = useConfirm();

  const todayLabel = new Date().toLocaleDateString('pt-BR');
  const suggestedPeriod = isSanduba && new Date().getHours() < 15 ? 'Almoço' : 'Noite';
  const defaultShiftName = `${todayLabel} — ${suggestedPeriod}`;
  const shiftPresets = isSanduba
    ? [
        `${todayLabel} — Almoço`,
        `${todayLabel} — Noite`,
        `${todayLabel} — Dia todo`,
      ]
    : [
        defaultShiftName,
        `${todayLabel} — Almoço`,
        `${todayLabel} — Dia todo`,
      ];

  const [shiftName, setShiftName] = useState<string>(defaultShiftName);
  const [customShiftName, setCustomShiftName] = useState(false);
  const [cashStart, setCashStart] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [prepValues, setPrepValues] = useState<Record<string, PrepValue>>({});
  const [disabledProducts, setDisabledProducts] = useState<Record<string, boolean>>({});
  const [portionsOverride, setPortionsOverride] = useState<Record<string, number>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [repeatState, setRepeatState] = useState<{ loading: boolean; message: string | null; success?: boolean }>({
    loading: false,
    message: null,
  });

  const [selectedRiceFlavors, setSelectedRiceFlavors] = useState<string[]>(() => settings.daily_rice_flavors ?? []);
  const [newRice, setNewRice] = useState('');
  const [editingRice, setEditingRice] = useState<{ original: string; value: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'skewers' | 'sides'>('skewers');
  const [sandubaSectorTab, setSandubaSectorTab] = useState<'ALL' | 'KITCHEN' | 'BAR' | 'GRILL'>('ALL');
  const [showCombosPreview, setShowCombosPreview] = useState(false);
  const [stagedUnavailableIds, setStagedUnavailableIds] = useState<string[]>(() =>
    products.filter((p) => p.active && !p.available).map((p) => p.id)
  );
  const [menuSearch, setMenuSearch] = useState('');

  // Arrozes cadastrados (banco). Novos sabores entram pelo gerente em Estoque.
  const allSavedRices = React.useMemo(() => {
    const base = settings.saved_rice_flavors && settings.saved_rice_flavors.length > 0
      ? settings.saved_rice_flavors
      : DEFAULT_RICE_OPTIONS;
    const seen = new Set<string>();
    return [...base, ...(settings.daily_rice_flavors || [])]
      .map((r) => r.trim())
      .filter((r) => {
        const k = r.toLowerCase();
        if (!r || k === 'arroz' || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
  }, [settings.saved_rice_flavors, settings.daily_rice_flavors]);

  useEffect(() => {
    if (!isOpen) return;
    setPrepValues({});
    setDisabledProducts({});
    setPortionsOverride({});
    setCashStart('');
    // A tela fica montada dias seguidos: a data do nome é a de hoje, não a de quando o site abriu
    const hourNow = new Date().getHours();
    const openPeriod = isSanduba && hourNow < 15 ? 'Almoço' : 'Noite';
    setShiftName(`${new Date().toLocaleDateString('pt-BR')} — ${openPeriod}`);
    setCustomShiftName(false);
    setErrorMsg(null);
    setRepeatState({ loading: false, message: null });
    setSelectedRiceFlavors(settings.daily_rice_flavors ?? []);
    setNewRice('');
    setEditingRice(null);
    setSandubaSectorTab('ALL');
    setMenuSearch('');
    setStagedUnavailableIds(products.filter((p) => p.active && !p.available).map((p) => p.id));
    // Só ao abrir: editar/excluir um arroz não pode desfazer o que já foi marcado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const activeTracked = products.filter((p) => p.active && p.tracks_stock);
  const combos = activeTracked.filter(isComboProduct);
  const isStarter = (p: Product) => /entrada/i.test(categories.find((c) => c.id === p.category_id)?.name ?? '');
  const rice = activeTracked.find(isRice);
  const skewers = activeTracked.filter((p) => !isComboProduct(p) && p.sector === 'GRILL' && p !== rice && !isStarter(p));
  const starters = activeTracked.filter((p) => !isComboProduct(p) && p !== rice && isStarter(p));
  const otherSides = activeTracked.filter(
    (p) => !isComboProduct(p) && p !== rice && !skewers.some((s) => s.id === p.id) && !starters.some((s) => s.id === p.id)
  );
  const stockProducts = [...skewers, ...(rice ? [rice] : []), ...starters, ...otherSides];

  const usesCubas = (p: Product) => p.is_cubas && p !== rice;
  const portionsOf = (p: Product) => portionsOverride[p.id] || p.portions_per_cuba || 1;

  const valueOf = (id: string): PrepValue => {
    if (prepValues[id]) return prepValues[id];
    const p = stockProducts.find((s) => s.id === id);
    if (!p || skewers.some((s) => s.id === id)) return { quantity: '', cubas: '' };
    if (isRice(p)) return { quantity: DEFAULT_RICE_PORTIONS, cubas: '' };
    return usesCubas(p) ? { quantity: '', cubas: DEFAULT_NON_SKEWER } : { quantity: DEFAULT_NON_SKEWER, cubas: '' };
  };

  const qtyOf = (p: Product) => {
    if (disabledProducts[p.id]) return 0;
    return usesCubas(p)
      ? Math.round((toNumber(valueOf(p.id).cubas) ?? 0) * portionsOf(p))
      : toNumber(valueOf(p.id).quantity) ?? 0;
  };
  const riceQty = rice ? qtyOf(rice) : 0;

  const baseOf = (combo: Product) => {
    const name = combo.name.replace(/\s+com acompanhamento\s*$/i, '').trim().toLocaleLowerCase('pt-BR');
    return stockProducts.find((p) => p.name.trim().toLocaleLowerCase('pt-BR') === name);
  };

  const setField = (productId: string, field: keyof PrepValue, value: string) =>
    setPrepValues((prev) => ({ ...prev, [productId]: { ...valueOf(productId), [field]: value } }));

  const step = (productId: string, field: keyof PrepValue, delta: number) => {
    const current = toNumber(valueOf(productId)[field]) ?? 0;
    setField(productId, field, String(Math.max(0, current + delta)));
  };

  const toggleDisable = (productId: string) => {
    setDisabledProducts((prev) => {
      const nextState = !prev[productId];
      if (nextState) {
        setPrepValues((p) => ({ ...p, [productId]: { quantity: '', cubas: '' } }));
      }
      return { ...prev, [productId]: nextState };
    });
  };

  // Repete tudo do último turno fechado
  const repeatLastShift = async () => {
    setRepeatState({ loading: true, message: null, success: false });
    try {
      const last = await loadLastClosedShiftPrep();
      if (!last) {
        setRepeatState({ loading: false, message: 'Nenhum turno anterior encontrado para repetir.', success: false });
        return;
      }
      const next: Record<string, PrepValue> = {};
      const portions: Record<string, number> = {};
      const nextDisabled: Record<string, boolean> = {};

      last.items.forEach((item) => {
        const prod = stockProducts.find((p) => p.id === item.productId);
        if (!prod) return;
        if (item.quantity === 0 && item.cubas === 0) {
          nextDisabled[prod.id] = true;
          return;
        }
        if (usesCubas(prod)) {
          next[prod.id] = { quantity: '', cubas: String(item.cubas) };
          if (item.portions > 0) portions[prod.id] = item.portions;
        } else {
          next[prod.id] = { quantity: String(item.quantity), cubas: '' };
        }
      });
      setPrepValues(next);
      setDisabledProducts(nextDisabled);
      setPortionsOverride(portions);
      if (last.cashStart) setCashStart(String(last.cashStart));
      const noStockTracked = isSanduba && stockProducts.length === 0;
      setRepeatState({
        loading: false,
        message: noStockTracked
          ? last.cashStart
            ? `Fundo de troco (${formatBRL(last.cashStart)}) copiado do último turno!`
            : 'Último turno aberto com fundo de troco R$ 0,00.'
          : 'Quantidades e troco copiados do último turno com sucesso!',
        success: true,
      });
    } catch (err) {
      setRepeatState({
        loading: false,
        message: err instanceof Error ? err.message : 'Erro ao buscar o último turno.',
        success: false,
      });
    }
  };

  // Atalho para preencher espetos com quantidade padrão (ex: 20 un cada)
  const fillDefaultSkewers = (amount = 20) => {
    const next: Record<string, PrepValue> = { ...prepValues };
    skewers.forEach((s) => {
      if (!disabledProducts[s.id]) {
        next[s.id] = { quantity: String(amount), cubas: '' };
      }
    });
    setPrepValues(next);
  };

  const toggleRiceFlavor = (flavor: string) => {
    setErrorMsg(null);
    setSelectedRiceFlavors((prev) => (prev.includes(flavor) ? prev.filter((f) => f !== flavor) : [...prev, flavor]));
  };

  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  const addRice = () => {
    const name = newRice.trim();
    if (!name) return;
    const existing = allSavedRices.find((r) => sameName(r, name));
    const flavor = existing ?? name;
    if (!existing) updateSettings({ saved_rice_flavors: [...allSavedRices, flavor] });
    setSelectedRiceFlavors((prev) => (prev.includes(flavor) ? prev : [...prev, flavor]));
    setNewRice('');
    setErrorMsg(null);
  };

  const saveRename = () => {
    if (!editingRice) return;
    const name = editingRice.value.trim();
    const old = editingRice.original;
    if (!name || name === old) return setEditingRice(null);
    if (allSavedRices.some((r) => r !== old && sameName(r, name))) {
      setErrorMsg(`Já existe um arroz chamado "${name}".`);
      return;
    }
    const swap = (list: string[]) => list.map((r) => (r === old ? name : r));
    const daily = settings.daily_rice_flavors ?? [];
    updateSettings({
      saved_rice_flavors: swap(allSavedRices),
      ...(daily.includes(old) ? { daily_rice_flavors: swap(daily) } : {}),
    });
    setSelectedRiceFlavors(swap);
    setEditingRice(null);
  };

  const deleteRice = async (flavor: string) => {
    if (!(await confirm({ title: 'Excluir arroz', message: `Excluir "${flavor}" da lista de arrozes?`, confirmText: 'Excluir', variant: 'danger' }))) return;
    const daily = settings.daily_rice_flavors ?? [];
    updateSettings({
      saved_rice_flavors: allSavedRices.filter((r) => r !== flavor),
      ...(daily.includes(flavor) ? { daily_rice_flavors: daily.filter((r) => r !== flavor) } : {}),
    });
    setSelectedRiceFlavors((prev) => prev.filter((r) => r !== flavor));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    try {
      const items: PrepItemInput[] = [];
      const disabledIds: string[] = [];

      stockProducts.forEach((prod) => {
        if (disabledProducts[prod.id]) {
          disabledIds.push(prod.id);
          return;
        }

        const val = valueOf(prod.id);
        if (usesCubas(prod)) {
          const cubas = toNumber(val.cubas) ?? 0;
          if (cubas > 0) items.push({ productId: prod.id, cubasCount: cubas, portionsPerCuba: portionsOf(prod) });
          else disabledIds.push(prod.id);
        } else {
          const qty = toNumber(val.quantity) ?? 0;
          if (qty > 0) items.push({ productId: prod.id, quantity: qty });
          // Em branco (ou zero) = não tem hoje: fica esgotado, igual a marcar o botão de indisponível.
          else disabledIds.push(prod.id);
        }
      });

      // "X com acompanhamento" sem o espeto X contado (ou sem arroz) também fica esgotado.
      const riceOff = !rice || disabledIds.includes(rice.id);
      combos.forEach((combo) => {
        const base = baseOf(combo);
        if (riceOff || !base || disabledIds.includes(base.id)) disabledIds.push(combo.id);
      });

      if (stockProducts.length > 0 && items.length === 0) {
        setErrorMsg('Informe a quantidade de pelo menos um produto para abrir o turno.');
        return;
      }

      // Espeto em branco abre o turno esgotado (26/12: a loja abriu sem nenhum espeto à venda sem perceber)
      if (!isSanduba && skewers.length > 0 && !skewers.some((p) => qtyOf(p) > 0)) {
        setActiveTab('skewers');
        const openAnyway = await confirm({
          title: 'Nenhum espeto está com quantidade',
          message: 'Abrindo assim, todos os espetos ficam esgotados para os garçons e no delivery.',
          confirmText: 'Abrir sem espetos',
          cancelText: 'Informar quantidades',
          variant: 'warning',
        });
        if (!openAnyway) return;
      }

      if (!isSanduba && selectedRiceFlavors.length === 0) {
        setErrorMsg('Escolha os arrozes de hoje: toque nos botões em "Quais arrozes tem hoje?" (lá em cima).');
        document.getElementById('shift-open-rice')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      // Número fora do normal (ex.: 1026 picanhas em 03/12, erro de digitação): pede confirmação
      const isRiceId = (id: string) => { const p = stockProducts.find((x) => x.id === id); return !!p && isRice(p); };
      const exaggerated = items.filter((i) => !isRiceId(i.productId)).filter((i) => (i.quantity ?? 0) > SUSPICIOUS_QTY || (i.cubasCount ?? 0) > SUSPICIOUS_CUBAS);
      if (exaggerated.length) {
        const lines = exaggerated.map((i) => `${stockProducts.find((p) => p.id === i.productId)?.name ?? 'Item'}: ${i.cubasCount ? `${i.cubasCount} cubas` : i.quantity}`).join('; ');
        const sure = await confirm({ title: 'Confira estas quantidades', message: `Parecem muito altas: ${lines}.`, confirmText: 'Está certo, abrir', cancelText: 'Corrigir', variant: 'warning' });
        if (!sure) return;
      }

      if (!isSanduba) {
        updateSettings({
          daily_rice_flavors: selectedRiceFlavors,
          saved_rice_flavors: allSavedRices,
        });
      } else {
        const unavailableSet = new Set(stagedUnavailableIds);
        products.forEach((p) => {
          if (!p.active) return;
          const shouldBeAvailable = !unavailableSet.has(p.id);
          if (p.available !== shouldBeAvailable) {
            updateProduct(p.id, { available: shouldBeAvailable });
          }
        });
      }

      openShift(shiftName, notes, toNumber(cashStart) ?? 0, items, currentProfile.id, disabledIds);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro inesperado ao abrir turno.');
    }
  };

  const unitRow = (p: Product) => {
    const isDisabled = Boolean(disabledProducts[p.id]);
    const isCuba = usesCubas(p);
    const field = isCuba ? 'cubas' : 'quantity';
    const stepDelta = isCuba ? 1 : 5;
    const val = isCuba ? valueOf(p.id).cubas : valueOf(p.id).quantity;

    return (
      <div
        key={p.id}
        className={`flex flex-col gap-2 p-2.5 sm:p-3 rounded-xl border transition ${
          isDisabled
            ? 'bg-rose-50/40 border-rose-200 opacity-60'
            : val.trim() !== '' && val !== '0'
            ? 'bg-white border-line shadow-2xs'
            : 'bg-surface-soft border-line'
        }`}
      >
        <div className="min-w-0 flex items-baseline justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
            <span className={`font-semibold text-xs sm:text-sm leading-tight break-words min-w-0 ${isDisabled ? 'line-through text-ink-muted' : 'text-ink'}`}>
              {p.name}
            </span>
            {isRice(p) && selectedRiceFlavors.length > 0 && (
              <span className="text-xs font-bold text-brand-700 bg-brand-50 px-1.5 py-0.2 rounded border border-brand-200">
                {selectedRiceFlavors.join(' & ')}
              </span>
            )}
          </div>
          <div className="text-xs text-ink-muted font-mono shrink-0">
            {formatBRL(p.price)}
          </div>
        </div>

        {isDisabled ? (
          <button
            type="button"
            onClick={() => toggleDisable(p.id)}
            className="self-end text-xs font-semibold text-brand-700 bg-brand-50 hover:bg-brand-100 border border-brand-200 px-2.5 py-1 rounded-lg flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Habilitar</span>
          </button>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => step(p.id, field, -stepDelta)}
              className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-surface-muted text-ink font-bold flex items-center justify-center text-xs"
            >
              −{stepDelta}
            </button>

            <input
              type="number"
              min="0"
              inputMode="numeric"
              value={val}
              placeholder="0"
              onChange={(e) => setField(p.id, field, e.target.value)}
              className="w-14 h-8 text-center rounded-lg border border-line-strong font-mono font-bold text-sm bg-white text-ink focus:ring-1 focus:ring-brand-600 focus:outline-none"
            />

            <button
              type="button"
              onClick={() => step(p.id, field, stepDelta)}
              className="w-8 h-8 rounded-lg border border-line bg-surface hover:bg-surface-muted text-ink font-bold flex items-center justify-center text-xs"
            >
              +{stepDelta}
            </button>

            <button
              type="button"
              onClick={() => toggleDisable(p.id)}
              title="Marcar como indisponível hoje"
              className="w-8 h-8 rounded-lg border border-line text-ink-muted hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center ml-0.5"
            >
              <Ban className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const activeMenuProducts = products.filter((p) => p.active);
  const categoryNameOf = (catId: string) => categories.find((c) => c.id === catId)?.name ?? '';
  const stagedUnavailableSet = new Set(stagedUnavailableIds);
  const stagedUnavailableProducts = activeMenuProducts.filter((p) => stagedUnavailableSet.has(p.id));
  const menuQuery = menuSearch.trim().toLocaleLowerCase('pt-BR');
  const menuMatches = menuQuery
    ? activeMenuProducts
        .filter((p) =>
          p.name.toLocaleLowerCase('pt-BR').includes(menuQuery) ||
          categoryNameOf(p.category_id).toLocaleLowerCase('pt-BR').includes(menuQuery)
        )
        .slice(0, 8)
    : [];
  const toggleMenuAvailability = (productId: string) => {
    setStagedUnavailableIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };
  const pontoXSectors = (['KITCHEN', 'BAR', 'GRILL'] as const).filter((sector) =>
    stockProducts.some((p) => p.sector === sector)
  );
  const visibleSandubaStock =
    sandubaSectorTab === 'ALL' ? stockProducts : stockProducts.filter((p) => p.sector === sandubaSectorTab);

  return (
    <Dialog label="Abrir turno" onClose={onClose}>
      <div className="dialog-panel relative w-full max-w-5xl bg-surface border border-line rounded-2xl shadow-floating overflow-hidden my-auto max-h-[95vh] flex flex-col text-ink zoom-in-95 duration-200">

        {/* Cabeçalho */}
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3 bg-surface">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl border border-line bg-surface-muted/70 text-ink-secondary flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-ink leading-tight">Abrir turno</h2>
              <p className="text-xs text-ink-muted mt-0.5 truncate">
                {isSanduba
                  ? 'Inicie o caixa e confira a disponibilidade do cardápio'
                  : 'Inicie o caixa e prepare o cardápio da noite'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {currentProfile?.name && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-line bg-surface-muted/50 text-xs font-medium text-ink-secondary">
                <UserCheck className="w-3.5 h-3.5 text-ink-muted" />
                <span>Responsável: <strong className="font-semibold text-ink">{currentProfile.name}</strong></span>
              </span>
            )}
            <button
              onClick={onClose}
              className="flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-full border border-line bg-surface-muted/60 text-ink-secondary hover:text-ink hover:bg-surface-muted transition"
              aria-label="Fechar"
              type="button"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1 text-sm custom-scrollbar bg-surface">

          {/* Destaque: Abertura rápida em 1 clique */}
          <div className="px-4 py-3 rounded-xl border border-rose-200/80 bg-rose-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-left min-w-0">
              <span className="text-xs sm:text-sm font-bold text-brand-800 flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-brand-700 shrink-0" />
                <span>Abertura rápida em 1 clique</span>
              </span>
              <p className="text-xs text-brand-800/80 mt-0.5">
                {isSanduba && stockProducts.length === 0
                  ? 'Preenche o fundo de troco do último turno automaticamente.'
                  : 'Preenche o troco e as quantidades do último turno automaticamente.'}
              </p>
            </div>
            <button
              type="button"
              onClick={repeatLastShift}
              disabled={repeatState.loading}
              className="w-full sm:w-auto h-9 min-h-[36px] px-3.5 rounded-lg border border-line bg-white hover:bg-surface-muted text-ink text-xs font-semibold flex items-center justify-center gap-2 shrink-0 shadow-2xs transition"
            >
              <RotateCcw className="w-3.5 h-3.5 text-ink-secondary" />
              <span>{repeatState.loading ? 'Copiando...' : 'Repetir último turno'}</span>
            </button>
          </div>

          {repeatState.message && (
            <div className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              repeatState.success ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}>
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{repeatState.message}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2 text-xs font-semibold" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Fundo de Troco e Identificação do Turno */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl border border-line bg-white space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-ink-secondary" htmlFor="shift-open-cash">
                <Banknote className="w-4 h-4 text-ink-muted shrink-0" />
                <span>Fundo de troco inicial</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs sm:text-sm font-semibold text-ink-muted">
                  R$
                </span>
                <input
                  id="shift-open-cash"
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  value={cashStart}
                  placeholder="0,00"
                  onChange={(e) => setCashStart(e.target.value)}
                  className="w-full h-10 min-h-[40px] bg-white border border-line rounded-lg pl-9 pr-3 text-sm font-semibold text-ink tabular-nums placeholder:italic placeholder:text-ink-muted/70 focus:border-brand-600 focus:ring-2 focus:ring-brand-100 focus:outline-none"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-line bg-white space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-ink-secondary" htmlFor="shift-open-name">
                  <Calendar className="w-4 h-4 text-ink-muted shrink-0" />
                  <span>Identificação do turno</span>
                </label>
                {customShiftName && (
                  <button
                    type="button"
                    onClick={() => { setCustomShiftName(false); setShiftName(defaultShiftName); }}
                    className="text-[11px] font-semibold text-brand-700 hover:text-brand-800 min-h-0 min-w-0"
                  >
                    Usar padrão
                  </button>
                )}
              </div>
              {customShiftName || !shiftPresets.includes(shiftName) ? (
                <input
                  id="shift-open-name"
                  type="text"
                  value={shiftName}
                  onChange={(e) => setShiftName(e.target.value)}
                  required
                  className="w-full h-10 min-h-[40px] bg-white border border-line rounded-lg px-3 text-sm font-semibold text-ink focus:border-brand-600 focus:ring-2 focus:ring-brand-100 focus:outline-none"
                />
              ) : (
                <div className="relative">
                  <select
                    id="shift-open-name"
                    value={shiftName}
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setCustomShiftName(true);
                      } else {
                        setShiftName(e.target.value);
                      }
                    }}
                    className="w-full h-10 min-h-[40px] appearance-none bg-white border border-line rounded-lg pl-3 pr-9 text-sm font-semibold text-ink focus:border-brand-600 focus:ring-2 focus:ring-brand-100 focus:outline-none cursor-pointer"
                  >
                    {shiftPresets.map((preset) => (
                      <option key={preset} value={preset}>{preset}</option>
                    ))}
                    <option value="__custom__">Personalizar nome...</option>
                  </select>
                  <ChevronDown className="w-4 h-4 text-ink-muted pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              )}
            </div>
          </div>

          {/* Observações do turno (opcional) */}
          <div className="space-y-1.5">
            <label htmlFor="shift-open-notes" className="block text-xs font-semibold text-ink-secondary">
              Observações do turno (opcional)
            </label>
            <input
              id="shift-open-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                isSanduba
                  ? 'Ex.: reserva de grupo, falta de algum ingrediente, evento ou música ao vivo...'
                  : 'Ex.: previsão de chuva, evento especial ou música ao vivo...'
              }
              className="w-full h-10 min-h-[40px] bg-white border border-line rounded-lg px-3 text-sm text-ink placeholder:text-ink-muted/75 focus:border-brand-600 focus:ring-2 focus:ring-brand-100 focus:outline-none"
            />
          </div>

          {isSanduba ? (
            <>
              {/* Cardápio de hoje: pausa rápida de itens em falta (100% opcional) */}
              <div className="p-4 rounded-xl border border-line bg-white space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm sm:text-base font-bold text-ink">Cardápio de hoje — itens em falta (opcional)</p>
                    <p className="text-xs sm:text-sm text-ink-muted mt-0.5">
                      Se algum prato, bebida ou vinho estiver em falta hoje, pause antes de abrir para os garçons e o cardápio digital já saberem.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs font-semibold tabular-nums">
                    <span className="px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800">
                      {Math.max(0, activeMenuProducts.length - stagedUnavailableProducts.length)} disponíveis
                    </span>
                    {stagedUnavailableProducts.length > 0 && (
                      <span className="px-2.5 py-1 rounded-md border border-amber-200 bg-amber-50 text-amber-800">
                        {stagedUnavailableProducts.length} em falta
                      </span>
                    )}
                  </div>
                </div>

                {stagedUnavailableProducts.length > 0 && (
                  <div className="p-3 rounded-lg border border-amber-200/80 bg-amber-50/40 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-amber-900">
                        Itens pausados ({stagedUnavailableProducts.length}) — toque para reativar hoje:
                      </span>
                      {stagedUnavailableProducts.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => setStagedUnavailableIds([])}
                          className="text-xs font-semibold text-brand-700 hover:text-brand-800 min-h-0 min-w-0"
                        >
                          Reativar todos
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {stagedUnavailableProducts.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => toggleMenuAvailability(item.id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-amber-300 bg-white text-xs font-semibold text-ink hover:border-emerald-400 hover:bg-emerald-50 transition"
                        >
                          <span>{item.name}</span>
                          <span className="text-[11px] font-medium text-emerald-700">· Reativar</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="relative">
                  <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={menuSearch}
                    onChange={(e) => setMenuSearch(e.target.value)}
                    placeholder="Buscar prato, cerveja, vinho ou porção para pausar hoje..."
                    className="w-full h-10 min-h-[40px] pl-9 pr-3 text-sm rounded-lg border border-line bg-white text-ink placeholder:text-ink-muted/75 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                  />
                </div>

                {menuMatches.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {menuMatches.map((prod) => {
                      const isPaused = stagedUnavailableSet.has(prod.id);
                      const cat = categoryNameOf(prod.category_id);
                      return (
                        <div
                          key={prod.id}
                          className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 ${
                            isPaused ? 'border-amber-300 bg-amber-50/60' : 'border-line bg-surface-soft'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className={`text-xs sm:text-sm font-semibold truncate ${isPaused ? 'line-through text-ink-muted' : 'text-ink'}`}>
                              {prod.name}
                            </p>
                            {cat && <p className="text-[11px] text-ink-muted truncate">{cat}</p>}
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleMenuAvailability(prod.id)}
                            className={`px-2.5 h-8 min-h-[32px] rounded-md text-xs font-semibold shrink-0 border transition ${
                              isPaused
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-line bg-white text-ink-secondary hover:border-rose-300 hover:text-rose-700'
                            }`}
                          >
                            {isPaused ? 'Reativar' : 'Pausar hoje'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {menuQuery && menuMatches.length === 0 && (
                  <p className="text-xs text-ink-muted">Nenhum produto encontrado para &ldquo;{menuSearch.trim()}&rdquo;.</p>
                )}
              </div>

              {/* Controle de estoque por setor (só aparece se houver produtos com tracks_stock ativo) */}
              {stockProducts.length > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between border-b border-line">
                    <div className="flex items-center gap-5">
                      <button
                        type="button"
                        onClick={() => setSandubaSectorTab('ALL')}
                        className={`text-xs sm:text-sm pb-2.5 min-h-[38px] min-w-0 transition border-b-2 -mb-px ${
                          sandubaSectorTab === 'ALL'
                            ? 'border-brand-600 text-brand-700 font-bold'
                            : 'border-transparent text-ink-muted hover:text-ink font-semibold'
                        }`}
                      >
                        Estoque controlado (<span className="tabular-nums">{stockProducts.length}</span>)
                      </button>
                      {pontoXSectors.map((sector) => (
                        <button
                          key={sector}
                          type="button"
                          onClick={() => setSandubaSectorTab(sector)}
                          className={`text-xs sm:text-sm pb-2.5 min-h-[38px] min-w-0 transition border-b-2 -mb-px ${
                            sandubaSectorTab === sector
                              ? 'border-brand-600 text-brand-700 font-bold'
                              : 'border-transparent text-ink-muted hover:text-ink font-semibold'
                          }`}
                        >
                          {PONTOX_SECTOR_LABELS[sector]} (<span className="tabular-nums">{stockProducts.filter((p) => p.sector === sector).length}</span>)
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {visibleSandubaStock.map(unitRow)}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Arroz do Dia */}
              <div
                id="shift-open-rice"
                className={`p-4 rounded-xl border space-y-3 ${
                  errorMsg && selectedRiceFlavors.length === 0 ? 'border-amber-400 bg-amber-50/40' : 'border-line bg-white'
                }`}
              >
                <div>
                  <p className="text-sm sm:text-base font-bold text-ink">Quais arrozes tem hoje?</p>
                  <p className="text-xs sm:text-sm text-ink-muted mt-0.5">
                    Marque os arrozes preparados para hoje. Os garçons visualizarão apenas os marcados.
                  </p>
                </div>

                <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {allSavedRices.map((option) => {
                    const isSelected = selectedRiceFlavors.includes(option);
                    if (editingRice?.original === option) {
                      return (
                        <div key={option} className="min-h-[44px] p-1.5 rounded-xl border border-brand-600 bg-white flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            aria-label="Novo nome do arroz"
                            value={editingRice.value}
                            onChange={(e) => setEditingRice({ original: option, value: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') { e.preventDefault(); saveRename(); }
                              if (e.key === 'Escape') setEditingRice(null);
                            }}
                            className="flex-1 min-w-0 h-8 min-h-[32px] px-2 text-sm rounded border border-line text-ink focus:outline-none focus:ring-2 focus:ring-brand-600"
                          />
                          <button type="button" onClick={saveRename} title="Salvar nome" aria-label="Salvar nome"
                            className="w-8 h-8 min-h-[32px] min-w-[32px] rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                            <Check className="w-4 h-4" />
                          </button>
                          <button type="button" onClick={() => setEditingRice(null)} title="Cancelar" aria-label="Cancelar"
                            className="w-8 h-8 min-h-[32px] min-w-[32px] rounded-lg text-ink-muted hover:bg-surface-muted flex items-center justify-center shrink-0">
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={option}
                        className={`min-h-[44px] rounded-xl border flex items-center transition ${
                          isSelected
                            ? 'border-emerald-300 bg-emerald-50/90 text-emerald-950'
                            : 'border-line bg-white text-ink hover:border-line-strong'
                        }`}
                      >
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => toggleRiceFlavor(option)}
                          className="flex-1 min-w-0 self-stretch px-3 py-2 min-h-[42px] text-sm font-semibold flex items-center gap-2.5 text-left"
                        >
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                              isSelected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-line-strong bg-white'
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.75]" />}
                          </span>
                          <span className="break-words">{option}</span>
                        </button>
                        <button type="button" onClick={() => setEditingRice({ original: option, value: option })}
                          title={`Editar ${option}`} aria-label={`Editar ${option}`}
                          className="w-8 h-8 min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center shrink-0 text-ink-muted hover:bg-black/5 hover:text-ink">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => void deleteRice(option)}
                          title={`Excluir ${option}`} aria-label={`Excluir ${option}`}
                          className="w-8 h-8 min-h-[32px] min-w-[32px] mr-1 rounded-lg flex items-center justify-center shrink-0 text-ink-muted hover:bg-black/5 hover:text-rose-600">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex gap-2.5">
                  <input
                    type="text"
                    value={newRice}
                    aria-label="Nome de um arroz que não está na lista"
                    onChange={(e) => setNewRice(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRice(); } }}
                    placeholder="Não está na lista? Escreva o nome do arroz"
                    className="flex-1 min-w-0 h-10 min-h-[40px] px-3 text-sm rounded-lg border border-line bg-white text-ink placeholder:text-ink-muted/75 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                  />
                  <button
                    type="button"
                    onClick={addRice}
                    disabled={!newRice.trim()}
                    className="btn-primary h-10 min-h-[40px] px-5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-55"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Adicionar</span>
                  </button>
                </div>

                <p className={`flex items-center gap-1.5 text-xs font-semibold ${selectedRiceFlavors.length === 0 ? 'text-ink-muted' : 'text-emerald-700'}`}>
                  {selectedRiceFlavors.length > 0 && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span>
                    {selectedRiceFlavors.length === 0
                      ? 'Nenhum arroz marcado ainda.'
                      : `Hoje tem: ${selectedRiceFlavors.join(', ')}`}
                  </span>
                </p>
              </div>

              {/* Seção de Contagem dos Produtos */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between border-b border-line">
                  <div className="flex items-center gap-5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('skewers')}
                      className={`text-xs sm:text-sm pb-2.5 min-h-[38px] min-w-0 transition border-b-2 -mb-px ${
                        activeTab === 'skewers'
                          ? 'border-brand-600 text-brand-700 font-bold'
                          : 'border-transparent text-ink-muted hover:text-ink font-semibold'
                      }`}
                    >
                      Espetos (<span className="tabular-nums">{skewers.length}</span>)
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('sides')}
                      className={`text-xs sm:text-sm pb-2.5 min-h-[38px] min-w-0 transition border-b-2 -mb-px ${
                        activeTab === 'sides'
                          ? 'border-brand-600 text-brand-700 font-bold'
                          : 'border-transparent text-ink-muted hover:text-ink font-semibold'
                      }`}
                    >
                      Acompanhamentos (<span className="tabular-nums">{starters.length + otherSides.length + (rice ? 1 : 0)}</span>)
                    </button>
                  </div>

                  {activeTab === 'skewers' && (
                    <button
                      type="button"
                      onClick={() => fillDefaultSkewers(20)}
                      className="text-xs font-semibold text-brand-700 hover:text-brand-800 pb-2 min-h-[34px] min-w-0 tabular-nums"
                    >
                      Preencher todos com 20 un.
                    </button>
                  )}
                </div>

                {activeTab === 'skewers' && (
                  skewers.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {skewers.map(unitRow)}
                    </div>
                  ) : (
                    <p className="text-xs text-ink-muted py-2">
                      Nenhum item de estoque diário nesta aba.
                    </p>
                  )
                )}

                {activeTab === 'sides' && (
                  <div className="space-y-2.5">
                    {rice && (
                      <div className="p-2.5 rounded-xl bg-surface-soft border border-line">
                        <span className="text-xs font-bold text-ink-secondary block mb-1">Porções de arroz</span>
                        {unitRow(rice)}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {[...starters, ...otherSides].map(unitRow)}
                    </div>
                  </div>
                )}
              </div>

              {/* Prévia de Combos Opcional */}
              {combos.length > 0 && (
                <div className="rounded-xl border border-line bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowCombosPreview(!showCombosPreview)}
                    className="w-full p-2.5 flex items-center justify-between text-xs font-semibold text-ink-muted hover:bg-surface-muted transition"
                  >
                    <span>Ver disponibilidade calculada dos espetos com acompanhamento</span>
                    {showCombosPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                  {showCombosPreview && (
                    <div className="p-3 border-t border-line grid grid-cols-2 lg:grid-cols-3 gap-2 text-xs bg-surface-soft">
                      {combos.map((combo) => {
                        const base = baseOf(combo);
                        const baseQty = base && !disabledProducts[base.id] ? qtyOf(base) : 0;
                        const avail = Math.min(baseQty, riceQty);
                        return (
                          <div key={combo.id} className="flex justify-between items-center gap-1 py-1">
                            <span className="min-w-0 break-words leading-tight pr-1 text-ink-secondary">{combo.name}</span>
                            <span className="font-mono font-bold text-brand-700 shrink-0">{avail} disp.</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

        </form>

        {/* Rodapé com Ação Principal */}
        <div className="px-5 py-3.5 border-t border-line bg-surface flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary h-10 min-h-[40px] px-4 text-xs sm:text-sm font-semibold rounded-lg"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            className="btn-primary h-10 min-h-[40px] px-5 text-xs sm:text-sm font-semibold flex items-center gap-2 rounded-lg shadow-xs"
          >
            <Check className="w-4 h-4" />
            <span>Confirmar e abrir turno</span>
          </button>
        </div>

      </div>
    </Dialog>
  );
};
