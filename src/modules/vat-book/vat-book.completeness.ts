import {
  addDaysToArcaDate,
  arcaDateToIsoDate,
  formatDateAsArcaDate,
  isoDateToArcaDate,
} from '../../lib/dates/arca-date';
import { LONGEST_BILLING_DAYS_BEFORE } from '../billing/billing.rules';
import { EXPORT_DATE_WINDOW_DAYS } from '../export/export.dates';
import { fetchRangeCommand } from '../vouchers/voucher-fetch-command';
import type { LastNumber, PeriodBoundary, VoucherNumber, VoucherPeriod } from '../vouchers/voucher-record-store';

import { isVatBookVoucherType, lacksFullDetail, vatBookShortcut } from './vat-book.voucher-types';

/*
 * Qué falta para que el mes esté entero: ARCA pide "integridad, correlatividad y
 * consecutividad" de las operaciones (página de IVA Simple) y ARCLI no sabe todo lo emitido, pero sí qué no sabe. Pura: entra lo leído de la base y sale cada
 * problema con el comando que lo arregla. Los comandos no llevan el entorno (`--testing`): lo agrega quien los muestra.
 */

/** El mes, del primero al último día, en `YYYY-MM-DD`. */
interface VatBookPeriod {
  readonly desde: string;
  readonly hasta: string;
}

