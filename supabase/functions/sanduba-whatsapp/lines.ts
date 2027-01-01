// Os dois números de WhatsApp do Sanduba (01/01/2027). Mesmo robô, mesmos textos e mesma configuração;
// só muda por qual número a conversa passa. Regras puras, testadas em src/lib/__tests__/sanduba_numeros.test.ts.
import { samePhone } from '../whatsapp-bot/logic.ts';

/** 1 = número principal (o de sempre); 2 = segundo número. */
export type Line = 1 | 2;
export const LINES: Line[] = [1, 2];

/** Nome da segunda conexão na D-API quando o secret SANDUBA_DAPI_SESSION_ID_2 não existe. */
export const SECOND_SESSION = 'sandubadodel2';

/** Como cada número está guardado no banco (whatsapp_lines). */
export interface LineRow { line: number; number: string | null; in_use: boolean }

/** Sessão da D-API de cada número. A segunda nunca pode ser a da outra loja nem repetir a primeira. */
export function sessionsFrom(env: (name: string) => string | undefined): Record<Line, string | null> {
  const first = env('SANDUBA_DAPI_SESSION_ID') || null;
  const other = env('DAPI_SESSION_ID') || null;
  const second = env('SANDUBA_DAPI_SESSION_ID_2') || SECOND_SESSION;
  return { 1: first, 2: first && second !== first && second !== other ? second : null };
}

/** De qual número veio o evento. null = sessão que não é do Sanduba (o evento é ignorado). */
export function lineOfSession(sessionId: unknown, sessions: Record<Line, string | null>): Line | null {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  return LINES.find((line) => sessions[line] === sessionId) ?? null;
}

/** Número pedido pelo painel. Sem informar (site antigo ainda aberto), vale o principal. */
export function lineParam(value: unknown): Line | null {
  if (value === undefined || value === null) return 1;
  return value === 1 || value === 2 ? value : null;
}

/** Um número da loja escrevendo para o outro: não vira conversa nem resposta do robô. */
export function isStoreNumber(phone: string, rows: LineRow[]): boolean {
  return rows.some((row) => !!row.number && samePhone(row.number, phone));
}

/** O segundo QR Code foi lido com o celular errado? SAME_NUMBER = o mesmo do principal; OTHER_STORE = o da outra loja. */
export function secondNumberProblem(number: string, rows: LineRow[], otherStorePhone: string | null): 'SAME_NUMBER' | 'OTHER_STORE' | null {
  const first = rows.find((row) => row.line === 1)?.number;
  if (first && samePhone(first, number)) return 'SAME_NUMBER';
  return otherStorePhone && samePhone(otherStorePhone, number) ? 'OTHER_STORE' : null;
}

/** up = conectado; down = com certeza fora do ar; unknown = a D-API não respondeu a tempo. */
export type Health = 'up' | 'down' | 'unknown';
export function healthOf(state: { connected: boolean; state: string }): Health {
  if (state.connected) return 'up';
  return state.state === 'error' || state.state === 'unknown' ? 'unknown' : 'down';
}

/**
 * Por qual número sai o aviso do pedido: o da última conversa do cliente (sem conversa, o principal).
 * Só troca para o outro quando o escolhido está com certeza desconectado e o outro com certeza conectado;
 * na dúvida fica no mesmo, para não correr o risco de mandar duas vezes.
 */
export async function pickLine(preferred: Line | null, health: (line: Line) => Promise<Health>): Promise<Line> {
  const first = preferred ?? 1;
  if (await health(first) !== 'down') return first;
  const other: Line = first === 1 ? 2 : 1;
  return await health(other) === 'up' ? other : first;
}
