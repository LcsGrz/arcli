import { arcaDateToInstant, isoDateToArcaDate, parseArgentineDateInputAsArcaDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { expected } from '../../lib/objects/expected';
import { resolveBillingDateRange } from '../billing/billing.date-range';
import { type BillingFlags, resolveBillingInput } from '../billing/billing.input';
import { type BillingJsonInput, parseBillingJsonInput } from '../billing/billing.json-input';
import { getExportVoucherKindByArcaType, isExportNote } from '../catalog/export-kinds';
import { getVoucherKindByArcaType } from '../catalog/voucher-kind-map';
import { resolveExportType } from '../export/export.catalogs';
import { exportTypeTakesPaymentDate } from '../export/export.dates';
import type { ExportFlags } from '../export/export.input';
import { type ExportJsonInput, readExportJsonInput } from '../export/export.json-input';
import { withSavedItems } from '../export/export.pending';
import type { StoredItem } from '../items/item-store';
import type { VoucherItemInput } from '../vouchers/voucher-item';
import { fromCents, isoDate } from '../vouchers/voucher-record.values';

import type { QueuedPending, ScheduledDates, StoredPending } from './pending-store';
import { withPricesOfTheDay } from './scheduled';
import { datesInSeries, editedSeries, MONTHLY, upcomingDates, withDates } from './scheduled-series';

/*
 * Cambiar un comprobante programado: lo guardado hace de archivo de `--cargar` y lo que se pide, de flags. Así lo editado
 * pasa por el mismo camino que programar uno nuevo, con sus reglas y su vista previa, y lo que un flag descarta del
 * archivo (`dropOverridden`) es lo mismo que descarta acá.
 */

/** Lo que se pide cambiar; lo que no está queda como estaba. */
export interface ScheduledEdit {
  /** El día en que sale, `yyyymmdd`. */
  readonly day?: string;
  readonly flags: BillingFlags | ExportFlags;
  readonly repeats?: boolean;
  readonly withoutEmail?: boolean;
}

type Entry = Readonly<Record<string, unknown>>;
type Scheduled = Pick<StoredPending, 'contexto' | 'entrada' | 'servicio' | 'tipo'>;

/** Los datos del receptor de cada servicio: con otro cliente guardado, van todos los suyos. */
const RECEIVER_KEYS: Readonly<Record<StoredPending['servicio'], ReadonlySet<string>>> = {
  wsfe: new Set<keyof BillingJsonInput>([
    'ivaReceptor',
    'numeroDocumento',
    'receptorDomicilio',
    'receptorNombre',
    'tipoDocumento',
  ]),
  wsfex: new Set<keyof ExportJsonInput>([
    'cuitPais',
    'idImpositivo',
    'paisDestino',
    'receptorDomicilio',
    'receptorNombre',
  ]),
};

const without = (entry: object, isOut: (key: string) => boolean): Entry =>
  Object.fromEntries(Object.entries(entry).filter(([key]) => !isOut(key)));

const paraOf = ({ contexto }: Pick<StoredPending, 'contexto'>): string => contexto?.programada?.para ?? '';

/** Si van los ítems guardados: los reemplazan los de `--item` y, salvo en la E, `--monto`. */
export const keepsItems = ({ servicio }: Pick<StoredPending, 'servicio'>, { flags }: ScheduledEdit): boolean =>
  flags.items === undefined && (servicio === 'wsfex' || flags.montoTotal === undefined);

/** Si el receptor es el mismo: sigue siendo el del cliente guardado con que se programó. */
export const keepsReceiver = ({ servicio }: Pick<StoredPending, 'servicio'>, { flags }: ScheduledEdit): boolean =>
  flags.cliente === undefined &&
  // En la E el receptor es su nombre; en las demás, su documento.
  !(servicio === 'wsfex' && flags.receptorNombre !== undefined) &&
  !('numeroDocumento' in flags && flags.numeroDocumento !== undefined) &&
  !('tipoDocumento' in flags && flags.tipoDocumento !== undefined);

/**
 * Lo guardado, como el archivo de `--cargar` sobre el que van los flags de `edit`. `stored`: los ítems guardados, si
 * alguno lleva el precio del día.
 */
export function entryToEdit(pending: StoredPending, edit: ScheduledEdit, stored: readonly StoredItem[]): Entry {
  const { contexto, servicio } = pending;
  const { flags, repeats, withoutEmail } = edit;
  const { email, serie } = contexto?.programada ?? {};
  const saved = expected(pending.entrada, 'lo que se cargó del programado');
  const priced = keepsItems(pending, edit) ? withPricesToEdit(pending, stored) : saved;
  const dated = serie ? withDates(priced, servicio, writtenDates(datesInSeries(serie, serie.mes))) : priced;
  // Lo que se repite va con la cotización oficial de cada mes: la escrita no sirve.
  const dropsRate = repeats === true && serie === undefined;

  return {
    ...without(
      dated,
      (key) =>
        // La fecha es la del día en que sale, y el PDF lo decide el email.
        key === 'fechaComprobante' ||
        (key === 'pdf' && (email !== undefined || flags.email !== undefined)) ||
        (key === 'cotizacionMoneda' && dropsRate) ||
        (flags.cliente !== undefined && RECEIVER_KEYS[servicio].has(key)),
    ),
    ...(email && !withoutEmail
      ? { email: [...email.para], ...(email.asunto === undefined ? {} : { asunto: email.asunto }) }
      : {}),
  };
}

function withPricesToEdit(
  pending: StoredPending,
  stored: readonly StoredItem[],
): NonNullable<StoredPending['entrada']> {
  try {
    return withPricesOfTheDay(pending, stored)?.entrada ?? expected(pending.entrada, 'lo que se cargó del programado');
  } catch (error) {
    throw error instanceof InputValidationError
      ? new InputValidationError(
          `No se puede cambiar así: ${error.message}.`,
          undefined,
          'Escribí de nuevo los ítems con `--item`.',
        )
      : error;
  }
}

/**
 * Una que se repite tiene escritas todas sus fechas, también las que salieron de la del comprobante. Esas no se dan por
 * escritas: si cambia el día, se vuelven a calcular, como al programarla.
 */
function writtenDates({ fecha, servicioDesde, servicioHasta, vencimientoPago }: ScheduledDates): ScheduledDates {
  const isPeriodOfDay = servicioDesde === fecha && servicioHasta === fecha;
  const dueByDefault = servicioHasta !== undefined && servicioHasta > fecha ? servicioHasta : fecha;

  return {
    fecha,
    ...(isPeriodOfDay ? {} : { servicioDesde, servicioHasta }),
    ...(vencimientoPago === dueByDefault ? {} : { vencimientoPago }),
  };
}

/** Los ítems que quedaron como estaban, otra vez vinculados al guardado del que salieron. */
export function relinkItems(
  items: readonly VoucherItemInput[] | undefined,
  { contexto, moneda = '' }: Pick<StoredPending, 'contexto' | 'moneda'>,
): VoucherItemInput[] | undefined {
  const ids = contexto?.programada?.preciosDelDia;

  return withSavedItems(items, contexto?.itemsGuardados)?.map((item, position) => {
    const id = ids?.[position];

    return id ? { ...item, savedItem: { id, storedPrice: { currency: moneda, ref: item.description } } } : item;
  });
}

/** El que reemplaza a `before`: `after`, armado como uno nuevo, y si los dos se repiten, en la misma serie. */
export function editedScheduled(before: StoredPending, after: QueuedPending): QueuedPending {
  const { contexto } = after;
  const serie = before.contexto?.programada?.serie;
  const programada = contexto?.programada;

  return serie && programada?.serie
    ? {
        ...after,
        contexto: { ...contexto, programada: { ...programada, serie: editedSeries(serie, programada.serie.primero) } },
      }
    : after;
}

/** Las fechas con que sale, también las que no se escribieron. */
function effectiveDates(pending: Scheduled): ScheduledDates {
  const { entrada, servicio, tipo } = pending;
  const para = paraOf(pending);
  const day = isoDateToArcaDate(para);

  if (servicio === 'wsfe') {
    const kind = expected(getVoucherKindByArcaType(tipo), 'el tipo del programado');
    const { input } = resolveBillingInput({
      defaults: {},
      file: parseBillingJsonInput(entrada),
      flags: { emitir: true },
      now: arcaDateToInstant(day),
      shortcut: kind.shortcut,
    });
    const { paymentDueDate, serviceEndDate, serviceStartDate } = resolveBillingDateRange(input, kind, day);

    return {
      fecha: para,
      servicioDesde: isoDate(serviceStartDate),
      servicioHasta: isoDate(serviceEndDate),
      vencimientoPago: isoDate(paymentDueDate),
    };
  }

  const { fechaPago, tipoExpo } = readExportJsonInput(entrada);
  const isNote = isExportNote(expected(getExportVoucherKindByArcaType(tipo), 'el tipo del programado'));
  const written = fechaPago?.trim() ? parseArgentineDateInputAsArcaDate(fechaPago, arcaDateToInstant(day)) : undefined;

  return {
    fecha: para,
    vencimientoPago:
      isoDate(written) ?? (exportTypeTakesPaymentDate(resolveExportType(tipoExpo), isNote) ? para : undefined),
  };
}

/** Lo que no se compara: lo que decide otro dato, o no queda guardado en uno programado. */
type NotCompared =
  | 'cliente'
  | 'cuenta'
  | 'dia'
  | 'domicilioCliente'
  | 'emitir'
  | 'fechaComprobante'
  | 'guardarCliente'
  | 'idSolicitud'
  | 'numero'
  | 'pdf'
  | 'previsualizar';

/** Un dato que puede cambiar, con las claves de `--cargar` y las del `--json` de uno programado. */
export type ScheduledFact =
  | 'preciosDelDia'
  | 'programadaPara'
  | 'proximas'
  | 'repetir'
  | 'total'
  | Exclude<keyof BillingJsonInput | keyof ExportJsonInput, 'monto' | 'montoTotal' | NotCompared>;

/** Qué cambia. `antes` y `ahora`, como van en el JSON; `null` si no hay. */
export interface ScheduledChange {
  readonly ahora: unknown;
  readonly antes: unknown;
  readonly dato: ScheduledFact;
}

type Facts = Readonly<Partial<Record<ScheduledFact, unknown>>>;

function factsOf(pending: Pick<StoredPending, 'moneda' | 'totalCentavos'> & Scheduled): Facts {
  const { contexto, entrada, moneda, servicio, totalCentavos } = pending;
  const programada = contexto?.programada;
  const { servicioDesde, servicioHasta, vencimientoPago } = effectiveDates(pending);

  return {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- las claves de `entrada` son las de `--cargar`
    ...(entrada as Facts),
    asunto: programada?.email?.asunto,
    codigoMoneda: moneda,
    email: programada?.email?.para,
    fechaPago: servicio === 'wsfex' ? vencimientoPago : undefined,
    preciosDelDia: programada?.preciosDelDia !== undefined,
    programadaPara: programada?.para,
    proximas: programada?.serie && upcomingDates(programada).map(({ fecha }) => fecha),
    repetir: programada?.serie && MONTHLY,
    servicioDesde,
    servicioHasta,
    total: totalCentavos === undefined ? undefined : fromCents(totalCentavos),
    vencimientoPago: servicio === 'wsfe' ? vencimientoPago : undefined,
  };
}

/** Qué cambia entre lo que estaba programado y lo que se va a guardar, en el orden de `facts`. */
export function scheduledChanges(
  before: StoredPending,
  after: QueuedPending,
  facts: readonly ScheduledFact[],
): readonly ScheduledChange[] {
  const [old, next] = [factsOf(before), factsOf(after)];

  return facts
    .map((dato) => ({ ahora: next[dato] ?? null, antes: old[dato] ?? null, dato }))
    .filter(({ ahora, antes }) => JSON.stringify(ahora) !== JSON.stringify(antes));
}
