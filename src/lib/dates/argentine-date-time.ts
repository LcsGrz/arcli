import { formatArcaDateAsArgentineDate, formatDateAsArcaDate } from './arca-date';

const ARGENTINE_DATE_TIME_PARTS = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  minute: '2-digit',
  month: '2-digit',
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
});

/**
 * Un instante con día y hora en Argentina (`01/12/2026 09:14`), sin importar la zona horaria de la máquina: lo que se
 * guarda va en ISO UTC y quien lo lee está en Argentina (como el nombre de las copias, backup-files.ts).
 */
export function formatArgentineDateTime(value: Date | string): string {
  const parts = Object.fromEntries(
    ARGENTINE_DATE_TIME_PARTS.formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]),
  );

  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/** Una fecha de calendario sin hora (`2026-10-09`, como la de una versión del CHANGELOG): ya es el día, sin zona. */
const ISO_CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * El día en Argentina de un instante (`28/11/2026`), sin importar la zona horaria de la máquina: un `Date` o un ISO
 * guardado (`2026-11-28T15:00:00.000Z`). Una fecha sin hora (`2026-10-09`) es ese día tal cual, sin pasar por la
 * zona. Un texto que no es una fecha queda igual.
 */
export function formatArgentineDate(value: Date | string): string {
  if (typeof value === 'string') {
    const calendar = ISO_CALENDAR_DATE.exec(value);

    if (calendar) {
      return `${calendar[3]}/${calendar[2]}/${calendar[1]}`;
    }

    const instant = new Date(value);

    return Number.isNaN(instant.getTime()) ? value : formatArcaDateAsArgentineDate(formatDateAsArcaDate(instant));
  }

  return formatArcaDateAsArgentineDate(formatDateAsArcaDate(value));
}
