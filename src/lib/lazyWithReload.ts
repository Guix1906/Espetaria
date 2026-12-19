import { lazy, type ComponentType } from 'react';

const FLAG = 'ponto_chunk_reload_at';
const CHUNK_RETRY_DELAYS_MS = [350, 900];

/** Erro típico de quando o app aberto é de uma versão anterior ou falha transitória ao buscar módulo. */
export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|error loading dynamically/i.test(msg);
}

/** Limpa Service Worker e Cache Storage antigos e recarrega a página de forma limpa. */
export async function hardReloadPage(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
    }
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key).catch(() => false)));
    }
  } catch { /* fallback abaixo */ }
  try {
    const next = new URL(window.location.href);
    next.searchParams.set('_v', String(Date.now()));
    window.location.replace(next.toString());
    return;
  } catch { /* fallback abaixo */ }
  window.location.reload();
}

/** Recarrega a página uma vez (no máximo a cada 30 s) para pegar a versão nova. */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(FLAG) || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(FLAG, String(Date.now()));
  } catch { /* sem sessionStorage: recarrega mesmo assim */ }
  void hardReloadPage();
  return true;
}

/** Tenta carregar o módulo com retries curtos antes de desistir em falhas transitórias de chunk/SW. */
export async function loadWithChunkRetry<T>(
  load: () => Promise<T>,
  delaysMs: number[] = CHUNK_RETRY_DELAYS_MS,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      return await load();
    } catch (error) {
      lastError = error;
      if (!isChunkLoadError(error) || attempt === delaysMs.length) break;
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
    }
  }
  throw lastError;
}

/** lazyWithReload para telas com export nomeado: lazyNamed(() => import('./Tela'), 'Tela'). */
export function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return lazyWithReload(() => load().then((module) => ({ default: module[name] as ComponentType<any> }))) as unknown as M[K];
}

/** lazy() que faz retry em falhas transitórias e recarrega o app se o arquivo mudou após publicação. */
export function lazyWithReload<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => loadWithChunkRetry(load).catch((error: unknown) => {
    if (isChunkLoadError(error) && reloadForNewVersion()) return new Promise<{ default: T }>(() => {});
    throw error;
  }));
}
