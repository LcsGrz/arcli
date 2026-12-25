import { addDaysToArcaDate, arcaDateToIsoDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { EXPORT_DATE_WINDOW_DAYS } from '../export/export.dates';

/*
 * Los bordes del mes en la E (WSFEX). La fecha de una E puede estar hasta 5 días antes o después del día en que se
 * envía (error 1500), así que entre dos E seguidas las fechas pueden bajar: el número contiguo guardado no alcanza para
 * cerrar un borde. Se camina la cadena de números guardados seguidos, hacia atrás desde el primero del mes y hacia
 * adelante desde el último, hasta uno con fecha lo bastante lejos del mes (o el número 1). Si en la cadena falta un
 * número, ese es el que hay que traer. Puro: quien lo llama busca en la base lo que piden `chainLookups` y se lo pasa.
 */

/**
 * Hasta dónde puede cruzar el mes la fecha de una E. Un comprobante de la cadena confirma el borde solo si ninguno
 * enviado antes (inicio) o después (fin) pudo quedar con fecha del mes: él se envió a 5 días o menos de su fecha, y el
 * otro, con 5 días o menos de diferencia con su envío, así que hacen falta las dos ventanas.
 * [S] Falta confirmarlo en el manual de WSFEX: que la ventana es respecto del envío y no del comprobante anterior.
 */
const EXPORT_CROSSING_DAYS = 2 * EXPORT_DATE_WINDOW_DAYS;

/** De a cuántos números se buscan los de la cadena que no se leyeron (`findByNumbers` los parte en consultas). */
const EXPORT_CHAIN_BATCH = 1000;

/** Las fechas de una E que todavía pueden cruzarse con el mes, de `desde` a `hasta` (`YYYY-MM-DD`, incluidas). */
export interface ExportReach {
  readonly desde: string;
  readonly hasta: string;
}

export function exportReach(periodo: { readonly desde: string; readonly hasta: string }): ExportReach {
  const shift = (iso: string, days: number) => arcaDateToIsoDate(addDaysToArcaDate(isoDateToArcaDate(iso), days));

  return { desde: shift(periodo.desde, -EXPORT_CROSSING_DAYS), hasta: shift(periodo.hasta, EXPORT_CROSSING_DAYS) };
}

export function isWithinExportReach(fecha: string, reach: ExportReach): boolean {
  return fecha >= reach.desde && fecha <= reach.hasta;
}

/** Cómo termina una cadena: confirmada, o el primer número que falta en ella. */
export type ChainEnd = { readonly kind: 'confirmed' } | { readonly kind: 'missing'; readonly numero: number };

/**
 * Hacia atrás desde `from`: cada número tiene que estar guardado (`stored`: número → fecha, fuera del mes) hasta uno con
 * fecha antes de lo que WSFEX deja cruzar, o hasta pasar el 1.
 */
export function walkBack(stored: ReadonlyMap<number, string>, from: number, reach: ExportReach): ChainEnd {
  for (let numero = from; numero >= 1; numero -= 1) {
    const fecha = stored.get(numero);

    if (fecha === undefined) return { kind: 'missing', numero };
    if (fecha < reach.desde) return { kind: 'confirmed' };
  }

  return { kind: 'confirmed' };
}

/** Hacia adelante desde `from`, hasta uno con fecha después de lo que WSFEX deja cruzar; si no, el que falta. */
export function walkForward(stored: ReadonlyMap<number, string>, from: number, reach: ExportReach): ChainEnd {
  for (let numero = from; ; numero += 1) {
    const fecha = stored.get(numero);

    if (fecha === undefined) return { kind: 'missing', numero };
    if (fecha > reach.hasta) return { kind: 'confirmed' };
  }
}

/**
 * Los números que hay que leer para seguir una cadena que se cortó en `end`: un tanda desde ahí, sin los ya buscados.
 * Hacia adelante, no pasa del último que informó ARCA (`limit`). Si el que falta ya se buscó, no está: `[]`.
 */
export function chainLookup(
  end: ChainEnd,
  direction: 'back' | 'forward',
  searched: ReadonlySet<number>,
  limit?: number,
): number[] {
  if (end.kind === 'confirmed' || searched.has(end.numero) || (limit !== undefined && end.numero > limit)) {
    return [];
  }

  const numbers =
    direction === 'back'
      ? Array.from({ length: Math.min(EXPORT_CHAIN_BATCH, end.numero) }, (_, step) => end.numero - step)
      : Array.from(
          {
            length: limit === undefined ? EXPORT_CHAIN_BATCH : Math.min(EXPORT_CHAIN_BATCH, limit - end.numero + 1),
          },
          (_, step) => end.numero + step,
        );

  return numbers.filter((numero) => !searched.has(numero));
}

/**
 * Lo guardado fuera del mes que puede ser parte de una cadena de la E. Si la numeración volvió a empezar (uno de antes
 * del mes con un número del mes o mayor, o uno de después con uno menor, con la fecha lejos del mes: no puede pasar con
 * la ventana de WSFEX, sí cuando ARCA reinicia la homologación en testing), un número viejo no es de esta numeración:
 * solo cuentan los que están a una distancia que WSFEX deja cruzar.
 */
export function chainCandidates(
  stored: readonly { readonly fecha: string; readonly numero: number }[],
  numbers: readonly number[],
  reach: ExportReach,
): readonly { readonly fecha: string; readonly numero: number }[] {
  if (numbers.length === 0) {
    return stored;
  }

  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  const restarted = stored.some(
    ({ fecha, numero }) => (numero >= first && fecha < reach.desde) || (numero <= last && fecha > reach.hasta),
  );

  return restarted ? stored.filter(({ fecha }) => isWithinExportReach(fecha, reach)) : stored;
}

/** Los números entre el menor y el mayor que no están, de a uno. */
export function missingNumbers(numbers: readonly number[], max: number): number[] {
  return numbers.flatMap((numero, index) => {
    const previous = numbers[index - 1];

    return previous === undefined || numero - previous <= 1
      ? []
      : Array.from({ length: Math.min(numero - previous - 1, max) }, (_, step) => previous + 1 + step);
  });
}