/** Tipo y punto de venta: lo que tiene numeración propia. */
interface VoucherSeries {
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Un comprobante vigente del mes (lo que hace falta de `readPeriod`). */
export interface PeriodVoucher extends VoucherNumber {
  readonly detalleCompleto?: boolean;
  readonly fecha: string;
}

/**
 * Lo que devuelve `readPeriod` (`VoucherPeriod`) y el mes que se leyó: `{ ...await store.readPeriod(desde, hasta),
 * periodo: { desde, hasta } }`. De cada comprobante alcanza con el número, la fecha y si tiene el detalle.
 */
export interface VatBookCompletenessInput extends Omit<VoucherPeriod, 'records'> {
  /**
   * Lo guardado fuera del mes con los números que pide `outOfOrderLookups`: en una serie cuya numeración no sigue las
   * fechas, un número que falta en el mes puede ser de otro mes. Sin series así, no hace falta.
   */
  readonly outOfPeriod?: readonly PeriodVoucher[];
  readonly periodo: VatBookPeriod;
  readonly records: readonly PeriodVoucher[];
}

/** Cada problema trae el comando que lo arregla (`arcli consultar fb 121 --pv 3`), uno por grupo. */
interface VatBookGap extends VoucherSeries {
  readonly comando: string;
  readonly desde: number;
  readonly hasta: number;
}

interface VatBookEdge extends VoucherSeries {
  readonly comando: string;
  /** `inicio`: puede haber del mes antes del primero; `fin`: después del último; `mes`: no hay del mes y no se sabe. */
  readonly lado: 'fin' | 'inicio' | 'mes';
}

interface VatBookMissingDetail extends VoucherNumber {
  readonly comando: string;
}

/**
 * Las series con la numeración que no sigue las fechas (un anterior al mes con número mayor que el primero del mes, o
 * un siguiente con número menor que el último): solo están si hay alguna. Sus huecos se miran contra lo guardado fuera
 * del mes (`outOfPeriod`), no se leen por las fechas.
 */
interface OutOfOrder {
  readonly desordenadas?: readonly VoucherSeries[];
}

export type VatBookCompleteness =
  | (OutOfOrder & { readonly completo: true; readonly revisado: readonly VoucherSeries[] })
  | (OutOfOrder & {
      readonly bordes: readonly VatBookEdge[];
      readonly completo: false;
      readonly huecos: readonly VatBookGap[];
      readonly revisado: readonly VoucherSeries[];
      readonly sinDetalle: readonly VatBookMissingDetail[];
      /**
       * Con un borde `fin` o `mes`: el último día en que todavía se pudo emitir un comprobante con fecha del mes
       * (`YYYY-MM-DD`). Un `arcli ultimos` lo confirma si se corre desde el día siguiente; antes, no alcanza.
       */
      readonly ultimosDespuesDel?: string;
    });

/** Lo que se sabe de un tipo y punto de venta. */
interface SeriesFacts extends VoucherSeries {
  readonly boundary?: PeriodBoundary;
  readonly lastNumber?: LastNumber;
  readonly numbers: readonly number[];
  /** Los números de la serie guardados fuera del mes (de `outOfPeriod`), con su fecha. */
  readonly outside: ReadonlyMap<number, string>;
}

/** Hasta cuántos números de una serie desordenada se buscan fuera del mes; los de más quedan como huecos. */
const MAX_OUT_OF_ORDER_LOOKUPS = 1000;

/**
 * ARCA deja fechar un comprobante unos días antes del día en que se emite: después del fin del mes todavía pueden
 * aparecer comprobantes con fecha del mes. Hasta 10 días en WSFEv1 (servicios; 5 en productos y FCE, error 10016) y 5
 * en WSFEX (error 1500). Se usa la mayor para todos: la base no siempre sabe el concepto.
 */
const LATE_EMISSION_DAYS = Math.max(LONGEST_BILLING_DAYS_BEFORE, EXPORT_DATE_WINDOW_DAYS);

/**
 * Pura: qué falta para que el mes esté entero. `revisado`, los tipos y puntos de venta que miró: los que
 * aparecen en lo guardado o en los últimos números y entran en el libro (una C vieja de cuando era monotributista no
 * frena el libro de un inscripto).
 */
export function checkVatBookCompleteness(input: VatBookCompletenessInput): VatBookCompleteness {
  const series = collectSeries(input);
  const lastEmissionDay = addDaysToArcaDate(isoDateToArcaDate(input.periodo.hasta), LATE_EMISSION_DAYS);
  // El día en la Argentina en que se consultó: ARCA fecha con el día argentino.
  const isAfterLastEmission = (lastNumber: LastNumber) =>
    formatDateAsArcaDate(new Date(lastNumber.consultadoEl)) > lastEmissionDay;

  const huecos = series.flatMap(gapsOf);
  const bordes = series.flatMap((facts) => edgesOf(facts, input.periodo, isAfterLastEmission));
  const sinDetalle = input.records
    .filter((voucher) => isVatBookVoucherType(voucher.tipo) && lacksFullDetail(voucher))
    .toSorted(byNumber)
    .map(({ numero, puntoVenta, tipo }) => ({
      comando: `${consultCommand(tipo, numero, puntoVenta)} --arca`,
      numero,
      puntoVenta,
      tipo,
    }));
  const revisado = series.map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }));
  const outOfOrder = series.filter(isOutOfOrder).map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }));
  const desordenadas = outOfOrder.length > 0 ? { desordenadas: outOfOrder } : {};

  if (huecos.length === 0 && bordes.length === 0 && sinDetalle.length === 0) {
    return { completo: true, ...desordenadas, revisado };
  }

  const needsRecent = bordes.some(({ lado }) => lado !== 'inicio');

  return {
    bordes,
    completo: false,
    ...desordenadas,
    huecos,
    revisado,
    sinDetalle,
    ...(needsRecent ? { ultimosDespuesDel: arcaDateToIsoDate(lastEmissionDay) } : {}),
  };
}

/**
 * Los números que hay que buscar guardados fuera del mes para leer las series desordenadas: los que faltan en el mes y
 * el anterior al primero. Pura: lee lo mismo que `checkVatBookCompleteness`; quien la llama los busca en la base y se
 * los pasa en `outOfPeriod`. Sin series desordenadas, `[]`.
 */
