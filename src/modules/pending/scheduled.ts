import {
  addDaysToArcaDate,
  arcaDateToIsoDate,
  formatDateAsArcaDate,
  isoDateToArcaDate,
  lastDayOfArcaMonth,
  minArcaDate,
} from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { isSameCurrency } from '../catalog/currency-codes';
import { formatMoneyLabel } from '../catalog/labels';
import type { VoucherEmailInput } from '../email/email-request';
import type { StoredItem } from '../items/item-store';
import { sumItems, type VoucherItemInput } from '../vouchers/voucher-item';
import { type ItemJson, itemsFromJson } from '../vouchers/voucher-item.json-input';
import { isoDate, toCents } from '../vouchers/voucher-record.values';

import {
  requestData,
  saleFingerprint,
  saleKeyOf,
  saleKeyText,
  type SaleRequest,
  scheduledFingerprint,
} from './pending-request';
import type { NotRetriedReason, RetryResult } from './pending-retry.types';
import { failedBefore, notEmitted, settled } from './pending-retry-results';
import type {
  PendingEvent,
  PendingOutcome,
  PendingRef,
  PendingStore,
  QueuedPending,
  ScheduledData,
  ScheduledSeries,
  SentPending,
  StoredPending,
} from './pending-store';
import { CUT_BEFORE_SENDING } from './pending-texts';
import { decideEvent, storedKeyOf } from './pending-transitions';
import { type RatedPending, takesOfficialRate, unusedRateOf } from './scheduled-rate';
import { datesInSeries, datesOf, newSeries, withDates } from './scheduled-series';

/*
 * Los comprobantes programados: se aprueban una vez, con la vista previa del día en que salen, y ese día los emite
 * `arcli programadas correr`. Están en la cola de pendientes, con un estado propio: una sola fila desde que se programa
 * hasta que tiene CAE. Llegado el día pasa a `sin-enviar` recién cuando se lo toma para mandarlo (`releasingStore`), y sigue
 * como un pendiente cualquiera: lo que evita emitirlo dos veces es lo mismo que en `pendientes reintentar`.
 */

/** Hasta cuántos días tarde sale solo, si la computadora estaba apagada: después decide la persona. */
const MAX_DAYS_LATE = 3;

/**
 * El programado de un comprobante, desde lo que se iba a mandar ese día, que es lo que se mostró. No guarda la solicitud:
 * se rearma y tiene que dar lo mismo (`assertAsScheduled`). Si se repite, la entrada lleva escritas todas las fechas que se
 * mostraron, para correrlas cada mes.
 */
export function scheduledFrom(
  sent: SentPending,
  {
    email: { email, emailSubject } = {},
    items = [],
    repeats = false,
  }: {
    readonly email?: VoucherEmailInput;
    readonly items?: readonly VoucherItemInput[];
    readonly repeats?: boolean;
  } = {},
): QueuedPending {
  const { contexto, entrada, solicitud, ...data } = sent;
  const { fecha, moneda, receptor = data.receptor, totalCentavos } = requestData(sent, solicitud);
  const prices = items.map(({ savedItem }) => (savedItem?.storedPrice ? savedItem.id : null));
  const hasPricesOfTheDay = prices.some((id) => id !== null);
  const serie = repeats ? newSeries(solicitud) : undefined;

  return {
    ...data,
    contexto: {
      ...contexto,
      programada: {
        ...(email ? { email: defined({ asunto: emailSubject, para: email }) } : {}),
        huella: scheduledFingerprint(solicitud, {
          hasPricesOfTheDay,
          officialRate: takesOfficialRate({ ...data, entrada, moneda }),
          repeats,
        }),
        para: datesOf(solicitud).fecha,
        ...(hasPricesOfTheDay ? { preciosDelDia: prices } : {}),
        ...(serie ? { serie } : {}),
        venta: saleFingerprint(solicitud),
      },
    },
    entrada: serie ? withDates(entrada, sent.servicio, serie.primero) : entrada,
    fecha,
    moneda,
    origen: 'cola',
    receptor,
    totalCentavos,
  };
}

/**
 * Rearmado ese día tiene que ser lo que se aprobó, salvo la fecha y los precios de los ítems guardados. Si se repite, la
 * huella es la del primer mes, y el período y el vencimiento tienen que dar los de este por la cuenta. `movedDueDate`
 * (yyyymmdd): el vencimiento, si hubo que correrlo porque quedaba antes que la fecha.
 */
