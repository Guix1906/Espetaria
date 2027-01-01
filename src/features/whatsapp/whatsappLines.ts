import { BRAND } from '../../lib/brand';
import type { WhatsAppLineStatus, WhatsAppStatus } from './useWhatsAppStatus';

/** O Sanduba atende por dois números (01/01/2027), com o mesmo robô. A Sabor da Carne segue com um. */
export const HAS_TWO_NUMBERS = BRAND.id === 'pontox';
export type WhatsAppLine = 1 | 2;
export const WHATSAPP_LINES: WhatsAppLine[] = [1, 2];
export const LINE_NAME: Record<WhatsAppLine, string> = { 1: 'Número principal', 2: 'Segundo número' };

/** Conversa antiga (ou da Sabor da Carne) não tem a coluna: é do número principal. */
export const lineOf = (row: { line?: number | null }): WhatsAppLine => (row.line === 2 ? 2 : 1);

/** O mesmo cliente pode falar com os dois números: são duas conversas. */
export const conversationKey = (c: { phone: string; line?: number | null }) => (lineOf(c) === 2 ? `2:${c.phone}` : c.phone);

export function formatPhone(n: string): string {
  const m = n.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : n;
}

/** Situação de um número. null = ainda não sabemos. */
export function lineStatus(status: WhatsAppStatus | null, line: WhatsAppLine): WhatsAppLineStatus | null {
  if (!status) return null;
  const found = status.lines?.find((l) => l.line === line);
  if (found) return found;
  return line === 1 || status.error ? { ...status, line } : null;
}

/** Pelo menos um número no ar: a tela de conversas continua aberta mesmo que o outro caia. */
export const anyConnected = (status: WhatsAppStatus) => status.connected || !!status.lines?.some((l) => l.connected);

/** Números que já estavam em uso e saíram do ar (o que nunca foi ligado não conta). */
export const droppedLines = (status: WhatsAppStatus | null) =>
  (status?.lines ?? []).filter((l) => !l.connected && !!l.in_use && l.state !== 'error' && l.state !== 'unknown');

/** "Segundo número · (99) 98186-3828", para dizer de qual número é a conversa. */
export function lineTag(line: WhatsAppLine, status: WhatsAppStatus | null): string {
  const number = lineStatus(status, line)?.number;
  return number ? `${LINE_NAME[line]} · ${formatPhone(number)}` : LINE_NAME[line];
}