export function outOfOrderLookups(
  input: Omit<VatBookCompletenessInput, 'outOfPeriod'>,
): ReadonlyArray<VoucherSeries & { readonly numeros: readonly number[] }> {
  return collectSeries(input)
    .filter(isOutOfOrder)
    .map((facts) => ({
      numeros: [
        ...(facts.numbers[0] !== undefined && facts.numbers[0] > 1 ? [facts.numbers[0] - 1] : []),
        ...missingNumbers(facts.numbers),
      ].slice(0, MAX_OUT_OF_ORDER_LOOKUPS),
      puntoVenta: facts.puntoVenta,
      tipo: facts.tipo,
    }))
    .filter(({ numeros }) => numeros.length > 0);
}

/**
 * La numeración no sigue las fechas: el anterior al mes tiene un número mayor o igual al primero del mes, o el
 * siguiente, uno menor o igual al último. Pasa cuando ARCA reinicia la homologación en testing (los números vuelven a
 * empezar) y en WSFEX, que deja fechar unos días antes que el anterior (error 1500).
 */
function isOutOfOrder({ boundary, numbers }: SeriesFacts): boolean {
  const first = numbers[0];
  const last = numbers.at(-1);

  if (first === undefined || last === undefined) {
    return false;
  }

  return (
    (boundary?.previous !== undefined && boundary.previous.numero >= first) ||
    (boundary?.next !== undefined && boundary.next.numero <= last)
  );
}

/** Los números entre el menor y el mayor que no están, de a uno. */
function missingNumbers(numbers: readonly number[]): number[] {
  return numbers.flatMap((numero, index) => {
    const previous = numbers[index - 1];

    return previous === undefined || numero - previous <= 1
      ? []
      : Array.from(
          { length: Math.min(numero - previous - 1, MAX_OUT_OF_ORDER_LOOKUPS) },
          (_, step) => previous + 1 + step,
        );
  });
}

/** Cada tipo y punto de venta conocido, por punto de venta y tipo, con sus números del mes ordenados y sin repetir. */
function collectSeries({
  boundaries,
  lastNumbers,
  outOfPeriod = [],
  periodo,
  records,
}: Omit<VatBookCompletenessInput, 'outOfPeriod'> & Pick<VatBookCompletenessInput, 'outOfPeriod'>): SeriesFacts[] {
  const key = ({ puntoVenta, tipo }: VoucherSeries) => `${puntoVenta}-${tipo}`;
  const known = new Map(
    [...records, ...boundaries, ...lastNumbers].map(({ puntoVenta, tipo }) => [
      key({ puntoVenta, tipo }),
      { puntoVenta, tipo },
    ]),
  );

  return [...known.values()]
    .filter(({ tipo }) => isVatBookVoucherType(tipo))
    .toSorted(bySeries)
    .map((series) => ({
      ...series,
      boundary: boundaries.find((boundary) => key(boundary) === key(series)),
      lastNumber: lastNumbers.find((lastNumber) => key(lastNumber) === key(series)),
      numbers: [
        ...new Set(records.filter((voucher) => key(voucher) === key(series)).map(({ numero }) => numero)),
      ].toSorted((left, right) => left - right),
      // Solo lo que de verdad está fuera del mes: uno del mes guardado entre las dos lecturas no cuenta.
      outside: new Map(
        outOfPeriod
          .filter((voucher) => key(voucher) === key(series) && !isInPeriod(voucher.fecha, periodo))
          .map(({ fecha, numero }) => [numero, fecha]),
      ),
    }));
}

function isInPeriod(fecha: string, { desde, hasta }: VatBookPeriod): boolean {
  return fecha >= desde && fecha <= hasta;
}

/**
 * Los números que faltan entre el menor y el mayor del mes, en rangos de seguidos. Uno guardado fuera del mes no falta:
 * es de otro mes (numeración desordenada).
 */
