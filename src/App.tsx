import { Suspense, startTransition, useEffect, useLayoutEffect, useState } from 'react';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { AuthFrameHost, AuthShell } from './features/auth/AuthShell';
import { lazyNamed } from './lib/lazyWithReload';
import { RemoteErrorBanner } from './components/ui/RemoteErrorBanner';
import { ConfirmDialogProvider } from './components/ui/ConfirmDialog';
import { MenuSplash } from './features/delivery/MenuSplash';
import { BrandLoader } from './components/ui/BrandLoader';
import { BRAND } from './lib/brand';
import { useAuthStore } from './stores/useAuthStore';
import { isPublicRoute } from './lib/pwaUpdate';
import { DRIVER_ROUTE, driverKeyFrom, savedDriverKey } from './features/courier/courierInstall';

// Cada tela é baixada só quando abre: o sistema inicia bem mais rápido
const AdminWorkspace = lazyNamed(() => import('./AdminWorkspace'), 'AdminWorkspace');
const LoginScreen = lazyNamed(() => import('./features/auth/LoginScreen'), 'LoginScreen');
const WaiterPortal = lazyNamed(() => import('./features/waiter/WaiterPortal'), 'WaiterPortal');
const PublicMenuPage = lazyNamed(() => import('./features/delivery/PublicMenuPage'), 'PublicMenuPage');
const PublicOrderTrackingPage = lazyNamed(() => import('./features/delivery/PublicOrderTrackingPage'), 'PublicOrderTrackingPage');
const DriverPage = lazyNamed(() => import('./features/courier/DriverPage'), 'DriverPage');
const TableOrderPage = lazyNamed(() => import('./features/delivery/TableOrderPage'), 'TableOrderPage');

const screenLoading = <BrandLoader fullScreen label="Carregando..." />;

// Já baixa a próxima tela enquanto a sessão é conferida (a mesma busca é aproveitada quando ela abre)
if (BRAND.id === 'pontox' && !isPublicRoute(window.location.pathname, window.location.hash) && !import.meta.env.VITEST) {
  let logged = false;
  try { logged = Object.keys(window.localStorage).some((key) => /^sb-.*-auth-token/.test(key)); } catch { /* sem armazenamento */ }
  void (window.location.hash === '#/garcom' ? import('./features/waiter/WaiterPortal') : logged ? import('./AdminWorkspace') : import('./features/auth/LoginScreen')).catch(() => undefined);
}

declare global {
  interface Window {
    pontoDesktop?: {
      showWhatsApp: (visible: boolean) => void;
      /** Programa 1.0.6+: o WhatsApp continua na tela quando o sistema se atualiza sozinho. */
      keepsWhatsApp?: boolean;
      onCreateOrder?: (callback: (payload: { name?: string; phone?: string }) => void) => () => void;
      onWhatsAppVisibility?: (callback: (visible: boolean) => void) => () => void;
    };
  }
}

export function App() {
  useRealtimeSync();
  const [hash, setHash] = useState(() => window.location.hash);
  const { currentProfile, isAuthenticated, isInitializing, initialize } = useAuthStore();
  useEffect(() => {
    void initialize();
  }, [initialize]);
  useEffect(() => {
    // Transição: a tela atual fica até a próxima estar pronta, sem piscar a tela de carregamento no meio
    const change = () => startTransition(() => setHash(window.location.hash));
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  // Na entrada, as duas abas (Proprietário e Garçom) já ficam baixadas: trocar é na hora
  const atLogin = !isInitializing && !isAuthenticated && !isPublicRoute(window.location.pathname, hash);
  useEffect(() => {
    if (!atLogin) return;
    const timer = window.setTimeout(() => {
      void Promise.all([import('./features/auth/LoginScreen'), import('./features/waiter/WaiterPortal')]).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [atLogin]);

  // Sabor da Carne: entrada, painel e app do garçom com as cores, a letra e os componentes do Sanduba (27/12, pedido do dono);
  // logo e funções são as dela. Fica no <html> porque as janelas são desenhadas fora da tela. As telas do cliente não mudam.
  const teamScreen = !isPublicRoute(window.location.pathname, hash);
  useLayoutEffect(() => {
    if (BRAND.id === 'pontox' || !teamScreen) return;
    const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const before = bar?.content;
    document.documentElement.dataset.tela = 'grafite';
    if (bar) bar.content = '#141414';
    return () => { delete document.documentElement.dataset.tela; if (bar && before) bar.content = before; };
  }, [teamScreen]);

  // Cardápio digital público: não depende de login nem da sessão da equipe
  // Endereço oficial: /cardapio (o antigo #/cardapio continua funcionando)
  const onMenuPath = window.location.pathname.replace(/\/+$/, '') === '/cardapio';
  if (hash.startsWith('#/cardapio') || (onMenuPath && !hash.startsWith('#/pedido/'))) {
    return <Suspense fallback={<MenuSplash />}><PublicMenuPage /></Suspense>;
  }
  // Pedido do cliente pelo QR Code da mesa
  if (hash.startsWith('#/mesa/')) {
    return <Suspense fallback={screenLoading}><TableOrderPage token={hash.slice('#/mesa/'.length).split(/[?/]/)[0] ?? ''} /></Suspense>;
  }
  // Acompanhamento do pedido: link enviado na mensagem de WhatsApp
  if (hash.startsWith('#/pedido/')) {
    return <Suspense fallback={screenLoading}><PublicOrderTrackingPage orderId={hash.slice('#/pedido/'.length).split(/[?/]/)[0] ?? ''} /></Suspense>;
  }
  // Motoboy do Sanduba: link da loja, sem login (a chave vale como senha)
  if (BRAND.id === 'pontox' && DRIVER_ROUTE.test(hash)) {
    return <Suspense fallback={screenLoading}><DriverPage token={driverKeyFrom(hash, savedDriverKey())} test={/[?&]teste=1\b/.test(hash)} /></Suspense>;
  }

  if (isInitializing) {
    if (BRAND.id === 'pontox') {
      return screenLoading;
    }
    // Mesma moldura do login: a tela não "pisca" trocando de layout enquanto a sessão carrega
    return <AuthShell><p className="py-10 text-center text-sm text-ink-muted" role="status">Verificando sessão...</p></AuthShell>;
  }

  let screen;
  if (hash === '#/garcom' || (isAuthenticated && currentProfile.role === 'GARCOM')) screen = <WaiterPortal />;
  else if (!isAuthenticated) screen = <LoginScreen />;
  else screen = <AdminWorkspace />;

  return (
    <ConfirmDialogProvider>
      <AuthFrameHost><Suspense fallback={screenLoading}>{screen}</Suspense></AuthFrameHost>
      <RemoteErrorBanner />
    </ConfirmDialogProvider>
  );
}

export default App;
