import { BRAND } from './brand';

/** Horário do delivery informado pelo dono. Sabor da Carne: 18h às 23h, folga na quarta. Sanduba do Del: 18h às 23h30, folga na quinta (29/12). */
export const OPENS_AT = 18;
export const CLOSES_AT = BRAND.id === 'pontox' ? 23.5 : 23;
/** 23.5 → "23h30". */
export const hourLabel = (hour: number) => `${Math.floor(hour)}h${hour % 1 ? String(Math.round((hour % 1) * 60)).padStart(2, '0') : ''}`;
export const CLOSED_WEEKDAY = BRAND.id === 'pontox' ? 4 : 3;
/** Dias avulsos sem atendimento, só da Sabor da Carne (AAAA-MM-DD). Manter igual no site, no robô (whatsapp-bot/logic.ts) e no banco (delivery_hours_open). */
export const CLOSED_DATES: string[] = BRAND.id === 'pontox' ? [] : ['2026-12-31', '2027-01-01'];
export const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/**
 * Obtém partes de data e hora garantindo o fuso horário oficial (America/Sao_Paulo).
 * Evita divergências entre clientes e servidores que executam em UTC ou fusos diferentes.
 */
export function getBrasiliaDateParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  hour: number;
  minute: number;
  dateKey: string;
} {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const year = parseInt(map.year ?? '0', 10);
  const month = parseInt(map.month ?? '0', 10);
  const day = parseInt(map.day ?? '0', 10);
  const hour = parseInt(map.hour ?? '0', 10);
  const minute = parseInt(map.minute ?? '0', 10);
  const dayOfWeek = (map.weekday ? weekdayMap[map.weekday] : undefined) ?? 0;
  const p = (n: number) => String(n).padStart(2, '0');
  const dateKey = `${year}-${p(month)}-${p(day)}`;
  return { year, month, day, dayOfWeek, hour, minute, dateKey };
}

/** Dia sem atendimento: folga da semana ou data avulsa de CLOSED_DATES. */
export function isClosedDay(date: Date): boolean {
  const parts = getBrasiliaDateParts(date);
  return parts.dayOfWeek === CLOSED_WEEKDAY || CLOSED_DATES.includes(parts.dateKey);
}

/** Data no formato do banco (AAAA-MM-DD), em horário oficial de Brasília. */
export function localDateKey(now: Date): string {
  return getBrasiliaDateParts(now).dateKey;
}

/** Exceção "abrir delivery hoje mesmo assim" vale só no dia em que foi ligada. */
export function isOverrideActive(now: Date, overrideDate?: string | null): boolean {
  return !!overrideDate && overrideDate === localDateKey(now);
}

/** Verifica se o delivery foi encerrado/pausado manualmente hoje (pelo botão). */
export function isDeliveryManuallyClosed(
  now: Date,
  cutoffTime?: string | null,
  settingsUpdatedAt?: string | null
): boolean {
  if (!cutoffTime) return false;
  const parts = getBrasiliaDateParts(now);
  if (settingsUpdatedAt) {
    const updatedParts = getBrasiliaDateParts(new Date(settingsUpdatedAt));
    if (updatedParts.dateKey !== parts.dateKey) return false;
  }
  const partsArray = cutoffTime.split(':');
  const cHour = Number(partsArray[0]);
  const cMin = Number(partsArray[1]);
  if (isNaN(cHour) || isNaN(cMin)) return false;
  return parts.hour > cHour || (parts.hour === cHour && parts.minute >= cMin);
}

/**
 * Dentro do horário do delivery? Vale mesmo que alguém esqueça o turno aberto:
 * no dia de folga e fora do horário o cardápio fica fechado.
 */
export function isWithinStoreHours(
  now: Date,
  overrideDate?: string | null,
  cutoffTime?: string | null,
  settingsUpdatedAt?: string | null
): boolean {
  if (isDeliveryManuallyClosed(now, cutoffTime, settingsUpdatedAt)) return false;
  const parts = getBrasiliaDateParts(now);
  if (overrideDate && overrideDate === parts.dateKey) return true;
  return !isClosedDay(now) && parts.hour + parts.minute / 60 >= OPENS_AT && parts.hour + parts.minute / 60 < CLOSES_AT;
}

/**
 * Loja aberta para novos pedidos?
 * Deve obedecer fielmente ao horário de funcionamento estabelecido (OPENS_AT a CLOSES_AT, fora o dia de folga),
 * mesmo se o cliente esquecer o turno aberto de um dia para o outro.
 */
export function isStoreOpen(
  hasOpenShift: boolean,
  now: Date,
  overrideDate?: string | null,
  cutoffTime?: string | null,
  settingsUpdatedAt?: string | null
): boolean {
  return hasOpenShift && isWithinStoreHours(now, overrideDate, cutoffTime, settingsUpdatedAt);
}

/** Frase depois de "Fechado ·", com a loja fechada no sistema. */
export function storeClosedText(
  now: Date,
  cutoffTime?: string | null,
  settingsUpdatedAt?: string | null
): string {
  if (isDeliveryManuallyClosed(now, cutoffTime, settingsUpdatedAt)) {
    return 'pedidos delivery encerrados hoje';
  }
  const parts = getBrasiliaDateParts(now);
  const day = parts.dayOfWeek;
  const hour = parts.hour + parts.minute / 60;
  if (!isClosedDay(now)) {
    if (hour < OPENS_AT) return `abre hoje às ${hourLabel(OPENS_AT)}`;
    if (hour < CLOSES_AT) return `atendimento hoje até ${hourLabel(CLOSES_AT)}`;
  }
  // Próximo dia que abre, pulando a folga da semana e os dias fechados avulsos
  let ahead = 1;
  while (ahead < 14 && isClosedDay(new Date(now.getTime() + ahead * 86_400_000))) ahead += 1;
  if (ahead === 1) return `abre amanhã às ${hourLabel(OPENS_AT)}`;
  return `abre ${WEEKDAY_NAMES[(day + ahead) % 7]} às ${hourLabel(OPENS_AT)}`;
}
