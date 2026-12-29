import { BRAND } from '../../lib/brand';
import { perPersonShare } from '../../lib/tabBalance';
import { PizzaSheet } from '../pizza/PizzaSheet';
import { pizzaSizesFor } from '../../lib/pizza';
import { extrasFor } from '../../lib/extras';
import { WaiterDonenessModal } from '../waiter/WaiterDonenessModal';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { isLocalTable, tableShortLabel } from '../../lib/localTables';
import { getServiceFeeRate } from '../../lib/utils';
import {
  AlertCircle,
  Banknote,
  CheckCheck,
  Coins,
  CreditCard,
  Minus,
  Percent,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Search,
  Store,
  Trash2,
  Users,
  X
} from 'lucide-react';
import React, { Suspense, useEffect, useState } from 'react';
import { lazyNamed } from '../../lib/lazyWithReload';
import { Dialog } from '../../components/ui/Dialog';
import { StatusTag } from '../../components/ui/StatusTag';
import { METHOD_LABELS } from '../../lib/financeData';
import { CARD_BRANDS, brandNote, isCardMethod, type CardBrand } from '../../lib/cardBrand';
import { PaymentIcon } from '../../components/ui/PaymentIcon';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { formatBRL, formatDoneness } from '../../lib/formatters';
import { useAuthStore } from '../../stores/useAuthStore';
import { usePrintStore } from '../../stores/usePrintStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useStockStore } from '../../stores/useStockStore';
import { useTableStore } from '../../stores/useTableStore';
import { OrderItem, Payment, Product, RestaurantTable, Tab } from '../../types/domain';
import { MeatDoneness, PaymentMethod } from '../../types/enums';
import { PixPaymentModal } from '../pix/PixPaymentModal';
import { ReceiptModal } from './ReceiptModal';
import { CancelOrdersButton } from '../tables/CancelOrdersButton';
import { billRequestSummary, firstName, isTabInClosing, orderAuthorLabel, receiptSummary, staffNameOf, useStaffNameMap } from '../../lib/staffNames';

const StaffOrderDialog = lazyNamed(() => import('../orders/StaffOrderDialog'), 'StaffOrderDialog');

interface TableSettlementModalProps {
  table: RestaurantTable;
  isOpen: boolean;
  onClose: () => void;
  /** "payment": só a coluna de pagamento, sem janela própria (vai dentro da gaveta do Salão, que já lista os itens). */
  variant?: 'full' | 'payment';
  /** Depois de encerrar a conta e fechar o cupom (no Salão fecha a gaveta inteira). */
  onFinished?: () => void;
}