export function assertAsScheduled(
  request: SaleRequest,
  pending: RatedPending,
  { huella, preciosDelDia, serie }: ScheduledData,
  movedDueDate?: string,
): void {
  const unusedRate = unusedRateOf(pending);
  // La que se guardó escrita y no se usa entró en la huella: lo demás tiene que ser igual.
  const approved =
    unusedRate !== undefined && 'Moneda_ctz' in request ? { ...request, Moneda_ctz: unusedRate } : request;
  const fingerprint = scheduledFingerprint(approved, {
    hasPricesOfTheDay: preciosDelDia !== undefined,
    officialRate: unusedRate === undefined && takesOfficialRate(pending),
    repeats: serie !== undefined,
  });

  if (fingerprint !== huella || (serie && !hasDatesOf(serie, request, movedDueDate))) {
    throw new InputValidationError(
      `ya no quedaría igual a lo que viste al programarlo${serie ? ': cancelá la serie y programala de nuevo' : ''}`,
    );
  }
}

function hasDatesOf(serie: ScheduledSeries, request: SaleRequest, movedDueDate: string | undefined): boolean {
  const { servicioDesde, servicioHasta, vencimientoPago } = datesOf(request);
  const due = datesInSeries(serie, serie.mes);
  const moved = isoDate(movedDueDate);
  const isDueDate = vencimientoPago === due.vencimientoPago;
  const isMoved = moved !== undefined && vencimientoPago === moved && moved > (due.vencimientoPago ?? moved);

  return servicioDesde === due.servicioDesde && servicioHasta === due.servicioHasta && (isDueDate || isMoved);
}

/** Lo escrito que no va con `--programar`. */
interface Unschedulable {
  /** ARCA solo acepta la suya del día en que sale: en una E de servicios o cobrada en la misma moneda. */
  readonly arcaRate?: 'same-currency' | 'services';
  readonly date?: string;
  readonly email?: unknown;
  /** Sin nombres de flags: el asistente dice qué cambiar con "No, editar datos". */
  readonly namesOptions?: boolean;
  /** Falta la cotización, en moneda extranjera, y se puede elegir. */
  readonly missingRate: boolean;
  readonly number?: number;
  readonly pdf?: boolean;
  /** Todos los meses. */
  readonly repeats: boolean;
  readonly saveClient?: unknown;
  /** Se escribió la cotización, en moneda extranjera. */
  readonly writtenRate: boolean;
}

/** WSFEX v3.1.0: 2053 y, con el pago en la misma moneda, 1604 (historial 3.0.0). */
const ARCA_RATE_REASONS = {
  'same-currency': 'Si te pagan en la misma moneda, ARCA exige su cotización (error 1604)',
  services: 'En una E de servicios ARCA exige su cotización (error 2053)',
} as const;

/**
 * Lo que ese día no saldría como se escribió: se rechaza al programar. La cotización de ARCA cambia todos los días, así que
 * el total en pesos no sería el que se aprobó. Es al revés si se repite, porque una escrita quedaría vieja al mes siguiente,
 * y donde ARCA solo acepta la suya (`arcaRate`), porque ese día la rechazaría: lo aprobado es el total en la moneda.
 */
