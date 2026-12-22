import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { fetchAll, periodBounds } from '../../lib/financeData';

// ============================================================================
// Notas fiscais (NFC-e) pela Notaas. O servidor (Edge Function `nota-fiscal`) lê a venda no banco,
// monta a nota e guarda o resultado em `fiscal_notes`; a tela só pede e mostra.
// ============================================================================

export type NoteStatus = 'sending' | 'queued' | 'processing' | 'issued' | 'error' | 'cancelled';
export interface FiscalNote {
  id: string;
  sale_key: string;
  status: NoteStatus;
  /** 1 = valendo, 2 = teste (homologação). */
  environment: 1 | 2 | null;
  total: number;
  number: number | null;
  series: number | null;
  access_key: string | null;
  error: string | null;
  issued_at: string | null;
  cancel_requested_at: string | null;
  cancelled_at: string | null;
  created_at: string;
}

export interface TaxCategory { id: string; name: string; ncm: string; cfop: string; csosn: string; origin: string }
export interface FiscalConfig {
  mode: 'TEST' | 'PRODUCTION';
  taxReviewed: boolean;
  series: string;
  deliveryWithoutCpf: 'BLOCK' | 'PRESENCIAL';
  categories: TaxCategory[];
  productCategoryMap: Record<string, string>;
}

const NOTE_COLUMNS = 'id, sale_key, status, environment, total, number, series, access_key, error, issued_at, cancel_requested_at, cancelled_at, created_at';

/** A nota ainda está a caminho da SEFAZ. */
export const isPending = (n?: FiscalNote | null) => !!n && (['sending', 'queued', 'processing'].includes(n.status) || (n.status === 'issued' && !!n.cancel_requested_at));
/** Nota de verdade já autorizada: a venda não pode ter outra. */
export const hasRealNote = (n?: FiscalNote | null) => n?.status === 'issued' && n.environment !== 2;
/** Pode pedir (ou repetir) a emissão? Nota de teste não impede a verdadeira; "enviando" pode ser repetida. */
export const canIssue = (n?: FiscalNote | null) => !n || ['error', 'cancelled', 'sending'].includes(n.status) || (n.status === 'issued' && n.environment === 2 && !n.cancel_requested_at);

export function noteLabel(n?: FiscalNote | null): string {
  if (!n) return 'Não emitida';
  if (n.status === 'issued' && n.cancel_requested_at) return 'Cancelando nota';
  const test = n.environment === 2 ? ' (teste)' : '';
  if (n.status === 'issued') return `Nota ${n.number ?? 'emitida'}${test}`;
  if (n.status === 'cancelled') return `Nota cancelada${test}`;
  if (n.status === 'error') return 'Nota recusada';
  return n.status === 'sending' && n.error ? 'Sem confirmação' : 'Enviando nota';
}

/** A nota que vale para cada venda: a verdadeira ganha; senão, a mais recente. */
export function currentNotes(notes: FiscalNote[]): Map<string, FiscalNote> {
  const out = new Map<string, FiscalNote>();
  for (const n of [...notes].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    if (!hasRealNote(out.get(n.sale_key))) out.set(n.sale_key, n);
  }
  return out;
}

// Demonstração: notas de mentira, só na memória
const demoNotes: FiscalNote[] = [];
const demoConfig: { value: FiscalConfig | null } = { value: null };

/** Notas das vendas do período (a nota nasce sempre depois da venda). */
export async function loadFiscalNotes(from: string, to: string): Promise<FiscalNote[]> {
  if (!isSupabaseConfigured) return [...demoNotes];
  const { start } = periodBounds(from, to);
  return fetchAll<FiscalNote>((a, b) => supabase.from('fiscal_notes').select(NOTE_COLUMNS).gte('created_at', start).order('id').range(a, b) as unknown as PromiseLike<{ data: FiscalNote[] | null; error: { message: string } | null }>);
}

export async function loadFiscalConfig(): Promise<Partial<FiscalConfig> | null> {
  if (!isSupabaseConfigured) return demoConfig.value;
  const { data, error } = await supabase.from('fiscal_config').select('config').maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.config as Partial<FiscalConfig>) ?? null;
}

