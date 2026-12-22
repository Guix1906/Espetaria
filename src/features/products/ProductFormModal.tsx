import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  Flame, 
  UtensilsCrossed, 
  Beer, 
  CheckCircle2,  
  AlertCircle,
  PackagePlus,
  Layers
} from 'lucide-react';
import { BRAND } from '../../lib/brand';
import { useStockStore } from '../../stores/useStockStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { Product } from '../../types/domain';
import { loadProductCosts, saveProductCost } from '../../lib/productCosts';
import { ProductionSector, ProductType } from '../../types/enums';

interface ProductFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  productToEdit?: Product | null;
  onSaved?: (product: Product) => void;
}

export const ProductFormModal: React.FC<ProductFormModalProps> = ({
  isOpen,
  onClose,
  productToEdit,
  onSaved,
}) => {
  const { addProduct, updateProduct, dailyPrepStock, setProductShiftQuantity } = useStockStore();
  const { currentShift } = useShiftStore();
  const { currentProfile } = useAuthStore();

  const [name, setName] = useState('');
  const [price, setPrice] = useState<string>('');
  const [cost, setCost] = useState<string>('');
  const isPontoX = BRAND.id === 'pontox';
  const [sector, setSector] = useState<ProductionSector>(isPontoX ? 'KITCHEN' : 'GRILL');
  const [type, setType] = useState<ProductType>(isPontoX ? 'PORCAO' : 'ESPETO');
  const categories = useStockStore((state) => state.categories);
  const [categoryId, setCategoryId] = useState(() => useStockStore.getState().categoryIdByOrder(1));
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [allowsDoneness, setAllowsDoneness] = useState(false);
  const [isCubas, setIsCubas] = useState(false);
  const [portionsPerCuba, setPortionsPerCuba] = useState<number>(15);
  const [tracksStock, setTracksStock] = useState(true);
  const [lowStock, setLowStock] = useState('');
  const [active, setActive] = useState(true);
  
  // Quantidade em estoque para o turno aberto (criação e edição)
  const [initialShiftQuantity, setInitialShiftQuantity] = useState<string>(isPontoX ? '' : '40');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isEditing = Boolean(productToEdit);
  const isShiftOpen = currentShift?.status === 'ABERTO';
  const existingShiftStock = productToEdit && isShiftOpen
    ? dailyPrepStock.find((s) => s.shift_id === currentShift.id && s.product_id === productToEdit.id)
    : undefined;

  // Sincroniza formulário com produto para edição ou valores iniciais
  useEffect(() => {
    if (productToEdit) {
      setName(productToEdit.name);
      setPrice(productToEdit.price.toFixed(2));
      setSector(productToEdit.sector);
      setType(productToEdit.type);
      setCategoryId(productToEdit.category_id);
      setDescription(productToEdit.description || '');
      setImageUrl(productToEdit.image_url || '');
      setAllowsDoneness(productToEdit.allows_doneness);
      setIsCubas(productToEdit.is_cubas);
      setPortionsPerCuba(productToEdit.portions_per_cuba || 15);
      setTracksStock(productToEdit.tracks_stock);
      setLowStock(productToEdit.low_stock_threshold != null ? String(productToEdit.low_stock_threshold) : '');
      setActive(productToEdit.active);
      setInitialShiftQuantity(existingShiftStock ? String(existingShiftStock.current_quantity) : '');
    } else {
      setName('');
      setPrice('');
      setSector(isPontoX ? 'KITCHEN' : 'GRILL');
      setType(isPontoX ? 'PORCAO' : 'ESPETO');
      setCategoryId(useStockStore.getState().categoryIdByOrder(1));
      setDescription('');
      setImageUrl('');
      setAllowsDoneness(!isPontoX);
      setIsCubas(false);
      setPortionsPerCuba(15);
      setTracksStock(!isPontoX);
      setLowStock('');
      setActive(true);
      setInitialShiftQuantity(isPontoX ? '' : '40');
    }
    setErrorMsg(null);
    setCost('');
    if (!productToEdit || !isOpen) return;
    let alive = true;
    void loadProductCosts().then(({ costs }) => {
      const value = costs[productToEdit.id];
      if (alive && value != null) setCost(value.toFixed(2));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productToEdit, isOpen]);

  // Ajusta automaticamente regras inteligentes ao mudar setor ou tipo
  const handleSectorChange = (newSector: ProductionSector) => {
    setSector(newSector);
    if (newSector === 'GRILL') {
      setType('ESPETO');
      setCategoryId(useStockStore.getState().categoryIdByOrder(1));
      setAllowsDoneness(true);
      setIsCubas(false);
      setTracksStock(true);
    } else if (newSector === 'KITCHEN') {
      setType('PORCAO');
      setCategoryId(useStockStore.getState().categoryIdByOrder(isPontoX ? 1 : 3));
      setAllowsDoneness(false);
      setIsCubas(!isPontoX);
      setTracksStock(!isPontoX);
    } else if (newSector === 'BAR') {
      setType('BEBIDA');
      setCategoryId(useStockStore.getState().categoryIdByOrder(isPontoX ? 3 : 4));
      setAllowsDoneness(false);
      setIsCubas(false);
      setTracksStock(!isPontoX);
    }
  };

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    // Só aceita número inteiro ou com até 2 casas ("24", "24,90", "24.90"): "22.09.99" não vira 22,09 em silêncio
    const parseMoney = (text: string) => {
      const clean = text.trim().replace(',', '.');
      return /^\d+(\.\d{1,2})?$/.test(clean) ? Number(clean) : NaN;
    };
    const parsedPrice = parseMoney(price);
    // Custo é opcional: vazio = sem custo cadastrado
    const parsedCost = cost.trim() === '' ? null : parseMoney(cost);
    if (parsedCost !== null && isNaN(parsedCost)) {
      setErrorMsg('Informe um custo válido (ex.: 18 ou 18,50) ou deixe em branco.');
      return;
    }
    if (!name.trim()) {
      setErrorMsg('Informe o nome do produto.');
      return;
    }

    if (isNaN(parsedPrice) || parsedPrice <= 0) {
      setErrorMsg('Informe um preço de venda válido (maior que zero).');
      return;
    }

    const lowStockValue = lowStock.trim() === '' ? null : Math.max(0, parseInt(lowStock, 10) || 0);
    try {
      if (isEditing && productToEdit) {
        updateProduct(productToEdit.id, {
          name: name.trim(),
          price: parsedPrice,
          sector,
          type,
          category_id: categoryId,
          description: description.trim() || null,
          image_url: imageUrl.trim() || null,
          allows_doneness: allowsDoneness,
          is_cubas: isCubas,
          portions_per_cuba: isCubas ? portionsPerCuba : 1,
          tracks_stock: tracksStock,
          low_stock_threshold: lowStockValue,
          active,
        });
        if (tracksStock && isShiftOpen && initialShiftQuantity.trim() !== '') {
          const parsedShiftQty = Math.max(0, Math.floor(Number(initialShiftQuantity)));
          if (!Number.isNaN(parsedShiftQty) && (!existingShiftStock || parsedShiftQty !== existingShiftStock.current_quantity)) {
            setProductShiftQuantity(currentShift.id, productToEdit.id, parsedShiftQty, currentProfile.id);
          }
        }
        onSaved?.({
          ...productToEdit,
          name: name.trim(),
          price: parsedPrice,
          sector,
          type,
          category_id: categoryId,
          description: description.trim() || null,
          image_url: imageUrl.trim() || null,
          allows_doneness: allowsDoneness,
          is_cubas: isCubas,
          portions_per_cuba: isCubas ? portionsPerCuba : 1,
          tracks_stock: tracksStock,
          low_stock_threshold: lowStockValue,
          active,
        });
        void saveProductCost(productToEdit.id, parsedCost);
      } else {
        const initialQty = tracksStock && initialShiftQuantity.trim() !== ''
          ? Math.max(0, Math.floor(Number(initialShiftQuantity)) || 0)
          : 0;
        const saved = addProduct(
          {
            name: name.trim(),
            price: parsedPrice,
            sector,
            type,
            category_id: categoryId,
            description: description.trim() || null,
            image_url: imageUrl.trim() || null,
            allows_doneness: allowsDoneness,
            allows_notes: true,
            is_cubas: isCubas,
            portions_per_cuba: isCubas ? portionsPerCuba : 1,
            tracks_stock: tracksStock,
            low_stock_threshold: lowStockValue,
            active,
            available: true,
            display_order: 99,
          },
          isShiftOpen && tracksStock && initialQty > 0
            ? {
                shiftId: currentShift.id,
                initialShiftQuantity: initialQty,
                userId: currentProfile.id,
              }
            : undefined
        );
        if (parsedCost !== null) void saveProductCost(saved.id, parsedCost);
        onSaved?.(saved);
      }

      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar produto.');
    }
  };

  const modal = (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-stone-900/40 backdrop-blur-sm">
      <div className="bg-white border border-stone-200 rounded-3xl w-full max-w-2xl shadow-floating overflow-hidden flex flex-col max-h-[92vh] text-stone-900">
        
        {/* Topo / Cabeçalho */}
        <div className="px-5 py-4 bg-stone-50 border-b border-stone-200 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-sm bg-brand-100 text-brand-600 flex items-center justify-center">
              <PackagePlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-stone-900 tracking-tight">
                {isEditing ? 'Editar produto do Cardápio' : 'Novo produto'}
              </h2>
              <p className="text-xs text-stone-500">
                Disponibilize itens para venda nos celulares dos garçons e no delivery
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-200 transition"
            aria-label="Fechar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Formulário com Scroll Interno */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 flex-1 text-xs sm:text-sm custom-scrollbar">
          
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 flex items-center gap-2.5">
              <AlertCircle className="w-5 h-5 shrink-0 text-red-500" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 1. SELEÇÃO RÁPIDA DE SETOR DE PRODUÇÃO */}
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1.5">
              Setor de preparo / Produção (KDS) *
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleSectorChange('GRILL')}
                className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1.5 active:scale-98 ${
                  sector === 'GRILL'
                    ? 'bg-brand-50 text-brand-700 ring-2 ring-brand-200 font-medium'
                    : 'bg-stone-50 text-stone-600 hover:bg-stone-100'
                }`}
              >
                <Flame className="w-5 h-5 text-brand-600" />
                <span className="text-xs">Churrasqueira</span>
                <span className="text-[13px] text-stone-400">Grelha e espetos</span>
              </button>

              <button
                type="button"
                onClick={() => handleSectorChange('KITCHEN')}
                className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1.5 active:scale-98 ${
                  sector === 'KITCHEN'
                    ? 'bg-amber-50 text-amber-800 ring-2 ring-amber-200 font-medium'
                    : 'bg-stone-50 text-stone-600 hover:bg-stone-100'
                }`}
              >
                <UtensilsCrossed className="w-5 h-5 text-amber-600" />
                <span className="text-xs">Cozinha</span>
                <span className="text-[13px] text-stone-400">{isPontoX ? 'Pratos, chapa e grelha' : 'Porções & Cubas'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleSectorChange('BAR')}
                className={`p-3 rounded-2xl border text-center transition flex flex-col items-center gap-1.5 active:scale-98 ${
                  sector === 'BAR'
                    ? 'bg-sky-50 text-sky-700 ring-2 ring-sky-200 font-medium'
                    : 'bg-stone-50 text-stone-600 hover:bg-stone-100'
                }`}
              >
                <Beer className="w-5 h-5 text-sky-600" />
                <span className="text-xs">Bar e copa</span>
                <span className="text-[13px] text-stone-400">Bebidas e chopp</span>
              </button>
            </div>
          </div>

          {/* 2. DADOS PRINCIPAIS: NOME E PREÇO */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                Nome do produto *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isPontoX ? 'Ex.: Filé à Parmegiana ou Heineken 600 ml' : 'Ex: Espeto de Cupim Casqueirado'}
                required
                className="w-full bg-white border border-stone-300 rounded-xl px-3.5 py-2.5 text-stone-900 font-medium placeholder-stone-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-shadow"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                Preço de Venda (R$) *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-xs text-stone-400 font-mono font-bold">R$</span>
                <input
                  type="text"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="24.00"
                  required
                  className="w-full pl-9 pr-3 py-2.5 bg-white border border-stone-300 rounded-xl text-stone-900 font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-shadow"
                />
              </div>
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="product-cost" className="block text-xs font-semibold text-stone-700 mb-1.5">
                Custo do produto (R$) <span className="font-normal text-stone-500">· opcional, só a gerência vê</span>
              </label>
              <div className="relative sm:max-w-[33%]">
                <span className="absolute left-3 top-2.5 text-xs text-stone-400 font-mono font-bold">R$</span>
                <input
                  id="product-cost"
                  type="text"
                  inputMode="decimal"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                  placeholder="18.00"
                  className="w-full pl-9 pr-3 py-2.5 bg-white border border-stone-300 rounded-xl text-stone-900 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-shadow"
                />
              </div>
              <p className="mt-1 text-[13px] text-stone-500">
                Quanto a casa gasta para servir uma unidade (carne, espeto, embalagem). Usado no lucro do Financeiro.
              </p>
            </div>
          </div>

          {/* 3. CATEGORIA E TIPO */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                Categoria no Cardápio
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full bg-white border border-stone-300 rounded-xl px-3.5 py-2.5 text-stone-900 font-medium focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-shadow"
              >
                {[...categories].sort((a, b) => a.display_order - b.display_order).map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                Tipo do item
              </label>
              <select
                value={type}
                onChange={(e) => { const next = e.target.value as ProductType; setType(next); setCategoryId(useStockStore.getState().categoryIdByOrder(next === 'ESPETO' ? 1 : next === 'PORCAO' ? 3 : next === 'BEBIDA' ? 4 : 5)); }}
                className="w-full bg-stone-50 border border-stone-200 rounded-xl px-3.5 py-2.5 text-stone-900 font-medium focus:outline-none focus:ring-1 focus:ring-brand-500 focus:border-brand-500"
              >
                <option value="ESPETO">Espeto (churrasqueira)</option>
                <option value="PORCAO">Porção / Acompanhamento</option>
                <option value="BEBIDA">Bebida</option>
                <option value="SOBREMESA">Sobremesa</option>
              </select>
            </div>
          </div>

          {/* 4. ESTOQUE E QUANTIDADES */}
          <div className="p-4 rounded-2xl bg-stone-50/80 border border-stone-200 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer" htmlFor="product-tracks-stock">
              <div>
                <div className="font-bold text-stone-900 text-xs sm:text-sm">Controlar quantidade em estoque</div>
                <div className="text-[13px] text-stone-500">
                  {isPontoX
                    ? 'Controla a quantidade disponível e desconta automaticamente a cada pedido.'
                    : 'Exige contagem na abertura do turno e debita o saldo a cada venda.'}
                </div>
              </div>
              <input
                id="product-tracks-stock"
                type="checkbox"
                checked={tracksStock}
                onChange={(e) => setTracksStock(e.target.checked)}
                className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500 cursor-pointer shrink-0"
              />
            </label>

            {tracksStock ? (
              <div className="pt-2 border-t border-stone-200 space-y-3">
                {isShiftOpen ? (
                  <div className="p-3 rounded-xl bg-white border border-brand-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="product-shift-quantity" className="font-bold text-stone-900 text-xs">
                        {isEditing ? 'Quantidade em estoque neste turno' : 'Quantidade inicial neste turno'}
                      </label>
                      <span className="text-[11px] font-semibold text-brand-700 truncate">
                        {currentShift.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        id="product-shift-quantity"
                        type="number"
                        min="0"
                        inputMode="numeric"
                        value={initialShiftQuantity}
                        placeholder="Ex.: 24"
                        onChange={(e) => setInitialShiftQuantity(e.target.value)}
                        className="w-28 h-10 bg-white border border-stone-300 rounded-xl px-3 text-center font-bold text-stone-900 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600"
                      />
                      <span className="text-xs text-stone-600 font-medium">
                        {isCubas ? 'porções disponíveis' : 'unidades disponíveis'}
                      </span>
                    </div>
                    {isEditing && existingShiftStock === undefined && (
                      <p className="text-[12px] text-stone-500">
                        Informe a quantidade atual para começar a controlar este item neste turno.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[12px] text-stone-600 bg-white border border-stone-200 rounded-xl p-2.5">
                    Nenhum turno aberto agora. Você informa a quantidade ao <strong>Abrir turno</strong>, em <strong>Estoque diário</strong> ou editando aqui após abrir o turno.
                  </p>
                )}

                <label className="flex items-center justify-between gap-3" htmlFor="product-low-stock">
                  <div>
                    <div className="font-semibold text-ink text-xs sm:text-sm">Avisar estoque baixo a partir de</div>
                    <div className="text-[12px] text-ink-muted">Vazio usa o padrão de 3 unidades</div>
                  </div>
                  <input
                    id="product-low-stock"
                    type="number"
                    min="0"
                    inputMode="numeric"
                    value={lowStock}
                    placeholder="3"
                    onChange={(e) => setLowStock(e.target.value)}
                    className="h-10 w-24 rounded-xl border border-stone-300 bg-white px-3 text-center font-mono text-sm font-bold text-ink focus:outline-none focus:border-brand-600"
                  />
                </label>
              </div>
            ) : (
              <p className="text-[12px] text-stone-500 pt-1 border-t border-stone-200/70">
                Sem controle de quantidade (venda livre). Marque acima se quiser informar unidades disponíveis deste item.
              </p>
            )}
          </div>

          {/* 5. DESCRIÇÃO DETALHADA E FOTO */}
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1.5">
              Descrição Apetitosa (Cardápio do Cliente & Garçom)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Corte nobre com marmoreio intenso, assado lentamente na brasa e finalizado com flor de sal..."
              className="w-full bg-white border border-stone-300 rounded-xl px-3.5 py-2 text-stone-900 placeholder-stone-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 text-xs transition-shadow"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1.5">
              URL da Foto do Prato (Opcional para o Delivery)
            </label>
            <input
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://images.unsplash.com/... (ou deixe em branco)"
              className="w-full bg-white border border-stone-300 rounded-xl px-3.5 py-2 text-stone-900 placeholder-stone-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 text-xs font-mono transition-shadow"
            />
          </div>

          {/* 5. REGRAS AVANÇADAS DE OPERAÇÃO */}
          <div className="p-4 rounded-2xl bg-white border border-stone-300 space-y-3">
            <h3 className="text-xs font-bold text-stone-800 flex items-center gap-1.5">
              <UtensilsCrossed className="w-3.5 h-3.5 text-brand-600" />
              <span>Produção</span>
            </h3>

            {/* Toggle: Ponto da Carne */}
            <label className="flex items-center justify-between cursor-pointer py-1.5">
              <div>
                <div className="font-semibold text-stone-900 text-xs">Exigir seleção de ponto da carne?</div>
                <div className="text-[13px] text-stone-500">
                  Abre o modal de pontos (*Malpassada, Ao Ponto, etc.*) ao garçom ou cliente pedir
                </div>
              </div>
              <input
                type="checkbox"
                checked={allowsDoneness}
                onChange={(e) => setAllowsDoneness(e.target.checked)}
                className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500 cursor-pointer"
              />
            </label>

            {/* Toggle: Controle por cubas Gastronômicas */}
            <label className="flex items-center justify-between cursor-pointer py-1.5 border-t border-stone-200">
              <div>
                <div className="font-semibold text-stone-900 text-xs flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-amber-600" />
                  <span>Controlar por cubas?</span>
                </div>
                <div className="text-[13px] text-stone-500">
                  Ideal para arroz, feijão tropeiro e mandioca (Cálculo: Cubas × Porções)
                </div>
              </div>
              <input
                type="checkbox"
                checked={isCubas}
                onChange={(e) => setIsCubas(e.target.checked)}
                className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500 cursor-pointer"
              />
            </label>

            {isCubas && (
              <div className="pt-2 pl-4 border-l-2 border-amber-400 space-y-1">
                <label className="block text-xs font-semibold text-stone-700">
                  Rendimento de Porções por Cuba GN:
                </label>
                <input
                  type="number"
                  min="1"
                  value={portionsPerCuba}
                  onChange={(e) => setPortionsPerCuba(Math.max(1, Number(e.target.value)))}
                  className="w-24 bg-white border border-stone-300 rounded-xl px-3 py-1 text-center font-bold text-stone-900 font-mono text-xs"
                />
              </div>
            )}

            {/* Toggle: Ativo para venda */}
            <label className="flex items-center justify-between cursor-pointer py-1.5 border-t border-stone-200">
              <div>
                <div className="font-semibold text-stone-900 text-xs">Ativo no cardápio</div>
                <div className="text-[13px] text-stone-500">
                  Se desativado, o produto é ocultado tanto do salão quanto do delivery
                </div>
              </div>
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500 cursor-pointer"
              />
            </label>
          </div>

          {/* Botões de Ação do Rodapé */}
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-stone-200">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary py-3 rounded-xl font-medium text-xs"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn-primary py-3 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 shadow-sm text-white"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isEditing ? 'Salvar alterações' : 'Cadastrar produto'}</span>
            </button>
          </div>

        </form>

      </div>
    </div>
  );
  // Fora do navegador (testes) não há onde encaixar a janela
  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
};