export function assertSchedulable({
  arcaRate,
  date,
  email,
  missingRate,
  namesOptions = true,
  number,
  pdf,
  repeats,
  saveClient,
  writtenRate,
}: Unschedulable): void {
  if (date) {
    throw new InputValidationError(
      namesOptions
        ? '`--programar` no va con `--fecha`: el comprobante lleva la fecha del día en que sale.'
        : 'Con una fecha elegida no se puede programar: el comprobante lleva la del día en que sale. Sacala con "No, editar datos".',
    );
  }

  if (number !== undefined) {
    throw new InputValidationError(
      '`--programar` no va con `--numero` ni `--id-solicitud`: se piden a ARCA al emitir.',
    );
  }

  // El email lleva su PDF.
  if (pdf && !email) {
    throw new InputValidationError(
      namesOptions ? '`--programar` todavía no genera el PDF.' : 'Al programar todavía no se genera el PDF.',
      undefined,
      `${namesOptions ? 'Sacá `--exportar-pdf`' : 'Sacá el PDF con "No, editar datos"'} y, cuando salga, generalo con \`arcli pdf generar\`.`,
    );
  }

  if (saveClient) {
    throw new InputValidationError(
      `${namesOptions ? '`--programar` no va con `--guardar-cliente`' : 'Al programar no se guarda el cliente'}: el receptor se guarda cuando sale el comprobante.`,
      undefined,
      namesOptions
        ? 'Guardalo ahora con `arcli clientes agregar`, o sacá `--guardar-cliente`.'
        : 'Guardalo ahora desde "Clientes", o sacá esa opción con "No, editar datos".',
    );
  }

  if (arcaRate && writtenRate) {
    throw new InputValidationError(
      `${ARCA_RATE_REASONS[arcaRate]}: programado va la de ese día, no una escrita.`,
      undefined,
      namesOptions
        ? 'Sacá `--cotizacion-moneda` (o `cotizacionMoneda` del archivo).'
        : 'Sacá `cotizacionMoneda` del archivo.',
    );
  }

  if (repeats && writtenRate) {
    throw new InputValidationError(
      `${namesOptions ? '`--repetir` no va con `--cotizacion-moneda`' : 'Con una cotización escrita no se puede repetir'}: cada mes va la oficial de ARCA de ese momento.`,
      undefined,
      namesOptions
        ? 'Sacá `--cotizacion-moneda` (o `cotizacionMoneda` del archivo). Para fijarla vos, programalo mes a mes, sin `--repetir`.'
        : 'Elegí "Solo una vez", o sacá la cotización con "No, editar datos".',
    );
  }

  if (missingRate && !repeats) {
    throw new InputValidationError(
      'Para programar en moneda extranjera hay que escribir la cotización: la de ARCA de ese día no va a ser la que ves ahora.',
      undefined,
      namesOptions
        ? 'Pasala con `--cotizacion-moneda`. Si el comprobante es en pesos, pasá `--moneda PES`.'
        : 'Escribila con "No, editar datos". Si el comprobante es en pesos, cambiá ahí la moneda.',
    );
  }
}

/** Los que tienen que salir hoy, entre los programados. */
export const dueScheduled = (scheduled: readonly StoredPending[], now: Date): readonly StoredPending[] => {
  const today = arcaDateToIsoDate(formatDateAsArcaDate(now));

  return scheduled.filter(
    ({ contexto, estado }) => estado === 'programado' && (contexto?.programada?.para ?? '') <= today,
  );
};

/** Los que la próxima vuelta emite: los que pasaron su último día ya no salen solos. */
export const aboutToRun = (scheduled: readonly StoredPending[], now: Date): readonly StoredPending[] =>
  dueScheduled(scheduled, now).filter(
    ({ contexto }) => formatDateAsArcaDate(now) <= lastDayToRun(contexto?.programada?.para ?? ''),
  );

export const hasPricesOfTheDay = ({ contexto }: Pick<StoredPending, 'contexto'>): boolean =>
  contexto?.programada?.preciosDelDia !== undefined;

/** El último día en que sale solo, `yyyymmdd`: después decide la persona. Nunca otro mes. */
export function lastDayToRun(para: string): string {
  const day = isoDateToArcaDate(para);

  return minArcaDate(addDaysToArcaDate(day, MAX_DAYS_LATE), lastDayOfArcaMonth(day));
}

/** Por qué ya no sale solo, o `undefined`. */
function lateReason(para: string, today: string): string | undefined {
  if (today <= lastDayToRun(para)) {
    return undefined;
  }

  const isOtherMonth = isoDateToArcaDate(para).slice(0, 6) !== today.slice(0, 6);

  return `tenía que salir el ${formatArgentineDate(para)} y ${isOtherMonth ? 'ya es otro mes' : `pasaron más de ${MAX_DAYS_LATE} días`}`;
}

/** Los renglones guardados, que siempre van enteros: `cola` y `emision` guardan lo que se resolvió, no el alias. */
export const fullItems = ({ items = [] }: NonNullable<StoredPending['entrada']>): readonly ItemJson[] =>
  items.filter((item) => 'descripcion' in item);

interface PricesOfTheDay {
  readonly changes: readonly string[];
  readonly entrada: StoredPending['entrada'];
  readonly totalCentavos: number;
}

