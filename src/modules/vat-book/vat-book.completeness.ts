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

import { isExportVoucherType, isVatBookVoucherType, lacksFullDetail, vatBookShortcut } from './vat-book.voucher-types';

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

/** Un comprobante guardado, por su número y su fecha (`YYYY-MM-DD`). */
interface DatedNumber {
  readonly fecha: string;
  readonly numero: number;
}

/**
 * Una serie con la numeración que no sigue las fechas, con un par que lo muestra: `fuera`, uno de otro mes con un
 * número del rango del mes (o el vecino que lo cruza), y `dentro`, el del mes de al lado.
 */
export interface OutOfOrderSeries extends VoucherSeries {
  readonly dentro: DatedNumber;
  readonly fuera: DatedNumber;
}

/**
 * Las series con la numeración que no sigue las fechas (un anterior al mes con número mayor que el primero del mes, o
 * un siguiente con número menor que el último): solo están si hay alguna. En la E, sus huecos se miran contra lo
 * guardado fuera del mes (`outOfPeriod`).
 */
interface OutOfOrder {
  readonly desordenadas?: readonly OutOfOrderSeries[];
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
  /** Los números del mes con su fecha. */
  readonly inMonth: ReadonlyMap<number, string>;
  /** La E (WSFEX): sus fechas pueden bajar con el número. */
  readonly isExport: boolean;
  readonly lastNumber?: LastNumber;
  readonly numbers: readonly number[];
  /** En la E, los números de la serie guardados fuera del mes (de `outOfPeriod`), con su fecha. */
  readonly outside: ReadonlyMap<number, string>;
  /**
   * De `outside`, los que pueden ser de un número del mes: a una distancia que WSFEX deja cruzar. Uno más lejos (una
   * homologación reiniciada en testing) no tapa un hueco.
   */
  readonly fillers: ReadonlySet<number>;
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
 * Hasta dónde puede cruzar el mes la fecha de una E. WSFEX acepta la fecha hasta 5 días antes o después del día en que
 * se envía (error 1500), así que entre dos E seguidas las fechas pueden bajar. Un vecino confirma el borde solo si
 * ningún comprobante enviado antes (inicio) o después (fin) pudo quedar con fecha del mes: el vecino se envió a 5 días
 * o menos de su fecha, y el otro, con 5 días o menos de diferencia con su envío, así que hacen falta las dos ventanas.
 * [S] Falta confirmarlo en el manual de WSFEX: que la ventana es respecto del envío y no del comprobante anterior.
 */
const EXPORT_CROSSING_DAYS = 2 * EXPORT_DATE_WINDOW_DAYS;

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
  const reach = exportReach(input.periodo);
  const bordes = series.flatMap((facts) => edgesOf(facts, reach, isAfterLastEmission));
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
  const outOfOrder = series.flatMap(outOfOrderExample);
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
  return (
    collectSeries(input)
      // Solo la E: en WSFEv1 las fechas no bajan (error 10016), y una serie así es una homologación reiniciada en
      // testing, donde un número viejo de otro mes no tapa un hueco del mes.
      .filter((facts) => facts.isExport && isOutOfOrder(facts))
      .map((facts) => ({
        numeros: [
          ...(facts.numbers[0] !== undefined && facts.numbers[0] > 1 ? [facts.numbers[0] - 1] : []),
          ...missingNumbers(facts.numbers),
        ].slice(0, MAX_OUT_OF_ORDER_LOOKUPS),
        puntoVenta: facts.puntoVenta,
        tipo: facts.tipo,
      }))
      .filter(({ numeros }) => numeros.length > 0)
  );
}

