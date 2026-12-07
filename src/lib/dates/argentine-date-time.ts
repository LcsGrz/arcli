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