/** La entrada con el precio de hoy de sus ítems guardados. Tira si alguno ya no está o cambió de moneda. */
export function withPricesOfTheDay(
  { contexto, entrada, moneda }: StoredPending,
  stored: readonly StoredItem[],
): PricesOfTheDay | undefined {
  const ids = contexto?.programada?.preciosDelDia;

  if (!ids || !entrada) {
    return undefined;
  }

  const changes: string[] = [];
  const items = fullItems(entrada).map((item, position) => {
    const id = ids[position];
    const { descripcion, precioUnitario } = item;

    if (!id) {
      return item;
    }

    const found = stored.find((candidate) => candidate.id === id);

    if (!found) {
      throw new InputValidationError(`el ítem "${descripcion}" ya no está guardado`);
    }

    if (!isSameCurrency(found.moneda, moneda ?? '')) {
      throw new InputValidationError(`el ítem "${descripcion}" ahora tiene el precio en otra moneda`);
    }

    if (found.precio !== precioUnitario) {
      changes.push(
        `"${descripcion}" va con el precio de hoy, ${formatMoneyLabel(found.precio, moneda)}: cuando lo programaste era ${formatMoneyLabel(precioUnitario, moneda)}.`,
      );
    }

    return { ...item, precioUnitario: found.precio };
  });

  return {
    changes,
    // El total es la suma: uno escrito con los ítems ya no daría.
    entrada: defined({ ...entrada, items, montoTotal: undefined }),
    totalCentavos: toCents(sumItems(itemsFromJson(items)).toNumber()),
  };
}

/** Uno listo para mandarlo hoy, con su fecha y sus precios. Sigue programado hasta que se lo toma (`releasingStore`). */
interface ReadyScheduled {
  /** Los precios que cambiaron. */
  readonly notices: readonly string[];
  readonly scheduled: StoredPending;
  /** Como queda al soltarlo. */
  readonly toSend: StoredPending;
  readonly turn: PendingEvent;
}

/** Arma uno que tiene que salir hoy, sin sacarlo de los programados. Si ya no puede salir solo, queda en la cola con el motivo. */
export async function prepareScheduled(
  scheduled: StoredPending,
  { items, now, store }: { readonly items: readonly StoredItem[]; readonly now: Date; readonly store: PendingStore },
): Promise<ReadyScheduled | { readonly result: RetryResult }> {
  const today = formatDateAsArcaDate(now);
  const late = lateReason(scheduled.contexto?.programada?.para ?? '', today);

  try {
    if (late) {
      return { result: await leave(scheduled, 'a-destiempo', late, store) };
    }

    const prices = withPricesOfTheDay(scheduled, items);
    const turn = defined({
      entrada: prices?.entrada,
      fecha: arcaDateToIsoDate(today),
      hecho: 'toca' as const,
      totalCentavos: prices?.totalCentavos,
    });
    const outcome = decideEvent(scheduled, scheduled, turn, [], now);

    return outcome.kind === 'done'
      ? { notices: prices?.changes ?? [], scheduled, toSend: outcome.pending, turn }
      : { result: takenByOther(outcome, notEmitted('otro-arcli-lo-emite', scheduled)) };
  } catch (error) {
    return {
      result:
        error instanceof InputValidationError
          ? await leave(scheduled, 'item-guardado', error.message, store).catch((failure: unknown) =>
              failedBefore(failure, scheduled),
            )
          : failedBefore(error, scheduled),
    };
  }
}

/** Lo saca de los programados sin mandarlo, con el motivo: lo decide la persona. */
async function leave(
  scheduled: StoredPending,
  reason: 'a-destiempo' | 'item-guardado',
  texto: string,
  store: PendingStore,
): Promise<RetryResult> {
  const outcome = await store.record(scheduled, { error: { codigo: reason, texto }, hecho: 'no-salio' });
  const result = notEmitted(reason, scheduled, { cause: new InputValidationError(texto) });

  return outcome.kind === 'done' ? { ...result, pending: outcome.pending } : takenByOther(outcome, result);
}

/** Otro ARCLI o la persona lo cambió mientras tanto: manda cómo quedó. Si sigue sin enviar, lo que nos pasó vale igual. */
function takenByOther(outcome: PendingOutcome, result: RetryResult): RetryResult {
  if (outcome.kind === 'not-found') {
    return notEmitted('base-no-disponible', result.pending);
  }

  const { pending } = outcome;

  if (pending.estado === 'sin-enviar') {
    return { ...result, pending };
  }

  // Lo que queda es que al otro le quedó en duda, o que ARCA se la rechazó.
  return settled(pending) ?? notEmitted(pending.estado === 'sin-confirmar' ? 'sin-confirmar' : 'rechazado', pending);
}

/** La cola para `retryPendings`, y los que todavía no soltó. */
export interface ReleasingStore {
  /** El programado, si no se llegó a soltar. */
  readonly stillScheduled: (id: string) => StoredPending | undefined;
  readonly store: PendingStore;
}

/**
 * La cola para mandar los de hoy: cada uno se suelta (`toca`) recién cuando se lo toma o se anota algo de él, así un corte
 * mientras se consulta ARCA, o antes del que sigue, deja programados los que faltan. Hasta entonces se lee como va a
 * quedar.
 */