/** Un par que muestra que la numeración no sigue las fechas; nada si la sigue. */
function outOfOrderExample(facts: SeriesFacts): OutOfOrderSeries[] {
  if (!isOutOfOrder(facts)) {
    return [];
  }

  const first = facts.numbers[0] ?? 0;
  const last = facts.numbers.at(-1) ?? 0;
  const { next, previous } = facts.boundary ?? {};
  const filled = [...facts.outside.entries()]
    .filter(([numero]) => facts.fillers.has(numero) && numero > first && numero < last)
    .map(([numero, fecha]) => ({ fecha, numero }));
  const fuera =
    filled[0] ?? (previous && previous.numero >= first ? previous : next && next.numero <= last ? next : undefined);

  if (!fuera) {
    return [];
  }

  const below = facts.numbers.filter((numero) => numero < fuera.numero).at(-1);
  const near = below ?? facts.numbers.find((numero) => numero > fuera.numero) ?? first;

  return [
    {
      dentro: { fecha: facts.inMonth.get(near) ?? '', numero: near },
      fuera: { fecha: fuera.fecha, numero: fuera.numero },
      puntoVenta: facts.puntoVenta,
      tipo: facts.tipo,
    },
  ];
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
  const outsideOf = (series: VoucherSeries) =>
    isExportVoucherType(series.tipo)
      ? outOfPeriod.filter((voucher) => key(voucher) === key(series) && !isInPeriod(voucher.fecha, periodo))
      : [];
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
      inMonth: new Map(
        records.filter((voucher) => key(voucher) === key(series)).map(({ fecha, numero }) => [numero, fecha]),
      ),
      isExport: isExportVoucherType(series.tipo),
      numbers: [
        ...new Set(records.filter((voucher) => key(voucher) === key(series)).map(({ numero }) => numero)),
      ].toSorted((left, right) => left - right),
      // Solo lo que de verdad está fuera del mes (uno del mes guardado entre las dos lecturas no cuenta), y solo en la
      // E: en WSFEv1 las fechas no bajan.
      outside: new Map(outsideOf(series).map(({ fecha, numero }) => [numero, fecha])),
      fillers: new Set(
        outsideOf(series)
          .filter(({ fecha }) => isWithinExportReach(fecha, exportReach(periodo)))
          .map(({ numero }) => numero),
      ),
    }));
}

/** Las fechas de una E que todavía pueden cruzarse con el mes, de `desde` a `hasta` (`YYYY-MM-DD`, incluidas). */
interface ExportReach {
  readonly desde: string;
  readonly hasta: string;
}

function exportReach(periodo: VatBookPeriod): ExportReach {
  const shift = (iso: string, days: number) => arcaDateToIsoDate(addDaysToArcaDate(isoDateToArcaDate(iso), days));

  return { desde: shift(periodo.desde, -EXPORT_CROSSING_DAYS), hasta: shift(periodo.hasta, EXPORT_CROSSING_DAYS) };
}

function isWithinExportReach(fecha: string, reach: ExportReach): boolean {
  return fecha >= reach.desde && fecha <= reach.hasta;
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
  const known = [...facts.numbers, ...facts.fillers].toSorted((left, right) => left - right);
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
  reach: ExportReach,
  isAfterLastEmission: (lastNumber: LastNumber) => boolean,
): VatBookEdge[] {
  const { boundary, isExport, lastNumber, numbers, outside, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const first = numbers[0];
  const last = numbers.at(-1);
  // En la E, el vecino tiene que estar más allá de lo que WSFEX deja cruzar; en WSFEv1 alcanza con que sea de otro mes.
  const isAfter = (fecha: string) => !isExport || fecha > reach.hasta;
  const isBefore = (fecha: string) => !isExport || fecha < reach.desde;
  const lastConfirmed = (numero: number) =>
    (boundary?.next?.numero === numero + 1 && isAfter(boundary.next.fecha)) ||
    (lastNumber !== undefined && isAfterLastEmission(lastNumber) && lastNumber.numero === numero);

  if (first === undefined || last === undefined) {
    // Sin comprobantes en el mes: el último guardado antes del mes tiene que seguir siendo el último al fin del mes.
    return lastConfirmed(boundary?.previous?.numero ?? 0)
      ? []
      : [{ ...series, comando: recentCommand(series), lado: 'mes' }];
  }

  const edges: VatBookEdge[] = [];
  // En una E desordenada, el anterior puede no ser el de número más alto antes del mes: alcanza con que esté guardado
  // antes de lo que WSFEX deja cruzar.
  const storedBefore = outside.get(first - 1);
  const previousBefore =
    (boundary?.previous?.numero === first - 1 && isBefore(boundary.previous.fecha)) ||
    (storedBefore !== undefined && storedBefore < reach.desde);

  // Lo que hay que traer: el anterior al primero o, si ese ya está guardado (una E cerca del mes), el de antes.
  const toFetch = boundary?.previous?.numero === first - 1 || storedBefore !== undefined ? first - 2 : first - 1;

  if (toFetch >= 1 && !previousBefore) {
    edges.push({ ...series, comando: consultCommand(tipo, toFetch, puntoVenta), lado: 'inicio' });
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
