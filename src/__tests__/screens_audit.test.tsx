import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MasterDashboardView } from '../features/admin/MasterDashboardView';
import { WaiterModule } from '../features/waiter/WaiterModule';
import { KDSModule } from '../features/kds/KDSModule';
import { GrillKDSView } from '../features/kds/GrillKDSView';
import { KitchenKDSView } from '../features/kds/KitchenKDSView';
import { CashierModule } from '../features/cashier/CashierModule';
import { DeliveryManagementView } from '../features/delivery/DeliveryManagementView';
import { ProductCatalogManageView } from '../features/products/ProductCatalogManageView';
import { DailyStockView } from '../features/stock/DailyStockView';
import { AuditLogView } from '../features/audit/AuditLogView';
import { SettingsView } from '../features/settings/SettingsView';
import { ShiftOpenModal } from '../features/shifts/ShiftOpenModal';
import { ShiftCloseModal } from '../features/admin/ShiftCloseModal';
import { ShiftAlertsButton } from '../features/admin/ShiftAlerts';
import { ShiftNowReport } from '../features/reports/ShiftNowReport';
import { TableSettlementModal } from '../features/cashier/TableSettlementModal';
import { WaiterViewTab } from '../features/waiter/WaiterViewTab';
import { WaiterOrderPad } from '../features/waiter/WaiterOrderPad';
import { PixPaymentModal } from '../features/pix/PixPaymentModal';
import { ProductFormModal } from '../features/products/ProductFormModal';
import { ReceiptModal } from '../features/cashier/ReceiptModal';
import { FeedbackProvider } from '../components/ui/FeedbackProvider';
import { useShiftStore } from '../stores/useShiftStore';
import { useStockStore } from '../stores/useStockStore';
import { useTableStore } from '../stores/useTableStore';
import { useDeliveryStore } from '../stores/useDeliveryStore';
import { usePrintStore } from '../stores/usePrintStore';
import { useAuthStore } from '../stores/useAuthStore';
import { INITIAL_PRODUCTS, INITIAL_TABLES } from '../lib/mockData';

// Mock Web Audio Context
class MockAudioContext {
  currentTime = 0;
  state = 'running';
  resume = vi.fn().mockResolvedValue(undefined);
  createOscillator = vi.fn().mockReturnValue({
    type: 'sine',
    frequency: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  });
  createGain = vi.fn().mockReturnValue({
    gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
  });
  destination = {};
}
vi.stubGlobal('AudioContext', MockAudioContext);

// Override React.useSyncExternalStore to evaluate getSnapshot() in Node/SSR
(React as any).useSyncExternalStore = (_subscribe: any, getSnapshot: () => any) => getSnapshot();

function renderWithFeedback(component: React.ReactElement): string {
  return renderToStaticMarkup(
    <FeedbackProvider>
      {component}
    </FeedbackProvider>
  );
}