export function releasingStore(store: PendingStore, ready: readonly ReadyScheduled[]): ReleasingStore {
  const waiting = new Map(ready.map((item) => [item.scheduled.id, item]));

  /** Lo que impide seguir: otro ARCLI lo soltó, o lo canceló la persona. */
  async function release({ id }: PendingRef): Promise<PendingOutcome | undefined> {
    const item = waiting.get(id);

    if (!item) {
      return undefined;
    }

    const outcome = await store.record(item.scheduled, item.turn);

    waiting.delete(id);

    if (outcome.kind === 'done') {
      return undefined;
    }

    return outcome.kind === 'not-found' ? outcome : { kind: 'taken-by-other', pending: outcome.pending };
  }

  return {
    stillScheduled: (id) => waiting.get(id)?.scheduled,
    store: {
      ...store,
      async find(id) {
        const now = await store.find(id);

        return now?.estado === 'programado' ? (waiting.get(id)?.toSend ?? now) : now;
      },
      record: async (ref, event) => (await release(ref)) ?? store.record(ref, event),
      take: async (ref, request) => (await release(ref)) ?? store.take(ref, request),
    },
  };
}

const WHY_NOT: Partial<Record<NotRetriedReason, string>> = {
  'arca-no-contesta': 'ARCA no contestó',
  cancelado: CUT_BEFORE_SENDING,
  fecha: 'ARCA no acepta esa fecha',
  'numero-tomado': 'otro programa ocupó su número',
  'otro-sin-confirmar': 'hay otro sin confirmar que se tiene que resolver antes',
};

/** Por qué no salió, para guardarlo: el error de ARCA o de la config, o uno corto. */
function whyNot({ cause, reason }: Extract<RetryResult, { readonly kind: 'sin-emitir' }>): string {
  if (cause instanceof AppError) {
    return cause.message;
  }

  return WHY_NOT[reason] ?? 'no se pudo mandar';
}

/** Lo que no dice nada de ese comprobante: si no se llegó a soltar, sigue programado y sale la próxima vez. */
const STAYS_SCHEDULED: ReadonlySet<NotRetriedReason> = new Set(['base-no-disponible', 'cancelado']);

/**
 * Los resultados, con cada uno como quedó: deja dicho en la cola por qué no salieron los que no se llegaron a mandar, y los
 * que no se soltaron siguen programados. Que falle anotarlo no cambia lo que pasó.
 */
export async function settleNotSent(
  results: readonly RetryResult[],
  { stillScheduled, store }: ReleasingStore,
): Promise<readonly RetryResult[]> {
  const settledResults: RetryResult[] = [];

  for (let result of results) {
    const { id } = result.pending;

    if (
      result.kind === 'sin-emitir' &&
      result.pending.estado === 'sin-enviar' &&
      result.reason !== 'otro-arcli-lo-emite' &&
      !(STAYS_SCHEDULED.has(result.reason) && stillScheduled(id))
    ) {
      const outcome = await store
        .record(result.pending, { error: { codigo: result.reason, texto: whyNot(result) }, hecho: 'no-salio' })
        .catch(() => undefined);

      if (outcome && outcome.kind !== 'done') {
        result = takenByOther(outcome, result);
      }
    }

    settledResults.push({ ...result, pending: stillScheduled(id) ?? result.pending });
  }

  return settledResults;
}

/** Los que ya pasaron su día y no se resolvieron: no salen solos, y `correr` los recuerda. */
export const leftBefore = (scheduled: readonly StoredPending[]): readonly StoredPending[] =>
  scheduled.filter(isUnresolved);

const isUnresolved = ({ estado }: StoredPending) =>
  estado === 'sin-enviar' || estado === 'sin-confirmar' || estado === 'a-revisar';

/**
 * De cada venta, las programadas iguales, con la misma regla que frena una repetida (`isEqualSale`): las que esperan su día
 * y las que ya lo pasaron sin resolverse. Lee la cola una sola vez.
 */
export async function findScheduledAlike(
  requests: readonly SaleRequest[],
  store: Pick<PendingStore, 'findAlike'>,
): Promise<ReadonlyArray<readonly StoredPending[]>> {
  const alike = (await store.findAlike(requests.map(saleKeyOf))).filter(
    (pending) => pending.contexto?.programada && (pending.estado === 'programado' || isUnresolved(pending)),
  );

  return requests.map((request) => {
    const key = saleKeyText(saleKeyOf(request));
    const venta = saleFingerprint(request);

    return alike.filter(
      (pending) => storedKeyOf(pending).includes(key) && pending.contexto?.programada?.venta === venta,
    );
  });
}
