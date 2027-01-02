import { RefreshCw, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isSupabaseConfigured } from '../../lib/supabase';
import { syncService } from '../../lib/syncService';
import { connectionProblem, useConnectionStore, type ConnectionProblem } from '../../stores/useConnectionStore';

/** Sem internet no aparelho, ou o servidor parou de responder (PC da loja, 11/12 às 22:28). */
export function useConnectionProblem(): { problem: ConnectionProblem; since: number | null } {
  const failingSince = useConnectionStore((s) => s.failingSince);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const update = () => { setOnline(navigator.onLine); setNow(Date.now()); };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  // Enquanto houver falha, confere a cada 2 s se já passou o tempo de tolerância
  useEffect(() => {
    if (failingSince === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, [failingSince]);

  if (!isSupabaseConfigured) return { problem: null, since: null };
  return { problem: connectionProblem(failingSince, now, online), since: failingSince };
}

const hourOf = (ms: number) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(ms));

/** O mesmo aviso dentro da barra preta (Visão geral do Sanduba). O toque tenta de novo. */
export function ConnectionAlertPill() {
  const { problem } = useConnectionProblem();
  const [retrying, setRetrying] = useState(false);
  if (!problem) return null;
  const retry = async () => {
    setRetrying(true);
    try { await syncService.hydrateAll(); } finally { setRetrying(false); }
  };
  return (
    <button type="button" role="alert" onClick={() => void retry()} disabled={retrying} title="Os pedidos desta tela podem estar desatualizados. Tudo volta sozinho quando a conexão voltar. Toque para tentar agora."
      className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md bg-rose-600 px-2.5 text-sm font-bold text-white hover:bg-rose-700">
      <WifiOff className="h-4 w-4" aria-hidden="true" />{retrying ? 'Tentando…' : problem === 'offline' ? 'Sem internet' : 'Sem conexão'}
    </button>
  );
}

/** Faixa vermelha no topo: a tela pode estar mostrando dados velhos ou faltando. */
export function ConnectionBanner({ className = '' }: { className?: string }) {
  const { problem, since } = useConnectionProblem();
  const [retrying, setRetrying] = useState(false);
  if (!problem) return null;

  const retry = async () => {
    setRetrying(true);
    try { await syncService.hydrateAll(); } finally { setRetrying(false); }
  };

  return (
    <div role="alert" className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-2 bg-rose-700 px-4 py-2.5 text-center text-sm text-white ${className}`}>
      <WifiOff className="h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="min-w-0">
        <strong className="font-semibold">
          {problem === 'offline' ? 'Sem internet neste aparelho.' : `Sem conexão com o servidor${since ? ` desde ${hourOf(since)}` : ''}.`}
        </strong>{' '}
        As mesas e os pedidos desta tela podem estar desatualizados ou faltando. Confira a internet da loja: tudo volta sozinho quando a conexão voltar.
      </p>
      {problem === 'server' && (
        <button type="button" onClick={() => void retry()} disabled={retrying} className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md bg-white/15 px-3 font-semibold hover:bg-white/25 disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} aria-hidden="true" />
          {retrying ? 'Tentando…' : 'Tentar de novo'}
        </button>
      )}
    </div>
  );
}
