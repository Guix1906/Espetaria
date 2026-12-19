import { BRAND } from './lib/brand';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
document.documentElement.dataset.brand = BRAND.id;
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { FeedbackProvider } from './components/ui/FeedbackProvider';
import { initAutoUpdate, isPublicRoute, removeServiceWorker } from './lib/pwaUpdate';
import './index.css';

// Volta da página de pagamento do Mercado Pago (/?pedido=<id>&...): abre o acompanhamento do pedido
const paidOrder = /[?&]pedido=([0-9a-f-]{36})(?:[&?]|$)/i.exec(window.location.search)?.[1];
if (paidOrder) window.history.replaceState(null, '', `/#/pedido/${paidOrder}`);

// Sistema de auto-atualização instantânea para garçons e salão (cliente só abre a tela pelo link)
if (isPublicRoute(window.location.pathname, window.location.hash)) removeServiceWorker();
else initAutoUpdate();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary area="app">
      <FeedbackProvider>
        <App />
      </FeedbackProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