export const TableSettlementModal: React.FC<TableSettlementModalProps> = ({
  table,
  isOpen,
  onClose,
  variant = 'full',
  onFinished,
}) => {
  const { requestText, requestChoice, notify } = useFeedback();
  const [printingBill, setPrintingBill] = useState(false);
  const printBill = async () => {
    setPrintingBill(true);
    const ok = await usePrintStore.getState().printBill(table.id);
    setPrintingBill(false);
    notify(ok ? `Conta enviada para a impressora ${BRAND.id === 'pontox' ? 'da cozinha' : 'da churrasqueira'}.` : 'Não foi possível imprimir a conta.', ok ? 'success' : 'error');
  };
  const {
    tabs,
    getTabOrderItems,
    getTabPayments,
    updateTabBillAdjustments,
    addPaymentAtomic,
    removePayment,
    cancelOrderItemAtomic,
    closeTabAtomic,
    addOrderAtomic
  } = useTableStore();
  const { currentShift } = useShiftStore();
  const products = useStockStore((state) => state.products);
  const categories = useStockStore((state) => state.categories);
  const pizzaSizes = useSettingsStore((state) => state.settings.pizza_sizes);
  const [pizzaProduct, setPizzaProduct] = useState<Product | null>(null);
  // Item com adicionais: a mesma folha do garçom (ponto, adicionais e observação)
  const menuExtras = useSettingsStore((state) => state.settings.menu_extras);
  const [choosingProduct, setChoosingProduct] = useState<Product | null>(null);
  const [isAddingItem, setIsAddingItem] = useState(false);
  const [itemSearch, setItemSearch] = useState('');
  const { currentProfile } = useAuthStore();

  const currentTab = tabs.find((t) => t.table_id === table.id && t.status === 'OPEN');
  const items = currentTab ? getTabOrderItems(currentTab.id) : [];
  const payments = currentTab ? getTabPayments(currentTab.id) : [];
  const orders = useTableStore((s) => s.orders);
  const orderById = new Map(orders.filter((o) => o.tab_id === currentTab?.id).map((o) => [o.id, o]));
  const { names: staffNames, me } = useStaffNameMap([...[...orderById.values()].map((o) => o.created_by), currentTab?.payment_received_by, currentTab?.bill_requested_by, currentTab?.opened_by]);
  const inClosing = isTabInClosing(currentTab);
  const receiverName = inClosing ? staffNameOf(currentTab?.payment_received_by, staffNames, me) ?? 'garçom' : null;
  const billSummary = billRequestSummary(currentTab, staffNames, me);
  const billRequesterName = staffNameOf(currentTab?.bill_requested_by, staffNames, me);
  const openerName = staffNameOf(currentTab?.opened_by, staffNames, me);

  // Permissão para editar comanda em fechamento (após pagamento parcial)
  const canEditInSettlement = ['MASTER', 'GERENTE', 'CAIXA'].includes(currentProfile.role);

  // Estados locais de ajuste de conta
  const [includeServiceFee, setIncludeServiceFee] = useState<boolean>(false);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  /** Texto digitado no desconto; só aplica ao sair do campo (aí pede o motivo). */
  const [discountDraft, setDiscountDraft] = useState<string | null>(null);

  // Estados de novo pagamento
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('PIX');
  /** Bandeira do cartão na maquininha (opcional; aparece no Financeiro → Operações). */
  const [cardBrand, setCardBrand] = useState<CardBrand | null>(null);
  const [payMode, setPayMode] = useState<'TOTAL' | 'PARTIAL'>('TOTAL');
  const [splitByItems, setSplitByItems] = useState<boolean>(false);
  const [selectedItemQty, setSelectedItemQty] = useState<Record<string, number>>({});
  const [paymentAmount, setPaymentAmount] = useState<string>('');
  const [cashTendered, setCashTendered] = useState<string>('');
  /** Troco do último pagamento em dinheiro: continua na tela depois de lançar. */
  const [lastChange, setLastChange] = useState<number>(0);
  const [paymentNotes, setPaymentNotes] = useState<string>('');
  const [isPixModalOpen, setIsPixModalOpen] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Estado do cupom emitido
  const [receiptData, setReceiptData] = useState<{
    tab: Tab;
    table: RestaurantTable;
    items: OrderItem[];
    payments: Payment[];
    cashChange: number;
  } | null>(null);

  // Inicializa valores a partir da comanda atual
  useEffect(() => {
    if (currentTab) {
      setIncludeServiceFee(getServiceFeeRate() > 0 && currentTab.service_fee > 0);
      setDiscountAmount(currentTab.discount);
    }
  }, [currentTab?.id]);

  // Mesa "Em fechamento": já começa na forma de pagamento que o garçom recebeu
  useEffect(() => {
    if (currentTab?.payment_received_method) setPaymentMethod(currentTab.payment_received_method);
  }, [currentTab?.id, currentTab?.payment_received_method]);

  if (!isOpen) return null;
  if (receiptData) return (<ReceiptModal
    isOpen={true}
    onClose={() => {
      setReceiptData(null);
      (onFinished ?? onClose)();
    }}
    tab={receiptData.tab}
    table={receiptData.table}
    items={receiptData.items}
    payments={receiptData.payments}
    cashChange={receiptData.cashChange}
  />);
  if (!currentTab) return null;

  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const remainingDue = Math.max(0, Math.round((currentTab.total - totalPaid) * 100) / 100);
  const isFullyPaid = totalPaid >= currentTab.total - 0.01;
  const isOverpaid = totalPaid > currentTab.total + 0.01;
  const refundAmount = isOverpaid ? Math.round((totalPaid - currentTab.total) * 100) / 100 : 0;

  const activeBillItems = items.filter((i) => i.status !== 'CANCELLED');
  const selectedItemsEntries = activeBillItems
    .map((item) => ({ item, qty: Math.min(item.quantity, selectedItemQty[item.id] || 0) }))
    .filter((entry) => entry.qty > 0);
  const selectedItemsSubtotal = selectedItemsEntries.reduce((s, { item, qty }) => s + item.unit_price * qty, 0);
  const effectiveServiceRate = currentTab && currentTab.subtotal > 0 ? currentTab.service_fee / currentTab.subtotal : 0;
  const selectedItemsTotal = Math.min(
    remainingDue,
    Math.round(selectedItemsSubtotal * (1 + effectiveServiceRate) * 100) / 100
  );

  const updateSelectedItemQty = (item: OrderItem, delta: number) => {
    const cur = selectedItemQty[item.id] || 0;
    const next = Math.max(0, Math.min(item.quantity, cur + delta));
    const updated = { ...selectedItemQty, [item.id]: next };
    if (next === 0) delete updated[item.id];
    setSelectedItemQty(updated);
    const sub = activeBillItems.reduce((s, it) => s + it.unit_price * Math.min(it.quantity, updated[it.id] || 0), 0);
    const totalWithFee = Math.min(remainingDue, Math.round(sub * (1 + effectiveServiceRate) * 100) / 100);
    setPaymentAmount(totalWithFee > 0 ? totalWithFee.toFixed(2) : '');
  };

  // Cálculo de troco quando dinheiro
  const cashGivenNumber = parseFloat(cashTendered.replace(',', '.')) || 0;
  // Conta inteira paga sempre o que falta; parcial paga o valor digitado
  const paymentAmountNumber = payMode === 'TOTAL' ? remainingDue : parseFloat(paymentAmount.replace(',', '.')) || 0;
  const cashChange = paymentMethod === 'DINHEIRO' && cashGivenNumber > paymentAmountNumber
    ? Math.round((cashGivenNumber - paymentAmountNumber) * 100) / 100
    : 0;

  // Atualiza ajustes na comanda (taxa de serviço / desconto)
  const handleToggleServiceFee = () => {
    const next = !includeServiceFee;
    setIncludeServiceFee(next);
    updateTabBillAdjustments(currentTab.id, {
      includeServiceFee: next,
      discountAmount,
    });
  };

  const handleApplyDiscount = (val: number) => {
    const sanitized = Math.max(0, val);
    setDiscountAmount(sanitized);
    updateTabBillAdjustments(currentTab.id, {
      includeServiceFee,
      discountAmount: sanitized,
    });
  };

  // Desconto maior que zero pede o motivo (vai para as observações da comanda e para a auditoria)
  const commitDiscount = async () => {
    if (discountDraft === null) return;
    const value = Math.max(0, parseFloat(discountDraft.replace(',', '.')) || 0);
    setDiscountDraft(null);
    if (value === discountAmount) return;
    if (value > 0) {
      const reason = await requestText({ title: `Desconto de ${formatBRL(value)}`, label: 'Motivo do desconto', confirmText: 'Aplicar desconto', initialValue: '', message: 'O motivo fica registrado na comanda.' });
      if (!reason?.trim()) return;
      handleApplyDiscount(value);
      if (isSupabaseConfigured) {
        const { error } = await supabase.rpc('set_tab_discount_reason', { p_tab_id: currentTab.id, p_reason: reason.trim() });
        if (error) notify('Desconto aplicado, mas o motivo não foi salvo (falta rodar a migração 00044 no Supabase).', 'error');
      }
      return;
    }
    handleApplyDiscount(0);
  };

  const handleRemovePayment = async (p: Payment) => {
    const answer = await requestChoice({
      title: `Remover pagamento de ${formatBRL(p.amount)}?`,
      message: `${METHOD_LABELS[p.method] ?? p.method} lançado nesta conta.`,
      choices: [{ value: 'yes', label: 'Sim, remover' }, { value: 'no', label: 'Não, manter' }],
    });
    if (answer === 'yes') removePayment(p.id);
  };

  // Sugestões de notas de dinheiro comuns acima do saldo devido para troco imediato
  const commonBanknotes = [10, 20, 50, 100, 200];
  const roundedTen = Math.ceil(remainingDue / 10) * 10;
  const noteSuggestions = Array.from(new Set([
    ...(roundedTen > remainingDue ? [roundedTen] : []),
    ...commonBanknotes.filter((n) => n > remainingDue),
  ])).slice(0, 3);

  // Complementa a conta com um item do cardápio (vai para a produção como um pedido normal)
  const handleAddItem = (product: Product, quantity = 1, notes = '', doneness: MeatDoneness | null = null) => {
    if (!currentShift) { notify('Abra um turno antes de adicionar itens.', 'error'); return; }
    try {
      addOrderAtomic(currentShift.id, currentTab.id, [{ productId: product.id, quantity, doneness, notes: notes || undefined, pizza: product.pizza, extras: product.extras }], currentProfile.id);
      notify(`${product.name} adicionado à conta.`, 'success');
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };
  const itemQuery = itemSearch.trim().toLocaleLowerCase('pt-BR');
  const menuMatches = products
    .filter((product) => product.active && product.name.toLocaleLowerCase('pt-BR').includes(itemQuery))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  // Registrar fatia de pagamento
  const handleAddPayment = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const amount = paymentAmountNumber;
    if (amount <= 0) {
      setErrorMessage('Informe o valor que o cliente vai pagar agora.');
      return;
    }
    if (amount > remainingDue + 0.001) {
      setErrorMessage(`O valor passa do que falta pagar (${formatBRL(remainingDue)}). Para dar troco, use o campo "Cliente entregou" em Dinheiro.`);
      return;
    }

    if (!currentShift) {
      setErrorMessage('Nenhum turno aberto.');
      return;
    }

    try {
      let notes = paymentNotes;
      if (paymentMethod === 'DINHEIRO' && cashGivenNumber > amount) {
        notes = `Recebido: ${formatBRL(cashGivenNumber)} • Troco: ${formatBRL(cashChange)}`;
      }
      if (cardBrand && isCardMethod(paymentMethod)) notes = [brandNote(cardBrand), notes].filter(Boolean).join(' • ');
      // Quem recebeu do cliente fica junto do pagamento (o caixa só repassa)
      if (receiverName) notes = [notes, `Recebido pelo garçom ${receiverName}`].filter(Boolean).join(' • ');
      if (payMode === 'PARTIAL' && splitByItems && selectedItemsEntries.length > 0) {
        const list = selectedItemsEntries.map(({ item, qty }) => `${qty}x ${item.product_name}`).join(', ');
        notes = [notes, `Itens: ${list}`].filter(Boolean).join(' • ');
      }

      addPaymentAtomic(
        currentShift.id,
        currentTab.id,
        amount,
        paymentMethod,
        currentProfile.id,
        notes || undefined
      );

      setLastChange(paymentMethod === 'DINHEIRO' ? cashChange : 0);
      // Depois de uma parte, o campo fica vazio para a próxima
      setPaymentAmount('');
      setCashTendered('');
      setPaymentNotes('');
      setCardBrand(null);
      setSelectedItemQty({});
    } catch (err) {
      setErrorMessage((err as Error).message);
    }
  };

  // Finaliza a comanda e libera a mesa
  const handleFinalizeClosure = () => {
    if (!currentShift) return;
    setErrorMessage(null);

    try {
      const result = closeTabAtomic(currentShift.id, currentTab.id, currentProfile.id);

      // Abre o cupom térmico
      setReceiptData({
        tab: result.tab,
        table,
        items: result.items,
        payments: result.payments,
        cashChange: lastChange,
      });
    } catch (err) {
      setErrorMessage((err as Error).message);
    }
  };

  const handleCancelItem = async (item: OrderItem) => {
    if (!currentShift) return;
    if (!canEditInSettlement) {
      notify('Somente admin, gerente ou caixa podem editar itens em fechamento.', 'error');
      return;
    }
    const reason = await requestText({
      title: 'Cancelar item em fechamento',
      label: 'Motivo obrigatório',
      confirmText: 'Cancelar item',
      danger: true,
      message: `A comanda já possui pagamento parcial. Informe o motivo para remover "${item.quantity}x ${item.product_name}":`,
      initialValue: 'Item não consumido / lançado errado',
    });
    if (!reason?.trim()) return;

    try {
      cancelOrderItemAtomic(item.id, reason.trim(), currentProfile.id, currentShift.id);
      notify(`Item removido. Novo saldo: ${formatBRL(currentTab.total)}.`, 'success');
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const errorBox = errorMessage && (
    <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2" role="alert">
      <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
      <span>{errorMessage}</span>
    </div>
  );

  // Alerta de pagamento excedente (valor a devolver)
  const overpaidAlert = isOverpaid && (
    <div className="notice border-amber-300 bg-amber-50 text-amber-900 mb-3" role="alert">
      <AlertCircle className="h-4 w-4 shrink-0" />
      <p className="text-xs font-medium">
        Pagamento excede o total em <strong>{formatBRL(refundAmount)}</strong>. Devolva o troco ao cliente antes de fechar.
      </p>
    </div>
  );

  // Ajustes de Taxa de Serviço e Desconto + total
  const adjustmentsBlock = (bordered: boolean) => (
    <div className={`space-y-2 text-base ${bordered ? 'border-t border-line pt-3' : ''}`}>
      {getServiceFeeRate() > 0 && <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 cursor-pointer select-none text-ink">
          <input
            type="checkbox"
            checked={includeServiceFee}
            onChange={handleToggleServiceFee}
            className="w-4 h-4 rounded text-brand-700 focus:ring-0 focus:outline-none cursor-pointer bg-surface-muted border-line"
          />
          <span className="font-semibold">Taxa de serviço ({Math.round(getServiceFeeRate() * 1000) / 10}%)</span>
        </label>
        <span className="tabular-nums text-ink font-bold">
          {formatBRL(currentTab.service_fee)}
        </span>
      </div>}

      <div className="flex items-center justify-between gap-2">
        <span className="text-ink font-semibold flex items-center gap-1">
          <Percent className="w-3.5 h-3.5 text-rose-700" />
          <span>Desconto (R$):</span>
        </span>
        <div className="flex items-center gap-1.5 w-32">
          <input
            type="number"
            min="0"
            step="0.50"
            value={discountDraft ?? (discountAmount || '')}
            placeholder="0,00"
            onChange={(e) => setDiscountDraft(e.target.value)}
            onBlur={() => void commitDiscount()}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            className="w-full px-2.5 py-1.5 rounded-md bg-surface border border-line text-ink tabular-nums text-right text-base focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 focus:outline-none transition-shadow"
            aria-label="Desconto em reais" />
        </div>
      </div>

      <div className="flex justify-between items-baseline pt-2 border-t border-line">
        <span className="font-bold text-ink text-lg font-sans">Total da conta</span>
        <span className="tabular-nums text-3xl font-bold text-brand-700">
          {formatBRL(currentTab.total)}
        </span>
      </div>
    </div>
  );

  // Pagamento, de cima para baixo: saldo, forma, valor, lançar, encerrar
  const paymentBody = (
    <>
      {billSummary && <p className="text-sm font-medium text-ink-secondary">{billSummary}</p>}
      {inClosing && currentTab.payment_received_by && (
        <div role="status" className="rounded-xl bg-brand-50 p-3 text-brand-900">
          <p className="text-base font-semibold">Em fechamento — {receiverName}</p>
          <p className="text-sm">{receiptSummary(currentTab, staffNames, me)}</p>
          {currentTab.payment_received_notes && <p className="text-sm text-brand-800">Obs.: {currentTab.payment_received_notes}</p>}
          {currentTab.payment_received_amount != null && remainingDue > 0 && Math.abs(Number(currentTab.payment_received_amount) - remainingDue) > 0.009 && (
            <p className="mt-1 text-sm font-semibold text-amber-800">Atenção: o valor recebido é diferente do que falta pagar ({formatBRL(remainingDue)}).</p>
          )}
        </div>
      )}
      <div className={`flex items-center justify-between gap-3 rounded-xl p-3 ${isFullyPaid ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
        <div>
          <p className="text-base font-semibold">{isFullyPaid ? 'Conta paga' : 'Falta pagar'}</p>
          {totalPaid > 0 && <p className="text-sm tabular-nums">Já pago: {formatBRL(totalPaid)}</p>}
        </div>
        <span className="text-3xl font-black tabular-nums">{formatBRL(remainingDue)}</span>
      </div>

      {lastChange > 0 && (
        <div className="flex items-center justify-between rounded-xl bg-emerald-600 px-3 py-2.5 font-bold text-white tabular-nums" role="status">
          <span className="text-base">Devolver de troco</span>
          <span className="text-3xl">{formatBRL(lastChange)}</span>
        </div>
      )}

      {!isFullyPaid && (
        <form onSubmit={handleAddPayment} className="space-y-3">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-muted p-1" role="group" aria-label="Quanto vai pagar agora">
            {([['TOTAL', 'Conta inteira'], ['PARTIAL', 'Pagar parte']] as const).map(([mode, label]) => (
              <button key={mode} type="button" aria-pressed={payMode === mode} onClick={() => { setPayMode(mode); setPaymentAmount(''); setSelectedItemQty({}); setErrorMessage(null); }}
                className={`min-h-[48px] rounded-md text-base font-bold transition ${payMode === mode ? 'bg-surface text-brand-800 shadow-sm ring-1 ring-brand-600' : 'text-ink-secondary hover:text-ink'}`}>
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {[
              { id: 'PIX' as PaymentMethod, label: 'PIX', icon: QrCode },
              { id: 'DINHEIRO' as PaymentMethod, label: 'Dinheiro', icon: Banknote },
              { id: 'DEBITO' as PaymentMethod, label: 'Débito', icon: CreditCard },
              { id: 'CREDITO' as PaymentMethod, label: 'Crédito', icon: CreditCard },
            ].map((m) => {
              const Icon = m.icon;
              const isSelected = paymentMethod === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setPaymentMethod(m.id)}
                  className={`min-h-[56px] rounded-md text-sm font-bold transition flex flex-col items-center justify-center gap-1 ${isSelected
                      ? 'border border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-600'
                      : 'bg-surface border border-line-strong text-ink hover:bg-surface-muted'
                    }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {BRAND.id === 'pontox' && isCardMethod(paymentMethod) && (
            <div role="group" aria-label="Bandeira do cartão (opcional)">
              <p className="mb-1 text-sm font-semibold text-ink-secondary">Bandeira <span className="font-normal text-ink-muted">(opcional)</span></p>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(CARD_BRANDS) as CardBrand[]).map((b) => (
                  <button key={b} type="button" aria-pressed={cardBrand === b} onClick={() => setCardBrand(cardBrand === b ? null : b)} aria-label={CARD_BRANDS[b]} title={CARD_BRANDS[b]} className="choice min-h-[44px] px-2">
                    <PaymentIcon method="CREDITO" brand={CARD_BRANDS[b]} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {paymentMethod === 'PIX' && (
            <button type="button" onClick={() => setIsPixModalOpen(true)} className="btn-secondary min-h-[44px] w-full text-sm font-semibold">
              <QrCode className="w-4 h-4" />
              Mostrar QR Code do PIX
            </button>
          )}

          {payMode === 'PARTIAL' && (
            <>
              {activeBillItems.length > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !splitByItems;
                      setSplitByItems(next);
                      if (!next) { setSelectedItemQty({}); setPaymentAmount(''); }
                    }}
                    className={`min-h-[40px] rounded-md border px-3 text-sm font-semibold transition ${splitByItems ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line bg-surface text-ink-secondary hover:border-line-strong'}`}
                  >
                    {splitByItems ? '✓ Dividindo por itens' : 'Escolher itens para pagar'}
                  </button>
                  {splitByItems && selectedItemsEntries.length > 0 && (
                    <button type="button" onClick={() => { setSelectedItemQty({}); setPaymentAmount(''); }} className="text-xs font-semibold text-rose-700 hover:underline">
                      Limpar seleção
                    </button>
                  )}
                </div>
              )}
              {splitByItems && activeBillItems.length > 0 && (
                <div className="rounded-xl border border-line bg-surface-soft p-2.5 space-y-1.5 max-h-48 overflow-y-auto">
                  {activeBillItems.map((item) => {
                    const picked = selectedItemQty[item.id] || 0;
                    return (
                      <div key={item.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface px-2.5 py-1.5 border border-line">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ink">{item.quantity}x {item.product_name}</p>
                          <p className="text-xs font-mono text-ink-muted">{formatBRL(item.unit_price)} un</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button type="button" disabled={picked <= 0} onClick={() => updateSelectedItemQty(item, -1)} className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface disabled:opacity-35" aria-label={`Tirar ${item.product_name}`}>
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center font-mono text-sm font-bold">{picked}</span>
                          <button type="button" disabled={picked >= item.quantity} onClick={() => updateSelectedItemQty(item, 1)} className="flex h-8 w-8 items-center justify-center rounded-md border border-brand-500 bg-brand-50 text-brand-700 disabled:opacity-35" aria-label={`Adicionar ${item.product_name}`}>
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {selectedItemsSubtotal > 0 && (
                    <p className="pt-1 text-right text-xs font-semibold text-ink-secondary tabular-nums">
                      Itens selecionados: {formatBRL(selectedItemsSubtotal)}{effectiveServiceRate > 0 ? ` + serviço = ${formatBRL(selectedItemsTotal)}` : ''}
                    </p>
                  )}
                </div>
              )}
              <div>
                <label htmlFor="settlement-amount" className="mb-1 block text-sm font-semibold text-ink-secondary">Quanto vai pagar agora?</label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base text-ink-muted font-bold">R$</span>
                  <input
                    id="settlement-amount"
                    type="text"
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                    placeholder="0,00"
                    className="w-full min-h-[52px] pl-11 pr-3 rounded-md bg-surface border border-line-strong text-ink tabular-nums text-xl font-bold focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 focus:outline-none transition-shadow"
                    inputMode="decimal" />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 text-sm tabular-nums text-ink-secondary">
                {([
                  ...(currentTab.people_count > 1 ? [[`Por pessoa (${currentTab.people_count})`, perPersonShare(currentTab.total, currentTab.people_count, remainingDue)] as const] : []),
                  ['1/2', remainingDue / 2],
                  ['1/3', remainingDue / 3],
                ] as const).map(([label, value]) => (
                  <button key={label} type="button" onClick={() => setPaymentAmount(value.toFixed(2))}
                    className="min-h-[44px] px-3 rounded-md bg-surface border border-line hover:bg-surface-muted transition">
                    {label}: {formatBRL(value)}
                  </button>
                ))}
              </div>
            </>
          )}

          {paymentMethod === 'DINHEIRO' && (
            <div className="space-y-2 rounded-xl border border-line p-3 text-base">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="settlement-cash" className="font-semibold text-ink">Cliente entregou</label>
                <input
                  id="settlement-cash"
                  type="text"
                  placeholder="0,00"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  className="w-32 min-h-[44px] px-2.5 rounded-md bg-surface border border-line-strong text-ink tabular-nums text-right focus:ring-1 focus:ring-brand-600 focus:outline-none"
                  inputMode="decimal" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {noteSuggestions.map((note) => (
                  <button key={note} type="button" onClick={() => setCashTendered(note.toFixed(2))} className="min-h-[40px] px-3 rounded-md border border-line text-sm font-semibold tabular-nums hover:bg-surface-muted transition">
                    {formatBRL(note)}
                  </button>
                ))}
              </div>
              {cashGivenNumber > 0 && (
                <div className={`flex justify-between items-center rounded-lg px-3 py-2 font-bold tabular-nums ${cashGivenNumber >= paymentAmountNumber ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                  <span>{cashGivenNumber >= paymentAmountNumber ? 'Troco a devolver' : 'Falta o cliente entregar'}</span>
                  <span className="text-2xl">{formatBRL(cashGivenNumber >= paymentAmountNumber ? cashChange : paymentAmountNumber - cashGivenNumber)}</span>
                </div>
              )}
            </div>
          )}
          {/* Passo 1: receber. Passo 2 (abaixo, só depois de pago): encerrar a conta */}
          <button type="submit" className="btn-primary min-h-[52px] w-full text-base font-bold">
            <Plus className="w-4 h-4" />
            {payMode === 'TOTAL' ? `Receber ${formatBRL(remainingDue)}` : `Receber parte${paymentAmountNumber > 0 ? ` de ${formatBRL(paymentAmountNumber)}` : ''}`}
          </button>
        </form>
      )}

      {payments.length > 0 && (
        <div className="border-t border-line pt-2">
          <p className="mb-1 text-sm font-semibold text-ink-secondary">Pagamentos lançados</p>
          <ul className="max-h-[18vh] divide-y divide-line overflow-y-auto">
            {payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 py-1">
                <div className="min-w-0">
                  <p className="text-base"><span className="font-semibold">{METHOD_LABELS[p.method] ?? p.method}</span> <span className="font-bold tabular-nums">{formatBRL(p.amount)}</span></p>
                  {p.notes && <p className="truncate text-sm text-ink-muted">{p.notes}</p>}
                </div>
                <button onClick={() => void handleRemovePayment(p)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-muted hover:text-rose-700 hover:bg-rose-50 transition" title="Remover este pagamento" type="button" aria-label="Remover este pagamento">
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {isFullyPaid ? (
        <button type="button" onClick={handleFinalizeClosure} className="btn-success mt-auto w-full min-h-[56px] text-[17px] font-bold">
          <CheckCheck className="w-5 h-5" />
          <span>{isLocalTable(table) ? 'Encerrar conta' : 'Encerrar conta e liberar mesa'}</span>
        </button>
      ) : (
        <p className="mt-auto text-center text-sm text-ink-muted">Depois de receber o valor total, aparece o botão para encerrar a conta.</p>
      )}
    </>
  );

  const printButton = (
    <button
      onClick={() => void printBill()}
      disabled={printingBill}
      className="btn-secondary text-xs"
      type="button">
      <Printer className="h-4 w-4" />
      {printingBill ? 'Enviando...' : 'Imprimir conta'}
    </button>
  );

  // Modal de PIX Dinâmico Instantâneo com QR Code & Zap
  const pixModal = (
    <PixPaymentModal
      isOpen={isPixModalOpen}
      onClose={() => setIsPixModalOpen(false)}
      amount={paymentAmountNumber || remainingDue}
      tableNumber={table.number}
      customerName={currentTab.customer_name}
      subtotal={currentTab.subtotal}
      serviceFee={includeServiceFee ? currentTab.service_fee : 0}
      onPaymentConfirmed={(confirmedAmount, txId) => {
        if (!currentShift) return;
        addPaymentAtomic(
          currentShift.id,
          currentTab.id,
          confirmedAmount,
          'PIX',
          currentProfile.id,
          `PIX Dinâmico BACEN TxID: ${txId}`
        );
        setPaymentAmount('');
      }}
    />
  );

  // Salão: só o pagamento, numa coluna estreita ao lado da gaveta que já lista os itens (pedido do dono, 22/11)
  if (variant === 'payment') {
    return (
      <>
        <section className="dialog-panel pay-drawer flex flex-col" aria-label={`Cobrar ${tableShortLabel(table, currentTab?.customer_name)}`} onClick={(e) => e.stopPropagation()}>
          <header className="flex items-center justify-between gap-2 border-b border-line px-4 pb-3 pt-4">
            <div className="min-w-0">
              <h2 className="text-xl font-bold leading-tight text-ink">Cobrar</h2>
              <p className="truncate text-sm text-ink-muted">{tableShortLabel(table, currentTab?.customer_name)}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {printButton}
              <button onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted hover:text-ink" type="button" aria-label="Fechar cobrança" title="Fechar cobrança">
                <X className="h-5 w-5" />
              </button>
            </div>
          </header>
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
            {errorBox}
            {overpaidAlert}
            <div className="rounded-md border border-line bg-surface p-3">{adjustmentsBlock(false)}</div>
            {paymentBody}
          </div>
        </section>
        {pixModal}
      </>
    );
  }

  return (
    <>
      <Dialog label="Fechamento da conta" onClose={onClose}>
        <div className="dialog-panel bg-surface-muted border border-line rounded-2xl w-full max-w-5xl p-4 sm:p-5 shadow-card space-y-4 max-h-[95vh] flex flex-col fade-in zoom-in-95">

          {/* Topo do Checkout */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="flex items-center gap-3">
              <div className="bg-brand-700 w-12 h-12 rounded-2xl text-white flex items-center justify-center font-bold text-xl shadow-card">
                {isLocalTable(table) ? <Store className="h-6 w-6" aria-label="Consumo local" /> : String(table.number).padStart(2, '0')}
              </div>
              <div>
                <h3 className="font-bold text-ink text-lg leading-none flex items-center gap-2 font-sans">
                  <span>Fechamento de conta — {tableShortLabel(table, currentTab?.customer_name)}</span>
                  {inClosing ? <StatusTag kind="bill" className="font-semibold">Em fechamento — {firstName(receiverName)}</StatusTag>
                    : table.status === 'AGUARDANDO_CONTA' && <StatusTag kind="bill" className="font-semibold">{billRequesterName ? `Conta pedida — ${firstName(billRequesterName)}` : 'Conta pedida'}</StatusTag>}
                </h3>
                <p className="text-xs text-ink-muted mt-1 flex items-center gap-2">
                  <span>{currentTab.customer_name}</span>
                  <span>•</span>
                  <span className="flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-ink-muted" />
                    {currentTab.people_count} {currentTab.people_count === 1 ? 'pessoa' : 'pessoas'}
                  </span>
                  <span>•</span>
                  <span>Aberta às {new Date(currentTab.opened_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}{openerName ? ` por ${openerName}` : ''}</span>
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {printButton}
              <button
              onClick={onClose}
              className="p-2 rounded-md text-ink-muted hover:text-ink hover:bg-surface-muted transition"
              type="button" aria-label="Fechar janela">
              <X className="w-5 h-5" />
            </button>
            </div>
          </div>

          {errorBox}

          {/* Grid Principal: Extrato à esquerda / Pagamento à direita */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 flex-1 overflow-y-auto pr-1 custom-scrollbar">

            {/* COLUNA ESQUERDA: Conferência Item a Item (6 colunas) */}
            <div className="md:col-span-6 space-y-3 flex flex-col justify-between bg-surface p-4 rounded-2xl border border-line">
              <h4 className="flex items-center gap-2 border-b border-line pb-2 text-lg font-bold text-ink font-sans">
                <Receipt className="w-5 h-5 text-brand-700" />
                <span className="flex-1">Itens lançados ({items.filter(i => i.status !== 'CANCELLED').length})</span>
                {BRAND.id === 'pontox' ? <button type="button" onClick={() => setIsAddingItem(true)} className="btn-secondary min-h-[40px] px-3 text-sm font-semibold"><Plus className="h-4 w-4" aria-hidden="true" />Adicionar itens</button> : <button type="button" aria-expanded={isAddingItem} onClick={() => { setIsAddingItem(!isAddingItem); setItemSearch(''); }} className="btn-secondary min-h-[40px] px-3 text-sm font-semibold">
                  {isAddingItem ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {isAddingItem ? 'Fechar' : 'Adicionar item'}
                </button>}
              </h4>

              {isAddingItem && BRAND.id !== 'pontox' && (
                <div className="space-y-2 rounded-xl border border-line p-2.5">
                  <label className="relative block">
                    <span className="sr-only">Buscar item do cardápio</span>
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
                    <input type="search" autoFocus value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} placeholder="Buscar no cardápio" className="min-h-[44px] w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-base" />
                  </label>
                  <ul className="max-h-[26vh] divide-y divide-line overflow-y-auto">
                    {menuMatches.length === 0 && <li className="py-3 text-center text-sm text-ink-muted">Nenhum item encontrado.</li>}
                    {menuMatches.map((product) => (
                      <li key={product.id}>
                        <button type="button" onClick={() => (pizzaSizesFor(product, categories, pizzaSizes).length ? setPizzaProduct(product) : extrasFor(product, menuExtras).length ? setChoosingProduct(product) : handleAddItem(product))} aria-label={`Adicionar ${product.name}`} className="flex min-h-[44px] w-full items-center gap-2 px-1 text-left hover:bg-surface-muted">
                          <span className="min-w-0 flex-1 truncate text-base font-medium text-ink">{product.name}</span>
                          <span className="shrink-0 text-base font-semibold tabular-nums text-ink">{formatBRL(product.price)}</span>
                          <Plus className="h-4 w-4 shrink-0 text-brand-700" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {overpaidAlert}

              {/* Lista de Itens */}
              <div className="flex-1 overflow-y-auto max-h-[46vh] divide-y divide-line pr-1">
                {items.length === 0 ? (
                  <div className="py-8 text-center text-base text-ink-muted">Nenhum item consumido.</div>
                ) : (
                  items.map((item) => {
                    const isCancelled = item.status === 'CANCELLED';
                    const author = orderAuthorLabel(orderById.get(item.order_id), staffNames, me);
                    return (
                      <div key={item.id} className={`flex items-center justify-between gap-3 py-2.5 ${isCancelled ? 'text-ink-muted line-through' : 'text-ink'}`}>
                        <div className="min-w-0 flex-1">
                          <p className="text-[17px] font-semibold leading-snug">
                            <span className="font-mono font-bold text-brand-700">{item.quantity}x</span> {item.product_name}
                          </p>
                          {(item.doneness || item.quantity > 1) && (
                            <p className="mt-0.5 text-sm text-ink-muted">
                              {item.doneness && <span className="font-medium text-amber-800">{formatDoneness(item.doneness)}</span>}
                              {item.doneness && item.quantity > 1 && ' · '}
                              {item.quantity > 1 && <span className="tabular-nums">{formatBRL(item.unit_price)} cada</span>}
                            </p>
                          )}
                          {author && <p className="mt-0.5 text-sm text-ink-muted no-underline">Lançado por {author}</p>}
                        </div>
                        <span className="shrink-0 text-[17px] font-bold tabular-nums">{formatBRL(item.unit_price * item.quantity)}</span>
                        {!isCancelled && canEditInSettlement && (
                          <button onClick={() => handleCancelItem(item)} title="Cancelar item (requer motivo)" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-muted hover:text-rose-700 hover:bg-rose-50 transition" type="button" aria-label={`Cancelar ${item.product_name}`}>
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {adjustmentsBlock(true)}
              {BRAND.id === 'pontox' && <CancelOrdersButton table={table} tab={currentTab} onDone={onClose} />}
            </div>

            {/* COLUNA DIREITA: Pagamento */}
            <div className="md:col-span-6 space-y-3 flex flex-col bg-surface p-4 rounded-2xl border border-line">
              <h4 className="flex items-center gap-2 border-b border-line pb-2 text-lg font-bold text-ink font-sans">
                <Coins className="w-5 h-5 text-emerald-700" />
                Pagamento
              </h4>
              {paymentBody}
            </div>

          </div>

        </div>
      {/* Sanduba: a mesma tela do Lançar pedido, somando nesta conta (29/12) */}
      {isAddingItem && BRAND.id === 'pontox' && <Suspense fallback={null}><StaffOrderDialog comanda={{ table, tab: currentTab, items }} onClose={() => setIsAddingItem(false)} /></Suspense>}
      </Dialog>

      {pixModal}
      <WaiterDonenessModal product={choosingProduct} isOpen={!!choosingProduct} onClose={() => setChoosingProduct(null)}
        onConfirm={(doneness, notes, quantity, lines, item) => {
          if (!item) return;
          if (lines?.length) lines.forEach((line) => handleAddItem(item, line.quantity, line.notes ?? notes, line.doneness));
          else handleAddItem(item, quantity, notes, doneness);
        }} />
      {pizzaProduct && <PizzaSheet product={pizzaProduct} onClose={() => setPizzaProduct(null)} onAdd={(pizza, quantity, notes) => { handleAddItem(pizza, quantity, notes); return null; }} />}
    </>
  );
};
