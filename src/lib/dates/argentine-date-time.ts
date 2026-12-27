import { formatArcaDateAsArgentineDate, formatDateAsArcaDate, isoDateToArcaDate, isValidArcaDate } from './arca-date';

const ARGENTINE_DATE_TIME_PARTS = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  minute: '2-digit',
  month: '2-digit',
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
});

const argentineParts = (value: Date | string): Record<string, string> =>
  Object.fromEntries(
    ARGENTINE_DATE_TIME_PARTS.formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]),
  );

/** La hora en Argentina, de 0 a 23. */
export const argentineHour = (value: Date): number => Number(argentineParts(value).hour);

/**
 * Un instante con día y hora en Argentina (`01/12/2026 09:14`), sin importar la zona horaria de la máquina: lo que se
 * guarda va en ISO UTC y quien lo lee está en Argentina (como el nombre de las copias, backup-files.ts).
 */
export function formatArgentineDateTime(value: Date | string): string {
  const parts = argentineParts(value);

  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/** Una fecha de calendario sin hora (`2026-10-09`, como la de una versión del CHANGELOG): ya es el día, sin zona. */
const ISO_CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Un ISO con hora (`2026-11-28T15:00:00.000Z`): un instante, que se pasa al día en Argentina. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:/;

/**
 * El día en Argentina, como fecha ARCA (`20261128`), de un instante, sin importar la zona horaria de la máquina: un
 * `Date` o un ISO con hora (`2026-11-28T15:00:00.000Z`). Una fecha sin hora (`2026-10-09`) que existe es ese día tal
 * cual, sin pasar por la zona. Cualquier otro texto (`2026-10`, `9/10/2026`, `2026-02-31`) no es un día.
 */
export function toArgentineDay(value: Date | string): string | undefined {
  if (typeof value !== 'string') {
    return formatDateAsArcaDate(value);
  }

  if (ISO_CALENDAR_DATE.test(value)) {
    const arcaDate = isoDateToArcaDate(value);

    return isValidArcaDate(arcaDate) ? arcaDate : undefined;
  }

  const instant = ISO_INSTANT.test(value) ? new Date(value) : undefined;

  return instant && !Number.isNaN(instant.getTime()) ? formatDateAsArcaDate(instant) : undefined;
}

/** El día en Argentina (`28/11/2026`), con las reglas de `toArgentineDay`; un texto que no es un día queda igual. */
export function formatArgentineDate(value: Date | string): string {
  const day = toArgentineDay(value);

  return day === undefined ? String(value) : formatArcaDateAsArgentineDate(day);
}