export async function saveFiscalConfig(config: FiscalConfig): Promise<void> {
  if (!isSupabaseConfigured) { demoConfig.value = config; return; }
  const { error } = await supabase.rpc('save_fiscal_config', { p_config: config });
  if (error) throw new Error(error.message);
}

export class FiscalError extends Error { constructor(message: string, public retryAfter = 0) { super(message); } }

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('nota-fiscal', { body });
  if (!error) return data as T;
  const context = (error as { context?: Response }).context;
  const payload = context && typeof context.json === 'function' ? await context.json().catch(() => null) : null;
  throw new FiscalError(payload?.error ?? 'Sem conexão com o servidor. Tente de novo.', Number(payload?.retry_after) || 0);
}

export interface IssuerStatus { configured?: boolean; valid?: boolean | null; demo?: boolean }
export const issuerStatus = async (): Promise<IssuerStatus> => (isSupabaseConfigured ? invoke<IssuerStatus>({ action: 'status' }) : { demo: true });

export async function issueNote(sale: { key: string; total: number }, cpf?: string): Promise<FiscalNote> {
  if (!isSupabaseConfigured) {
    const now = new Date().toISOString();
    const note: FiscalNote = { id: `demo-${demoNotes.length + 1}`, sale_key: sale.key, status: 'issued', environment: 2, total: sale.total, number: demoNotes.length + 1, series: 1, access_key: null, error: null, issued_at: now, cancel_requested_at: null, cancelled_at: null, created_at: now };
    demoNotes.push(note);
    return note;
  }
  return (await invoke<{ note: FiscalNote }>({ action: 'emit', sale_key: sale.key, cpf: cpf || null })).note;
}
export const refreshNote = async (id: string) => (await invoke<{ note: FiscalNote }>({ action: 'refresh', note_id: id })).note;
export async function cancelNote(note: FiscalNote, reason: string): Promise<FiscalNote> {
  if (!isSupabaseConfigured) {
    const cancelled = { ...note, status: 'cancelled' as const, cancelled_at: new Date().toISOString() };
    demoNotes.splice(demoNotes.findIndex((n) => n.id === note.id), 1, cancelled);
    return cancelled;
  }
  return (await invoke<{ note: FiscalNote }>({ action: 'cancel', note_id: note.id, reason })).note;
}

export async function noteFile(id: string, kind: 'pdf' | 'xml'): Promise<Blob> {
  const data = await invoke<Blob>({ action: 'file', note_id: id, kind });
  return new Blob([data], { type: kind === 'pdf' ? 'application/pdf' : 'application/xml' });
}

export interface BatchResult { issued: number; pending: number; failed: { code: string; error: string }[]; stopped: boolean }
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Emite uma venda por vez, na ordem em que aconteceram. Uma recusa não para o lote. */
export async function issueBatch(
  sales: { key: string; code: string; total: number; at: string }[],
  opts: { onNote: (n: FiscalNote) => void; onProgress: (done: number) => void; shouldStop: () => boolean; issue?: typeof issueNote; pause?: (ms: number) => Promise<void> },
): Promise<BatchResult> {
  const { issue = issueNote, pause = wait } = opts;
  const result: BatchResult = { issued: 0, pending: 0, failed: [], stopped: false };
  const queue = [...sales].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (let i = 0; i < queue.length; i++) {
    if (opts.shouldStop()) { result.stopped = true; break; }
    const sale = queue[i]!;
    for (let attempt = 0; ; attempt++) {
      try {
        const note = await issue(sale);
        opts.onNote(note);
        if (note.status === 'issued') result.issued++;
        else if (note.status === 'error') result.failed.push({ code: sale.code, error: note.error ?? 'Nota recusada' });
        else result.pending++;
        break;
      } catch (err) {
        // Limite de notas por minuto: espera o tempo pedido e repete a mesma venda
        if (err instanceof FiscalError && err.retryAfter && attempt < 3) { await pause(err.retryAfter * 1000); continue; }
        result.failed.push({ code: sale.code, error: err instanceof Error ? err.message : 'Falha ao emitir' });
        break;
      }
    }
    opts.onProgress(i + 1);
  }
  return result;
}
