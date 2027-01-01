import { BRAND } from './brand';
import { appStorage } from './storage';

let isReloading = false;

/** Sanduba (29/12, pedido do dono): versão nova entra em segundos. A Sabor da Carne segue no ritmo dela. */
const IS_FAST = BRAND.id === 'pontox';
export const checkEveryMs = (fast: boolean) => (fast ? 3000 : 20000);

/** Último campo em que alguém digitou, enquanto o cursor segue nele ou em outro campo do formulário. */
let typedIn: EventTarget | null = null;
/**
 * Alguém escrevendo neste campo? No modo rápido, cursor parado num campo sem nada digitado não conta: a busca
 * ficava com o cursor depois de usada e segurava a versão nova por 3 minutos.
 */
export function isFieldInUse(el: Element | null, typed: EventTarget | null, fast: boolean): boolean {
  if (!isField(el)) return false;
  return !fast || Boolean((typed as HTMLInputElement | null)?.value);
}
const isField = (el: unknown) => /^(INPUT|TEXTAREA)$/.test((el as Element | null)?.tagName ?? '');

/** Momento ruim para recarregar: janela aberta, digitando, garçom montando pedido ou pedido ainda saindo do aparelho. */
export function isUserInteracting(): boolean {
  if (typeof document === 'undefined') return false;
  // Mesma chave de orderOutbox (sem importar o módulo: o cardápio do cliente também carrega este arquivo)
  if (appStorage.getItem('ponto_pedidos_a_enviar')) return true;
  if (document.querySelector('.waiter-shell #waiter-catalog')) return true;
  // Toque no quadro de pedidos ainda no prazo de desfazer (pendingSteps)
  if (document.documentElement?.hasAttribute?.('data-toque-pendente')) return true;
  // Modal ou gaveta aberta (diálogo na tela)
  const hasModal = Boolean(document.querySelector('dialog[open], [role="dialog"], .dialog-panel'));
  // Usuário digitando em formulário ou observação de pedido
  return hasModal || isFieldInUse(document.activeElement, typedIn, IS_FAST);
}

const MAX_WAIT_MS = 3 * 60000;
/** Pedido sendo anotado no computador (telefone, WhatsApp) demora mais que uma mesa: não perde a tela no meio. */
const MAX_WAIT_ORDER_MS = 30 * 60000;
export const maxWaitMs = () => (document.querySelector('[data-pedido-painel]') ? MAX_WAIT_ORDER_MS : MAX_WAIT_MS);

/** No computador do Sanduba a troca de versão é silenciosa (28/12, pedido do dono); o garçom no celular continua vendo o aviso. */
const isQuiet = () => BRAND.id === 'pontox' && !document.querySelector('.waiter-shell');

/** Aviso no topo. Enquanto espera o garçom terminar, tocar nele atualiza na hora. */
function showUpdateToast(onTap?: () => void) {
  if (typeof document === 'undefined') return;
  document.getElementById('ponto-update-toast')?.remove();
  if (isQuiet()) return;
  const toast = document.createElement('button');
  toast.type = 'button';
  toast.id = 'ponto-update-toast';
  toast.className = 'fixed left-1/2 -translate-x-1/2 z-[9999] whitespace-nowrap px-4 py-3 bg-ink text-white text-sm font-medium rounded-md shadow-floating';
  toast.style.top = 'calc(env(safe-area-inset-top, 0px) + 12px)';
  toast.textContent = onTap ? 'Nova versão pronta. Toque para atualizar' : 'Atualizando o sistema...';
  if (onTap) toast.addEventListener('click', onTap, { once: true });
  document.body.appendChild(toast);
}

const ATTEMPTS_KEY = 'ponto_update_attempts';
/**
 * Quantas vezes este aparelho já recarregou por causa da MESMA versão. O limite é por versão: antes era por tempo,
 * e várias publicações seguidas deixavam o app parado na antiga (23/12).
 */
export function nextAttempt(raw: string | null, target: string): number {
  try {
    const saved = JSON.parse(raw ?? 'null') as { target?: string; count?: number } | null;
    return saved?.target === target ? (saved.count ?? 0) + 1 : 1;
  } catch { return 1; }
}
export const MAX_ATTEMPTS = 2;

/**
 * Telas do cliente (cardápio, QR da mesa, acompanhamento) e do entregador: abrem pelo link, sem instalar o sistema no celular.
 * O aplicativo Entregas do Android abre em /entregador; o index.html já põe o #, e o caminho vale aqui por garantia.
 */
