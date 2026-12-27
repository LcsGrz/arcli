/** `--programar`, en cada comando que emite. */
export const SCHEDULE_FLAG = '--programar';
export const SCHEDULE_FLAG_DESCRIPTION =
  'dejarlo aprobado para que salga con esa fecha, como 26/12 o +5; sale solo con arcli programadas activar; si no, ese día hay que correr arcli programadas correr. Sin terminal, va con --emitir';

/** `--repetir`, con `--programar`, en todo lo que emite menos las notas. */
export const REPEAT_FLAG = '--repetir';
export const REPEAT_FLAG_DESCRIPTION =
  'con --programar, que salga todos los meses hasta que lo canceles, con el período y el vencimiento de cada mes; el único valor es mensual. En moneda extranjera, cada mes va la cotización oficial';
