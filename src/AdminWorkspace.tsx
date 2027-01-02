import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Header } from './components/layout/Header';
import { isPendingProduction } from './lib/productionStatus';
import { NavigationTabs } from './components/layout/NavigationTabs';
import { PAGE_TITLES, tabsForRole, type ActiveTab } from './components/layout/navigation';
import { PWAInstallBanner } from './components/pwa/PWAInstallBanner';
import { ShiftOpenModal } from './features/shifts/ShiftOpenModal';
import { NewOrderChime } from './features/delivery/NewOrderChime';
import { PaymentLinkNotices } from './features/orders/PaymentLinkNotices';
import { TopTabs } from './components/layout/TopTabs';
import { OverviewBar } from './components/layout/OverviewBar';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { BrandLoader } from './components/ui/BrandLoader';
import { BRAND } from './lib/brand';
import { useLandscapeDesktop } from './lib/landscapePhone';
import { lazyNamed } from './lib/lazyWithReload';
import { useAuthStore } from './stores/useAuthStore';
import { useDeliveryStore } from './stores/useDeliveryStore';
import { isDineInOrder } from './lib/deliveryStatus';
import { useStockStore } from './stores/useStockStore';
import { useTableStore } from './stores/useTableStore';

const MasterDashboardView = lazyNamed(() => import('./features/admin/MasterDashboardView'), 'MasterDashboardView');
const FinanceView = lazyNamed(() => import('./features/finance/FinanceView'), 'FinanceView');
const FiscalNotesView = lazyNamed(() => import('./features/fiscal/FiscalNotesView'), 'FiscalNotesView');
const CustomersView = lazyNamed(() => import('./features/customers/CustomersView'), 'CustomersView');
const ReportsView = lazyNamed(() => import('./features/reports/ReportsView'), 'ReportsView');
const AuditLogView = lazyNamed(() => import('./features/audit/AuditLogView'), 'AuditLogView');
const CashierModule = lazyNamed(() => import('./features/cashier/CashierModule'), 'CashierModule');
const DigitalMenuQrView = lazyNamed(() => import('./features/delivery/DigitalMenuQrView'), 'DigitalMenuQrView');
const DeliveryManagementView = lazyNamed(() => import('./features/delivery/DeliveryManagementView'), 'DeliveryManagementView');
const KDSModule = lazyNamed(() => import('./features/kds/KDSModule'), 'KDSModule');
const ProductCatalogManageView = lazyNamed(() => import('./features/products/ProductCatalogManageView'), 'ProductCatalogManageView');
const SettingsView = lazyNamed(() => import('./features/settings/SettingsView'), 'SettingsView');
const TeamManagementView = lazyNamed(() => import('./features/team/TeamManagementView'), 'TeamManagementView');
const DailyStockView = lazyNamed(() => import('./features/stock/DailyStockView'), 'DailyStockView');
const WaiterModule = lazyNamed(() => import('./features/waiter/WaiterModule'), 'WaiterModule');
const WhatsAppView = lazyNamed(() => import('./features/whatsapp/WhatsAppView'), 'WhatsAppView');
const StaffOrderDialog = lazyNamed(() => import('./features/orders/StaffOrderDialog'), 'StaffOrderDialog');

const screenLoading = <BrandLoader label="Carregando..." />;

const TAB_HASH_MAP: Record<ActiveTab, string> = {
  master: '#/painel/visao-geral',
  finance: '#/painel/financeiro',
  fiscal: '#/painel/notas-fiscais',
  customers: '#/painel/clientes',
  reports: '#/painel/relatorios',
  waiter: '#/painel/salao',
  tables: '#/painel/mesas',
  kds: '#/painel/producao',
  cashier: '#/painel/caixa',
  delivery: '#/painel/delivery',
  menu: '#/painel/cardapio-digital',
  whatsapp: '#/painel/whatsapp',
  products: '#/painel/produtos',
  stock: '#/painel/estoque',
  audit: '#/painel/auditoria',
  team: '#/painel/equipe',
  settings: '#/painel/configuracoes',
};

const HASH_TO_TAB: Record<string, ActiveTab> = Object.entries(TAB_HASH_MAP).reduce((acc, [tab, hash]) => {
  acc[hash] = tab as ActiveTab;
  return acc;
}, {} as Record<string, ActiveTab>);

/** Pedido aberto pela conversa do WhatsApp: se a tela recarregar no meio (versão nova), ele volta aberto. */
interface WhatsAppOrder { key: number; name?: string; phone?: string }
const OPEN_ORDER = 'ponto_pedido_whatsapp_aberto';
function rememberOpenOrder(order: WhatsAppOrder | null) {
  try {
    if (order) sessionStorage.setItem(OPEN_ORDER, JSON.stringify(order));
    else sessionStorage.removeItem(OPEN_ORDER);
  } catch { /* sem espaço: só não volta sozinho */ }
}
function readOpenOrder(): WhatsAppOrder | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(OPEN_ORDER) ?? 'null') as WhatsAppOrder | null;
    return saved && Date.now() - saved.key < 60 * 60000 ? saved : null;
  } catch { return null; }
}