export function isPublicRoute(pathname: string, hash: string): boolean {
  return /^\/(cardapio|entregador)$/.test(pathname.replace(/\/+$/, '')) || /^#\/(cardapio|mesa\/|pedido\/|entregador([/?]|$))/.test(hash);
}

/** Celular de cliente que instalou numa versão antiga: para de baixar o sistema inteiro a cada atualização. */
export function removeServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.getRegistrations().then((list) => list.forEach((registration) => void registration.unregister())).catch(() => {});
}

/** Cliente só olhando o cardápio, com a sacola vazia e nenhuma janela aberta (PublicMenuApp marca): recarregar não perde nada. */
export function markClientIdle(idle: boolean) {
  if (idle) document.documentElement.dataset.clienteLivre = '1';
  else delete document.documentElement.dataset.clienteLivre;
}
export const canRefreshClient = (sinceLoadMs: number, idle: boolean, typing: boolean) => !typing && (idle || sinceLoadMs < 4000);

/**
 * Telas do cliente (27/12): aparelho que também usa o painel abria o cardápio pela cópia guardada, e aba esquecida aberta
 * ficava na versão antiga. Confere ao abrir e ao voltar para a aba; recarrega no máximo 1 vez por versão.
 */
export async function checkClientVersion() {
  if (!import.meta.env.PROD) return;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    const build = res.ok ? ((await res.json()) as { buildTime?: string }).buildTime : null;
    if (!build || build === __APP_BUILD_TIME__ || sessionStorage.getItem('ponto_client_refresh') === build) return;
    // Caixa de marcar também é INPUT, mas ninguém está escrevendo nela
    const typing = isField(document.activeElement) && (document.activeElement as HTMLInputElement).type !== 'checkbox';
    if (!canRefreshClient(performance.now(), document.documentElement.dataset.clienteLivre === '1', typing)) return;
    sessionStorage.setItem('ponto_client_refresh', build);
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((regs ?? []).map((reg) => reg.unregister()));
    window.location.reload();
  } catch { /* sem internet: tenta na próxima volta */ }
}

export function initClientRefresh() {
  if (typeof window === 'undefined' || !import.meta.env.PROD) return;
  removeServiceWorker();
  void checkClientVersion();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkClientVersion(); });
}

