import { isDate } from './shape.js';

const DAY_MS = 86_400_000;
/** Argentina no cambia la hora. */
const ARGENTINA_OFFSET_MS = 3 * 3_600_000;

const toIsoDate = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** De `AAAAMMDD` a `AAAA-MM-DD`. ARCA manda `NULL` cuando no hay fecha. */
export function fromArcaDate(value: string | undefined): string | undefined {
  const date = value?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') ?? '';

  return isDate(date) ? date : undefined;
}

export const toArcaDate = (date: string): string => date.replaceAll('-', '');

export const todayInArgentina = (now: number): string => toIsoDate(now - ARGENTINA_OFFSET_MS);

export const addDays = (date: string, days: number): string =>
  toIsoDate(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS);
