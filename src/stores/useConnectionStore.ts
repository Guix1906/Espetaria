import { create } from 'zustand';

/**
 * Conversa com o servidor (12/12): o PC da loja perdeu a internet às 22:28 e a tela ficou sem as mesas,
 * sem nenhum aviso. Aqui fica quando o servidor respondeu pela última vez e desde quando ele não responde.
 */
interface ConnectionState {
  /** Primeira falha seguida (ms); null = a última conversa com o servidor deu certo */
  failingSince: number | null;
  lastOkAt: number | null;
  /** As mesas de verdade já chegaram do servidor neste aparelho */
  tablesLoaded: boolean;
  markOk: () => void;
  markFail: () => void;
  markTablesLoaded: () => void;
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  failingSince: null,
  lastOkAt: null,
  tablesLoaded: false,
  markOk: () => set({ failingSince: null, lastOkAt: Date.now() }),
  markFail: () => { if (get().failingSince === null) set({ failingSince: Date.now() }); },
  markTablesLoaded: () => { if (!get().tablesLoaded) set({ tablesLoaded: true }); },
}));

/** Uma falha solta (Wi-Fi piscou) não assusta: o aviso só sobe depois de alguns segundos sem resposta. */
export const CONNECTION_GRACE_MS = 8000;

export type ConnectionProblem = 'offline' | 'server' | null;

/** Pura (testada): o aparelho está sem internet, ou o servidor parou de responder há tempo suficiente. */
export function connectionProblem(failingSince: number | null, now: number, online: boolean): ConnectionProblem {
  if (!online) return 'offline';
  if (failingSince !== null && now - failingSince >= CONNECTION_GRACE_MS) return 'server';
  return null;
}