/** A página acabou de se atualizar sozinha e ninguém tocou nela ainda: o navegador segura o som até o primeiro toque. */
export function refreshedUntouched(): boolean {
  try { return sessionStorage.getItem('ponto_client_refresh') === __APP_BUILD_TIME__ && !(navigator as unknown as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive; } catch { return false; }
}

export function initAutoUpdate() {
  if (typeof window === 'undefined') return;

  const currentBuildTime = typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '';
  let registrationRef: ServiceWorkerRegistration | undefined;

  const STUCK_MS = 40000;
  /** 4G fraco: enquanto a versão nova ainda está baixando, espera mais antes do plano B. */
  const SLOW_DOWNLOAD_MS = 2 * 60000;
  let checking = false;
  /** Versão nova já vista em /version.json (o service worker não diz qual é). */
  let target = '';

  /**
   * Plano B: a versão nova está no ar há mais de 40 s e a tela continua na antiga (o service worker
   * não conseguiu baixar a versão nova, por exemplo por queda de internet no meio). Apaga o que está
   * guardado e recarrega direto do site. No máximo 1 vez a cada 5 min, para nunca virar recarga sem fim.
   */
  const hardReload = async () => {
    try {
      const last = Number(sessionStorage.getItem('ponto_hard_reload_at') || '0');
      if (Date.now() - last < 5 * 60000) return false;
      sessionStorage.setItem('ponto_hard_reload_at', String(Date.now()));
    } catch {}
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.();
      await Promise.all((regs || []).map((reg) => reg.unregister()));
    } catch {}
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
    } catch {}
    return true;
  };

  /** Versão publicada agora no site, sem usar nada guardado no aparelho. null = sem resposta. */
  const remoteBuild = async (): Promise<string | null> => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' } });
      return res.ok ? ((await res.json()) as { buildTime?: string }).buildTime ?? null : null;
    } catch { return null; }
  };

  /** Recarrega agora ou, com o garçom ocupado, assim que ele terminar (no máximo 3 min; tocar no aviso adianta). */
  const triggerReload = (hard = false) => {
    if (isReloading) return;
    if (!hard) {
      // Já recarregou por esta versão e ela não entrou: não fica piscando; o plano B resolve
      try {
        if (nextAttempt(sessionStorage.getItem(ATTEMPTS_KEY), target) > MAX_ATTEMPTS) return;
      } catch {}
    }
    isReloading = true;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      window.clearInterval(wait);
      showUpdateToast();
      if (hard) {
        void hardReload().then((ok) => {
          if (ok) window.location.reload();
          else { isReloading = false; document.getElementById('ponto-update-toast')?.remove(); }
        });
        return;
      }
      try {
        sessionStorage.setItem(ATTEMPTS_KEY, JSON.stringify({ target, count: nextAttempt(sessionStorage.getItem(ATTEMPTS_KEY), target) }));
      } catch {}
      window.setTimeout(() => window.location.reload(), 300);
    };
    const since = Date.now();
    const wait = window.setInterval(() => { if (!isUserInteracting() || Date.now() - since > maxWaitMs()) go(); }, 1000);
    if (isUserInteracting()) showUpdateToast(go);
    else go();
  };

  // Registro direto: o `registerSW` do vite-plugin-pwa recarrega a página assim que a versão nova ativa, sem
  // esperar o garçom terminar (23/12). O sw.js já assume sozinho (skipWaiting + clientsClaim).
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((r) => { registrationRef = r; }, () => undefined)
      .finally(() => window.setTimeout(() => void checkForUpdates(), 3000));
  }

  // Quando o novo Service Worker assume o controle dos clientes (clientsClaim).
  // Na primeira instalação não há versão antiga para trocar: nada de recarregar a tela.
  if ('serviceWorker' in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; }
      // Pergunta ao site qual é a versão: a tela só recarrega se a que está aberta for mesmo antiga
      void remoteBuild().then((build) => {
        if (build && build === currentBuildTime) return;
        target = build ?? target;
        triggerReload();
      });
    });
  }

  /** Guarda quando esta tela viu a versão nova pela primeira vez; true se já passou do limite sem entrar. */
  const stuckOnOldVersion = (target: string, limitMs: number) => {
    try {
      const raw = sessionStorage.getItem('ponto_update_target');
      const seen = raw ? (JSON.parse(raw) as { build: string; at: number }) : null;
      if (!seen || seen.build !== target) {
        sessionStorage.setItem('ponto_update_target', JSON.stringify({ build: target, at: Date.now() }));
        return false;
      }
      return Date.now() - seen.at > limitMs;
    } catch {
      return false;
    }
  };

  const fetchNewWorker = async () => {
    if (!registrationRef || registrationRef.installing) return;
    try {
      await registrationRef.update();
    } catch {}
  };

  const checkForUpdates = async () => {
    if (!navigator.onLine || isReloading || checking) return;
    checking = true;
    try {
      await compareVersions();
    } finally {
      checking = false;
    }
  };

  const compareVersions = async () => {
    // 1. Notifica o Service Worker para buscar sw.js novo (no modo rápido, só quando há versão nova: ver abaixo)
    if (!IS_FAST) await fetchNewWorker();

    // 2. Compara com a versão publicada (/version.json)
    const build = currentBuildTime ? await remoteBuild() : null;
    if (!build || build === currentBuildTime) return;
    target = build;
    if (IS_FAST) await fetchNewWorker();
    // Com a versão antiga guardada no aparelho, recarregar agora só traria ela de volta (21/12: a tela ficava
    // presa). A troca acontece quando a nova termina de baixar (controllerchange); se não acontecer, plano B.
    if (stuckOnOldVersion(build, registrationRef?.installing ? SLOW_DOWNLOAD_MS : STUCK_MS)) triggerReload(true);
    else if (!registrationRef || !navigator.serviceWorker?.controller) triggerReload();
  };

  // Checa o tempo todo com o app aberto (arquivo minúsculo)
  setInterval(() => void checkForUpdates(), checkEveryMs(IS_FAST));
  document.addEventListener('input', (event) => { typedIn = event.target; }, true);
  document.addEventListener('focusout', (event) => { if (!isField(event.relatedTarget)) typedIn = null; }, true);

  // Checa imediatamente ao desbloquear o celular / voltar para a aba
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForUpdates();
    }
  });

  // Checa ao focar a janela ou reconectar à internet
  window.addEventListener('focus', () => void checkForUpdates());
  window.addEventListener('online', () => void checkForUpdates());
}
