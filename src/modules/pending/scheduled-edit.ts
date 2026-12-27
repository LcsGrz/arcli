import { arcaDateToInstant, isoDateToArcaDate, parseArgentineDateInputAsArcaDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { expected } from '../../lib/objects/expected';
import { resolveBillingDateRange } from '../billing/billing.date-range';
import { defaultPaymentDueDate, shouldSendPaymentDueDate } from '../billing/billing.dates';
import { type BillingFlags, resolveBillingInput } from '../billing/billing.input';
import { type BillingJsonInput, parseBillingJsonInput } from '../billing/billing.json-input';
import type { BillingCommandInput } from '../billing/billing.schemas';
import { getExportVoucherKindByArcaType, isExportNote } from '../catalog/export-kinds';
import { getVoucherKindByArcaType } from '../catalog/voucher-kind-map';
import { resolveExportType } from '../export/export.catalogs';
import { exportTypeTakesPaymentDate } from '../export/export.dates';
import type { ExportFlags } from '../export/export.input';
import { type ExportJsonInput, readExportJsonInput } from '../export/export.json-input';
import { withSavedItems } from '../export/export.pending';
import { isSameExportCountry } from '../export/export.same';
import { lineFromSaved } from '../interactive/saved-item-lines';
import type { StoredItem } from '../items/item-store';
import { voucherItemsOf } from '../items/saved-items';
import type { VoucherItemInput } from '../vouchers/voucher-item';
import { fromCents, isoDate } from '../vouchers/voucher-record.values';

import type { QueuedPending, ScheduledDates, StoredPending } from './pending-store';
import { withPricesOfTheDay } from './scheduled';
import { type RatedPending, unusedRateOf } from './scheduled-rate';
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

type EntryKey = keyof BillingJsonInput | keyof ExportJsonInput;
type Entry = Readonly<Record<string, unknown>>;
type Scheduled = Pick<StoredPending, 'contexto' | 'entrada' | 'servicio' | 'tipo'>;

/** Lo que depende de quién es el receptor en cada servicio: con otro cliente guardado, va todo lo suyo. */
const RECEIVER_KEYS: Readonly<Record<StoredPending['servicio'], ReadonlySet<EntryKey>>> = {
  wsfe: new Set<keyof BillingJsonInput>([
    // La cuenta de cobro de una FCE puede ser la habitual del cliente.
    'aliasCbu',
    'cbu',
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

const isRateAmounts = ({ flags }: ScheduledEdit): boolean => 'alicuotas' in flags && flags.alicuotas !== undefined;

/** Si van los ítems guardados: los reemplazan los de `--item` y, salvo en la E, `--monto` o `--alicuota` con montos. */
export const keepsItems = ({ servicio }: Pick<StoredPending, 'servicio'>, edit: ScheduledEdit): boolean =>
  edit.flags.items === undefined &&
  (servicio === 'wsfex' || (edit.flags.montoTotal === undefined && !isRateAmounts(edit)));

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
  // Lo que se repite va con la cotización oficial de cada mes, y una E de servicios, con la de ese día: la escrita no sirve.
  const dropsRate =
    (repeats === true && serie === undefined) || unusedRateOf(withRateFlags(pending, edit)) !== undefined;

  const dropped = droppedByEdit(pending, edit);

  return {
    ...without(
      withoutAssociatedType(dated, edit),
      (key) =>
        // La fecha es la del día en que sale, y el PDF lo decide el email.
        key === 'fechaComprobante' ||
        (key === 'pdf' && (email !== undefined || flags.email !== undefined)) ||
        (key === 'cotizacionMoneda' && dropsRate) ||
        dropped.has(key),
    ),
    ...(email && !withoutEmail
      ? { email: [...email.para], ...(email.asunto === undefined ? {} : { asunto: email.asunto }) }
      : {}),
  };
}

/** Lo que decide si ARCA acepta una cotización escrita, como queda. */
const withRateFlags = ({ entrada, moneda, servicio, tipo }: StoredPending, { flags }: ScheduledEdit): RatedPending => ({
  entrada: { ...entrada, ...('tipoExpo' in flags && flags.tipoExpo !== undefined ? { tipoExpo: flags.tipoExpo } : {}) },
  moneda: flags.codigoMoneda ?? moneda,
  servicio,
  tipo,
});

/**
 * Lo guardado que ya no vale con lo que se pide, además de lo que descarta un flag sobre `--cargar`. Lo guardado tiene
 * escrito también lo que se resolvió solo, que en uno nuevo saldría de lo que ahora cambia.
 */
function droppedByEdit(pending: StoredPending, edit: ScheduledEdit): ReadonlySet<string> {
  const { servicio, tipo } = pending;
  const { flags } = edit;
  const isBilling = servicio === 'wsfe';
  const becomesProducts = 'concepto' in flags && flags.concepto === 'productos';
  const kind = getVoucherKindByArcaType(tipo);
  const discards: ReadonlyArray<readonly [when: boolean, keys: Iterable<EntryKey>]> = [
    [flags.cliente !== undefined, RECEIVER_KEYS[servicio]],
    // El ID impositivo es del país: con otro destino, el guardado no va (al cargar un archivo, sí).
    [isOtherDestination(pending, edit), ['idImpositivo']],
    // La de una nota E sale de su asociado.
    [isOtherAssociated(pending, edit), ['actividad']],
    // Como al programarlo sin `--monto`: el total es la suma.
    [isRateAmounts(edit), ['items', 'montoTotal']],
    [isBilling && flags.items !== undefined, ['alicuotas', 'importeExento', 'importeNoGravado']],
    [becomesProducts, ['servicioDesde', 'servicioHasta']],
    [
      becomesProducts && kind !== null && !shouldSendPaymentDueDate({ concept: 'productos' }, kind),
      ['vencimientoPago'],
    ],
  ];

  return new Set(discards.flatMap(([when, keys]) => (when ? [...keys] : [])));
}

/** Si los flags dicen otro país de destino que el guardado. */
function isOtherDestination({ entrada }: Pick<StoredPending, 'entrada'>, { flags }: ScheduledEdit): boolean {
  const next = 'paisDestino' in flags ? flags.paisDestino : undefined;
  const saved = entrada && 'paisDestino' in entrada ? entrada.paisDestino : undefined;

  return next !== undefined && saved !== undefined && !isSameExportCountry(String(next), String(saved));
}

/** Si los flags dicen otro comprobante asociado que el guardado. */
function isOtherAssociated({ entrada }: Pick<StoredPending, 'entrada'>, { flags }: ScheduledEdit): boolean {
  const { comprobanteAsociado: next } = flags;
  const saved = entrada && 'comprobanteAsociado' in entrada ? entrada.comprobanteAsociado : undefined;

  return (['atajo', 'numero', 'puntoVenta', 'tipo'] as const).some(
    (key) => next?.[key] !== undefined && next[key] !== saved?.[key],
  );
}

/**
 * Sin el tipo del asociado, si se escribió su atajo y ahora es otro: `fa` puede ser el común o el sujeto a retención, y
 * cuál es lo dijo ARCA para el anterior (`checkAssociatedInArca`).
 */
function withoutAssociatedType(entry: NonNullable<StoredPending['entrada']>, edit: ScheduledEdit): object {
  const { comprobanteAsociado: saved } = entry;

  return saved?.atajo !== undefined && isOtherAssociated({ entrada: entry }, edit)
    ? { ...entry, comprobanteAsociado: { ...saved, tipo: undefined } }
    : entry;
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

  return {
    fecha,
    ...(isPeriodOfDay ? {} : { servicioDesde, servicioHasta }),
    ...(vencimientoPago === defaultPaymentDueDate(fecha, servicioHasta) ? {} : { vencimientoPago }),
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

/**
 * Los ítems de lo programado como se escriben de nuevo, los guardados otra vez vinculados: con `--item "@…"` el que
 * llevaba el precio de ese día lo sigue llevando.
 */
export function writtenScheduledItems(
  pending: StoredPending,
  stored: readonly StoredItem[],
): VoucherItemInput[] | undefined {
  const { contexto, entrada, servicio } = pending;
  const { items } = servicio === 'wsfex' ? readExportJsonInput(entrada) : parseBillingJsonInput(entrada);

  if (!items) {
    return undefined;
  }

  const daily = contexto?.programada?.preciosDelDia;

  return voucherItemsOf(items, stored).map((item, position) => {
    const id = daily?.[position] ?? contexto?.itemsGuardados?.[position];
    const saved = stored.find((candidate) => candidate.id === id);

    if (!saved) {
      return item;
    }

    const line = lineFromSaved(saved, stored);

    // Con el precio de ese día, el de la lista; con uno escrito, el escrito, si sigue siendo ese ítem.
    if (daily?.[position]) {
      return { ...line, quantity: item.quantity };
    }

    return line.description === item.description && line.unit === item.unit
      ? { ...item, savedItem: { commandRef: expected(line.savedItem, 'el ítem guardado').commandRef, id: saved.id } }
      : item;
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

/** La entrada de A, B, C o FCE que da lo guardado, como se lee el día en que sale. */
export function scheduledBillingInput(pending: Scheduled): BillingCommandInput {
  const { shortcut } = expected(getVoucherKindByArcaType(pending.tipo), 'el tipo del programado');

  return resolveBillingInput({
    defaults: {},
    file: parseBillingJsonInput(pending.entrada),
    flags: { emitir: true },
    now: arcaDateToInstant(isoDateToArcaDate(paraOf(pending))),
    shortcut,
  }).input;
}

/** Las fechas con que sale, también las que no se escribieron. */
function effectiveDates(pending: Scheduled): ScheduledDates {
  const { entrada, servicio, tipo } = pending;
  const para = paraOf(pending);
  const day = isoDateToArcaDate(para);

  if (servicio === 'wsfe') {
    const kind = expected(getVoucherKindByArcaType(tipo), 'el tipo del programado');
    const input = scheduledBillingInput(pending);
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

/** Todo lo que tiene uno programado, sin lo que no dice nada. */
export function scheduledFacts(
  pending: Parameters<typeof factsOf>[0],
  facts: readonly ScheduledFact[],
): readonly ScheduledChange[] {
  const values = factsOf(pending);

  return facts
    .map((dato) => ({ ahora: values[dato] ?? null, antes: null, dato }))
    .filter(({ ahora }) => ahora !== null && ahora !== false && ahora !== '');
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