describe('Auditoria Completa de Todas as Telas e Módulos do Sistema', () => {
  const syncStores = () => {
    const stores = [useShiftStore, useTableStore, useStockStore, useDeliveryStore, usePrintStore, useAuthStore];
    stores.forEach((s) => {
      (s as any).getInitialState = () => s.getState();
    });
  };

  beforeEach(() => {
    useShiftStore.setState({ currentShift: null, shiftsHistory: [] });
    useTableStore.setState({
      tables: INITIAL_TABLES,
      tabs: [],
      orders: [],
      orderItems: [],
      payments: [],
    });
    useStockStore.setState({
      products: INITIAL_PRODUCTS,
      dailyPrepStock: [],
      stockMovements: [],
    });
    useDeliveryStore.setState({
      deliveryOrders: [],
      cart: [],
      activeTrackingOrder: null,
    });
    usePrintStore.setState({ jobs: [] });
    useAuthStore.setState({
      currentProfile: {
        id: 'usr-master',
        name: 'Administrador Master',
        email: 'master@sabordacarne.com.br',
        role: 'MASTER',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
    syncStores();
  });

  describe('1. Telas Principais da Aplicação (Sem Turno Aberto)', () => {
    it('1.1 MasterDashboardView (Visão Geral) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<MasterDashboardView />);
      expect(html).toContain('Visão geral');
      // Só as 3 colunas (pedido do dono, 27/12)
      expect([...html.matchAll(/<section aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual(['Em produção', 'Prontos para entrega', 'Mesas']);
      expect(html).not.toContain('Faturamento do turno');
      expect(html).not.toContain('Mise en place');
      expect(html).toContain('Abra o turno para lançar');
    });

    it('1.2 WaiterModule (Atendimento) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<WaiterModule />);
      expect(html).toContain('Salão');
      expect(html).toContain('O turno está fechado');
      expect(html).toContain('Mesa 01');
    });

    it('1.4 KDSModule (Produção Geral) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<KDSModule />);
      expect(html).toContain('Setor de produção');
      expect(html).toContain('Churrasqueira');
      expect(html).toContain('Cozinha e cubas');
      expect(html).not.toContain('Bar e bebidas');
    });

    it('1.5 GrillKDSView (Produção Churrasqueira) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<GrillKDSView />);
      expect(html).toContain('Churrasqueira');
      expect(html).toContain('Nada na brasa agora');
      expect(html).toContain('Marcar espeto esgotado');
    });

    it('1.6 KitchenKDSView (Produção Cozinha) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<KitchenKDSView />);
      expect(html).toContain('Cozinha');
      expect(html).toContain('impressora da cozinha');
      expect(html).toContain('Estoque das cubas');
    });

    it('1.8 CashierModule (Caixa) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<CashierModule />);
      expect(html).toContain('Caixa');
      expect(html).toContain('Dinheiro');
      expect(html).toContain('PIX');
    });

    it('1.9 DeliveryManagementView (Gestão Delivery) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<DeliveryManagementView />);
      expect(html).toContain('Delivery');
      expect(html).toContain('Em produção');
      expect(html).toContain('Em entrega');
      expect(html).not.toContain('Em rota de entrega');
    });

    it('1.11 ProductCatalogManageView (Cadastro de Produtos) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<ProductCatalogManageView />);
      expect(html).toContain('Cadastro de produtos');
      expect(html).toContain('Novo produto');
    });

    it('1.12 DailyStockView (Estoque Diário) deve abrir e renderizar mensagem para abrir turno', () => {
      const html = renderWithFeedback(<DailyStockView onOpenShiftClick={vi.fn()} />);
      expect(html).toContain('Estoque diário');
      expect(html).toContain('Turno fechado');
    });

    it('1.13 AuditLogView (Auditoria) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<AuditLogView />);
      expect(html).toContain('Auditoria');
    });

    it('1.14 SettingsView (Configurações) deve abrir e renderizar sem erros', () => {
      const html = renderWithFeedback(<SettingsView />);
      expect(html).toContain('Configurações');
      // Abas agrupadas: os 4 assuntos sempre visíveis; abre em "Loja"
      expect(html).toContain('Pagamentos');
      expect(html).toContain('Delivery');
      expect(html).toContain('Impressão');
      expect(html).toContain('Dados da loja');
    });
  });

  describe('2. Telas Principais da Aplicação (Com Turno Aberto e Dados Ativos)', () => {
    beforeEach(() => {
      // Abre turno com estoque
      const shift = useShiftStore.getState().openShift(
        'Turno Auditoria',
        '',
        100.0,
        [{ productId: INITIAL_PRODUCTS[0]!.id, quantity: 20 }],
        'usr-master'
      );

      // Abre comanda
      const tableId = INITIAL_TABLES[0]!.id;
      const tab = useTableStore.getState().openTab(
        tableId,
        'Cliente Teste',
        2,
        'Sem cebola',
        'usr-master',
        shift.id
      );

      // Adiciona pedido
      useTableStore.getState().addOrderAtomic(
        shift.id,
        tab.id,
        [{ productId: INITIAL_PRODUCTS[0]!.id, quantity: 2 }],
        'usr-master'
      );

      syncStores();
    });

    it('2.1 MasterDashboardView com dados ativos lista a operação e não mostra dinheiro', () => {
      const html = renderWithFeedback(<MasterDashboardView />);
      // Turno aberto: as ações do novo cabeçalho aparecem (o nome do turno foi para "Aberto desde HH:MM" no topo)
      expect(html).toContain('Pausar delivery');
      expect(html).toContain('Fechar turno');
      expect(html).toContain('Cliente Teste');
      expect(html).toContain('Mesa 01');
      expect(html).toContain('Pronto para servir');
      expect(html).not.toContain('Precisa de você agora');
      expect(html).not.toContain('Espetos do turno');
      expect(html).not.toContain('Mais pedidos no turno');
      expect(html).not.toContain('Movimentações do turno');
      expect(html).not.toContain('R$');
    });

    it('2.1a O que saiu da Visão geral continua em Estoque, Relatórios e no botão Avisos', () => {
      const stock = renderWithFeedback(<DailyStockView onOpenShiftClick={vi.fn()} />);
      expect(stock).toContain('Espetos do turno');
      expect(stock).toContain('Bloquear Espeto de Picanha Grill');
      const report = renderWithFeedback(<ShiftNowReport onNavigateTab={vi.fn()} />);
      for (const text of ['Mesas abertas', 'Produção agora', 'Prontos para servir', 'Delivery e retirada', 'Mais pedidos no turno', 'Financeiro']) expect(report).toContain(text);
      expect(report).not.toContain('R$');
      useTableStore.setState((s) => ({ tables: s.tables.map((t) => (t.number === 1 ? { ...t, status: 'AGUARDANDO_CONTA' as const } : t)) }));
      syncStores();
      expect(renderWithFeedback(<ShiftAlertsButton onNavigate={vi.fn()} />)).toContain('Avisos: 1 precisa de você');
    });

    it('2.1b Lançar pedido do garçom mostra a foto do produto', () => {
      const [first, ...rest] = useStockStore.getState().products;
      useStockStore.setState({ products: [{ ...first!, image_url: 'https://exemplo.test/picanha.jpg' }, ...rest] });
      const html = renderWithFeedback(<WaiterOrderPad table={INITIAL_TABLES[0]!} onBackToTables={vi.fn()} />);
      expect(html).toContain('https://exemplo.test/picanha.jpg');
    });

    it('2.2 WaiterModule com turno aberto permite atendimento livre', () => {
      const html = renderWithFeedback(<WaiterModule />);
      expect(html).not.toContain('O turno está fechado');
      expect(html).toContain('Mesa 01');
    });

    it('2.3 DailyStockView com turno aberto exibe tabela de mise en place', () => {
      const html = renderWithFeedback(<DailyStockView onOpenShiftClick={vi.fn()} />);
      expect(html).toContain('Estoque diário');
      expect(html).toContain('Espeto de Picanha Grill');
      expect(html).toContain('Restante');
      expect(html).toContain('Esgotar');
    });
  });

  describe('3. Modais e Gavetas da Aplicação', () => {
    it('3.1 ShiftOpenModal abre e renderiza campos de abertura', () => {
      const html = renderWithFeedback(<ShiftOpenModal isOpen={true} onClose={vi.fn()} />);
      expect(html).toContain('Abrir turno');
      expect(html).toContain('Fundo de troco');
    });

    it('3.2 ShiftCloseModal abre e renderiza campos de fechamento', () => {
      useShiftStore.setState({
        currentShift: {
          id: 'shift-1',
          name: 'Turno 1',
          date: '2026-09-15',
          status: 'ABERTO',
          opened_by: 'usr-1',
          closed_by: null,
          opened_at: new Date().toISOString(),
          closed_at: null,
          initial_notes: null,
          closing_notes: null,
          cash_drawer_start: 100,
          cash_drawer_end: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          updated_by: null,
          version: 1,
        }
      });
      syncStores();
      const html = renderWithFeedback(<ShiftCloseModal isOpen={true} onClose={vi.fn()} />);
      expect(html).toContain('Fechamento do turno');
    });

    it('3.3 TableSettlementModal abre para liquidação da comanda', () => {
      const table = INITIAL_TABLES[0]!;
      const tab = {
        id: 'tab-1',
        shift_id: 'shift-1',
        table_id: table.id,
        customer_name: 'Roberto',
        people_count: 2,
        status: 'OPEN' as const,
        opened_by: 'usr-1',
        closed_by: null,
        subtotal: 50,
        service_fee: 5,
        discount: 0,
        total: 55,
        notes: null,
        opened_at: new Date().toISOString(),
        closed_at: null,
        updated_at: new Date().toISOString(),
        updated_by: 'usr-1',
        version: 1,
      };
      useTableStore.setState({ tabs: [tab] });
      syncStores();
      const html = renderWithFeedback(
        <TableSettlementModal
          table={table}
          isOpen={true}
          onClose={vi.fn()}
        />
      );
      expect(html).toContain('Fechamento de conta');
      expect(html).toContain('aparece o botão para encerrar a conta');
      expect(html).toContain('Total da conta');
      expect(html).toContain('Imprimir conta');

      // Garçom: depois de "Pediu a conta", aparece o botão para reimprimir
      const waiting = { ...table, status: 'AGUARDANDO_CONTA' as const };
      const waiterHtml = renderWithFeedback(<WaiterViewTab table={waiting} isOpen={true} onClose={vi.fn()} onRequestBill={vi.fn()} />);
      expect(waiterHtml).toContain('Imprimir conta de novo');
      const openHtml = renderWithFeedback(<WaiterViewTab table={table} isOpen={true} onClose={vi.fn()} onRequestBill={vi.fn()} />);
      expect(openHtml).not.toContain('Imprimir conta de novo');
    });

    it('3.4 PixPaymentModal abre e exibe QR Code e Chave PIX', () => {
      const html = renderWithFeedback(
        <PixPaymentModal
          isOpen={true}
          amount={45.0}
          onClose={vi.fn()}
          onPaymentConfirmed={vi.fn()}
        />
      );
      expect(html).toContain('Pagamento por PIX');
      expect(html).toContain('45,00');
    });

    it('3.6 ProductFormModal abre em modo de criação de produto', () => {
      const html = renderWithFeedback(
        <ProductFormModal
          isOpen={true}
          productToEdit={null}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      );
      expect(html).toContain('Novo produto');
      expect(html).toContain('Nome do produto');
    });

    it('3.7 ReceiptModal abre e exibe comprovante formatado', () => {
      const tab = {
        id: 'tab-1',
        shift_id: 'shift-1',
        table_id: INITIAL_TABLES[0]!.id,
        customer_name: 'Roberto',
        people_count: 2,
        status: 'CLOSED' as const,
        opened_by: 'usr-1',
        closed_by: 'usr-1',
        subtotal: 50,
        service_fee: 5,
        discount: 0,
        total: 55,
        notes: null,
        opened_at: new Date().toISOString(),
        closed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        updated_by: 'usr-1',
        version: 1,
      };
      const html = renderWithFeedback(
        <ReceiptModal
          tab={tab}
          isOpen={true}
          onClose={vi.fn()}
        />
      );
      expect(html).toContain('Conta encerrada');
      expect(html).toContain('CUPOM NÃO FISCAL');
      // Nome da loja vem das configurações (não fixo no cupom)
      expect(html).toContain('Espetaria Sabor da Carne');
      expect(html).not.toContain('Av. Principal dos Espetos');
    });
  });
});