function getInitialAdminTab(allowedTabs: ActiveTab[]): ActiveTab {
  if (typeof window !== 'undefined') {
    const currentHash = window.location.hash.toLowerCase();
    const tabFromHash = HASH_TO_TAB[currentHash];
    if (tabFromHash && allowedTabs.includes(tabFromHash)) return tabFromHash;

    try {
      const saved = localStorage.getItem('ponto_active_admin_tab') as ActiveTab;
      if (saved && allowedTabs.includes(saved)) return saved;
    } catch {}
  }
  return allowedTabs[0] ?? 'waiter';
}

export function AdminWorkspace() {
  const currentProfile = useAuthStore((s) => s.currentProfile);
  const allowedTabs = useMemo(() => tabsForRole(currentProfile.role), [currentProfile.role]);
  const [requestedTab, setRequestedTab] = useState<ActiveTab>(() => getInitialAdminTab(allowedTabs));
  // Nunca renderiza uma tela fora das permissões do papel atual
  // No programa do PC não existe a tela de Conversas: a aba WhatsApp é o WhatsApp Web
  const activeTab: ActiveTab = allowedTabs.includes(requestedTab) && !(window.pontoDesktop && requestedTab === 'whatsapp') ? requestedTab : (allowedTabs[0] ?? 'waiter');
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showingWhatsApp, setShowingWhatsApp] = useState(false);
  const [whatsAppOrderDraft, setWhatsAppOrderDraft] = useState<WhatsAppOrder | null>(readOpenOrder);
  // Mesmos papéis que o banco aceita em place_staff_order
  const canTakeOrders = ['MASTER', 'GERENTE', 'CAIXA'].includes(currentProfile.role);
  useLandscapeDesktop(BRAND.id === 'pontox');
  const mainRef = useRef<HTMLElement>(null);
  const previousTab = useRef(activeTab);

  // Programa do PC antigo: garante que o WhatsApp Web não fique por cima do sistema ao iniciar. O novo avisa o que está na tela.
  useEffect(() => {
    if (!window.pontoDesktop?.keepsWhatsApp) window.pontoDesktop?.showWhatsApp(false);
    setShowingWhatsApp(false);
    const offVisibility = window.pontoDesktop?.onWhatsAppVisibility?.((visible) => {
      setShowingWhatsApp(visible);
    });
    const offOrder = window.pontoDesktop?.onCreateOrder?.((customer) => {
      setShowingWhatsApp(false);
      const order = { key: Date.now(), name: customer.name, phone: customer.phone };
      rememberOpenOrder(order);
      setWhatsAppOrderDraft(order);
    });
    return () => {
      offVisibility?.();
      offOrder?.();
    };
  }, []);

  const lastSystemTab = useRef<ActiveTab>(activeTab === 'whatsapp' ? (allowedTabs[0] ?? 'waiter') : activeTab);
  if (activeTab !== 'whatsapp') lastSystemTab.current = activeTab;

  const setActiveTab = (tab: ActiveTab) => {
    setRequestedTab(tab);
    try {
      localStorage.setItem('ponto_active_admin_tab', tab);
      const targetHash = TAB_HASH_MAP[tab];
      if (targetHash && window.location.hash !== targetHash) {
        window.history.replaceState(null, '', targetHash);
      }
    } catch {}
  };

  const openFiscalSettings = () => {
    try { localStorage.setItem('ponto.settings.tab', 'fiscal'); } catch {}
    setActiveTab('settings');
  };

  // Se o usuário clicar em Voltar/Avançar no navegador, sincroniza a tela
  useEffect(() => {
    const handleHash = () => {
      const h = window.location.hash.toLowerCase();
      const tab = HASH_TO_TAB[h];
      if (tab && allowedTabs.includes(tab) && tab !== activeTab) {
        setRequestedTab(tab);
      }
    };
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, [activeTab, allowedTabs]);

  // Se o papel do usuário mudar e a tela atual não for permitida, redireciona para a permitida
  useEffect(() => {
    if (!allowedTabs.includes(requestedTab)) {
      setActiveTab(allowedTabs[0] ?? 'waiter');
    }
  }, [allowedTabs, requestedTab]);

  useEffect(() => {
    document.title = `${PAGE_TITLES[activeTab]} | ${BRAND.id === 'pontox' ? BRAND.shortName : 'Ponto'}`;
    if (previousTab.current !== activeTab) {
      window.scrollTo({ top: 0 });
      mainRef.current?.focus({ preventScroll: true });
    }
    previousTab.current = activeTab;
  }, [activeTab]);

  // Só os números do menu: a moldura (e a tela aberta) não redesenha a cada mudança do banco
  const openTablesCount = useTableStore((s) => s.tables.filter((table) => table.status === 'OCUPADA' || table.status === 'AGUARDANDO_CONTA').length);
  const waitingBillCount = useTableStore((s) => s.tables.filter((table) => table.status === 'AGUARDANDO_CONTA').length);
  const pendingProductionCount = useTableStore((s) => s.orderItems.filter(isPendingProduction).length);
  const exhaustedCount = useStockStore((s) => s.dailyPrepStock.filter((stock) => stock.is_exhausted || stock.current_quantity <= 0).length);
  const activeDeliveriesCount = useDeliveryStore((s) => s.deliveryOrders.filter((order) => ['CONFIRMED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY'].includes(order.status) && !isDineInOrder(order)).length);

  // Sanduba (02/01, prévia aprovada pelo dono): na Visão geral do computador há uma barra só e o menu fica no botão de três riscos.
  // Com o WhatsApp Web aberto no programa do PC a barra volta aos 68px, que é onde o programa encaixa o WhatsApp.
  const slimOverview = BRAND.id === 'pontox' && activeTab === 'master';

  return (
    <div className={`app-shell ${slimOverview ? `overview-slim ${showingWhatsApp ? '' : 'overview-slim--low'}` : ''}`}>
      {BRAND.id === 'pontox' && canTakeOrders && <NewOrderChime />}
      {BRAND.id === 'pontox' && canTakeOrders && <PaymentLinkNotices onLaunched={() => { if (allowedTabs.includes('master')) setActiveTab('master'); }} />}
      <a href="#main-content" className="skip-link">Pular para o conteúdo</a>
      <TopTabs
        showingWhatsApp={window.pontoDesktop ? showingWhatsApp : activeTab === 'whatsapp'}
        onSystem={() => {
          setShowingWhatsApp(false);
          setActiveTab(lastSystemTab.current);
        }}
        onWhatsApp={() => {
          if (window.pontoDesktop) {
            setShowingWhatsApp(true);
          } else {
            setActiveTab('whatsapp');
          }
        }}
        onMenu={slimOverview ? () => setIsMobileMenuOpen(true) : undefined}
      >
        {slimOverview && <OverviewBar allowedTabs={allowedTabs} onNavigate={setActiveTab} />}
      </TopTabs>
      <NavigationTabs allowed={allowedTabs} activeTab={activeTab} onChangeTab={setActiveTab} openTablesCount={openTablesCount} exhaustedCount={exhaustedCount} pendingProductionCount={pendingProductionCount} waitingBillCount={waitingBillCount} activeDeliveriesCount={activeDeliveriesCount} isMobileOpen={isMobileMenuOpen} onCloseMobile={() => setIsMobileMenuOpen(false)} />
      <div className="app-workspace flex flex-col">
        <PWAInstallBanner />
        <Header activeTab={activeTab} allowedTabs={allowedTabs} onNavigate={setActiveTab} onOpenShiftClick={() => setIsShiftModalOpen(true)} onMenuClick={() => setIsMobileMenuOpen(true)} isMenuOpen={isMobileMenuOpen} />
        <main id="main-content" ref={mainRef} tabIndex={-1} aria-label={PAGE_TITLES[activeTab]} className="min-w-0 flex-1 pb-8 outline-none">
          {/* key: ao trocar de tela, um erro da tela anterior não fica preso e a transição ocorre suavemente */}
          <div key={activeTab} className="app-fade-in">
            <ErrorBoundary area={activeTab} inline>
            <Suspense fallback={screenLoading}>
            {(activeTab === 'waiter' || activeTab === 'tables') && <WaiterModule onOpenShiftClick={() => setIsShiftModalOpen(true)} />}
            {activeTab === 'kds' && <KDSModule />}
            {activeTab === 'cashier' && <CashierModule />}
            {activeTab === 'delivery' && <DeliveryManagementView />}
            {activeTab === 'menu' && <DigitalMenuQrView />}
            {activeTab === 'whatsapp' && <WhatsAppView onNavigateTab={setActiveTab} />}
            {activeTab === 'products' && <ProductCatalogManageView />}
            {activeTab === 'finance' && <FinanceView />}
            {activeTab === 'fiscal' && <FiscalNotesView onOpenSettings={openFiscalSettings} />}
            {activeTab === 'customers' && <CustomersView />}
            {activeTab === 'reports' && <ReportsView onNavigateTab={setActiveTab} onOpenFiscal={allowedTabs.includes('fiscal') ? () => setActiveTab('fiscal') : undefined} />}
            {activeTab === 'master' && <MasterDashboardView onOpenShiftClick={() => setIsShiftModalOpen(true)} onNavigateTab={setActiveTab} />}
            {activeTab === 'stock' && <DailyStockView onOpenShiftClick={() => setIsShiftModalOpen(true)} />}
            {activeTab === 'audit' && <AuditLogView />}
            {activeTab === 'team' && <TeamManagementView />}
            {activeTab === 'settings' && <SettingsView />}
            </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <ShiftOpenModal isOpen={isShiftModalOpen} onClose={() => setIsShiftModalOpen(false)} />
      {whatsAppOrderDraft && canTakeOrders && (
        <Suspense fallback={null}>
          <StaffOrderDialog
            key={whatsAppOrderDraft.key}
            initialType="DELIVERY"
            initialCustomer={{ name: whatsAppOrderDraft.name, phone: whatsAppOrderDraft.phone }}
            onSent={() => rememberOpenOrder(null)}
            onClose={() => { rememberOpenOrder(null); setWhatsAppOrderDraft(null); }}
          />
        </Suspense>
      )}
    </div>
  );
}