function gapsOf(facts: SeriesFacts): VatBookGap[] {
  const gaps: VatBookGap[] = [];
  const known = [...facts.numbers, ...facts.outside.keys()].toSorted((left, right) => left - right);
  const inRange = [...new Set(known)].filter(
    (numero) => numero >= (facts.numbers[0] ?? 0) && numero <= (facts.numbers.at(-1) ?? 0),
  );

  inRange.forEach((numero, index) => {
    const previous = inRange[index - 1];

    if (previous !== undefined && numero - previous > 1) {
      const desde = previous + 1;
      const hasta = numero - 1;

      gaps.push({
        comando: gapCommand(facts, desde, hasta),
        desde,
        hasta,
        puntoVenta: facts.puntoVenta,
        tipo: facts.tipo,
      });
    }
  });

  return gaps;
}

/**
 * Los bordes del mes. La numeración de un tipo y punto de venta es correlativa y las fechas no bajan [S: error
 * 10016 del manual WSFEv1, "la fecha … no puede ser anterior a la del último comprobante"; falta confirmarlo en WSFEX].
 * Entonces: el anterior al primero del mes guardado antes del mes (o el primero es el 1), y el siguiente al último
 * guardado después del mes, o ARCA diciendo que el último es ese cuando ya no se podía emitir con fecha del mes.
 */
function edgesOf(
  facts: SeriesFacts,
  periodo: VatBookPeriod,
  isAfterLastEmission: (lastNumber: LastNumber) => boolean,
): VatBookEdge[] {
  const { boundary, lastNumber, numbers, outside, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const first = numbers[0];
  const last = numbers.at(-1);
  const lastConfirmed = (numero: number) =>
    boundary?.next?.numero === numero + 1 ||
    (lastNumber !== undefined && isAfterLastEmission(lastNumber) && lastNumber.numero === numero);

  if (first === undefined || last === undefined) {
    // Sin comprobantes en el mes: el último guardado antes del mes tiene que seguir siendo el último al fin del mes.
    return lastConfirmed(boundary?.previous?.numero ?? 0)
      ? []
      : [{ ...series, comando: recentCommand(series), lado: 'mes' }];
  }

  const edges: VatBookEdge[] = [];

  // En una serie desordenada, el anterior puede no ser el de número más alto antes del mes: alcanza con que esté
  // guardado antes del mes.
  const storedBefore = outside.get(first - 1);
  const previousBefore =
    boundary?.previous?.numero === first - 1 || (storedBefore !== undefined && storedBefore < periodo.desde);

  if (first !== 1 && !previousBefore) {
    edges.push({ ...series, comando: consultCommand(tipo, first - 1, puntoVenta), lado: 'inicio' });
  }

  if (!lastConfirmed(last)) {
    edges.push({ ...series, comando: recentCommand(series), lado: 'fin' });
  }

  return edges;
}

/** Uno solo se consulta; varios seguidos, con la misma regla que después de emitir un lote. */
function gapCommand(facts: SeriesFacts, desde: number, hasta: number): string {
  if (desde === hasta) {
    return consultCommand(facts.tipo, desde, facts.puntoVenta);
  }

  const latest = facts.lastNumber?.numero;

  return fetchRangeCommand({
    from: desde,
    // Un último anterior al hueco no sirve: `ultimos` lista desde el último de verdad, que es otro.
    ...(latest !== undefined && latest >= hasta ? { latest } : {}),
    pointOfSale: facts.puntoVenta,
    shortcut: vatBookShortcut(facts.tipo),
  });
}

function consultCommand(tipo: number, numero: number, puntoVenta: number): string {
  return `arcli consultar ${vatBookShortcut(tipo)} ${numero} --pv ${puntoVenta}`;
}

function recentCommand({ puntoVenta, tipo }: VoucherSeries): string {
  return `arcli ultimos ${vatBookShortcut(tipo)} --pv ${puntoVenta}`;
}

function bySeries(left: VoucherSeries, right: VoucherSeries): number {
  return left.puntoVenta - right.puntoVenta || left.tipo - right.tipo;
}

function byNumber(left: VoucherNumber, right: VoucherNumber): number {
  return bySeries(left, right) || left.numero - right.numero;
}
