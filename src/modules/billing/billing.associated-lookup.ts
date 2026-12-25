import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { causeDetails } from '../../lib/errors/error-summary';
import { errorText } from '../../lib/files/file-error';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { portableShellArgument } from '../../lib/shell/shell-argument';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { formatMoneyLabel } from '../catalog/labels';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import {
  getVoucherKindByArcaType,
  haveSameShortcut,
  isFceInvoice,
  isNote,
  isWithheld,
  noteSide,
  voucherKindsOf,
} from '../catalog/voucher-kind-map';
import { formatVoucherSubject, formatVoucherWithArticle } from '../catalog/voucher-names';
import type { FacturaA } from '../catalog/voucher-values';
import { FCE_REGISTRY_STATE_LABELS, type FceRegistryGateway, type FceRegistryState } from '../fce/fce-registry';
import type { ParametersGateway } from '../parameters/parameters';
import { isForeignAssociated } from '../vouchers/associated-voucher.merge';
import { type IssuedVoucher, type VoucherHistoryGateway, VoucherQueryError } from '../vouchers/voucher-history';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { toCents, toSixDecimals } from '../vouchers/voucher-record.values';

import type { BillingCommandInput } from './billing.schemas';
import type { BillingService } from './billing.service';
import type { BillingRuntime } from './billing.types.internal';
import { billingVoucherKind } from './billing.voucher-kind';
import type { VoucherRequest, VoucherRequestAssociated } from './voucher-request';

/** `la factura A 00003-00000012`, para usar dentro de una frase. */
function describeAssociated(arcaType: number, pointOfSale: number, number: number): string {
  const kind = getVoucherKindByArcaType(arcaType);
  const name = kind ? formatVoucherWithArticle(kind) : `el comprobante tipo ${arcaType}`;

  return `${name} ${formatVoucherNumber(pointOfSale, number)}`;
}

/** El total del asociado para una frase: `la factura C 00003-00000045, de $ 120.000`. */
function describeTotal(associatedLabel: string, total: number, currency: string | undefined): string {
  return `${associatedLabel}, de ${formatMoneyLabel(total, currency)}`;
}

/**
 * El error de una NC que supera a su asociado, igual en A, B, C, FCE y E, con la sugerencia de anularlo entero.
 * `associatedLabel` es el asociado con articulo, letra y numero: `la factura C 00003-00000045`.
 */
export function creditNoteOverTotalError(options: {
  readonly associatedCurrency?: string;
  readonly associatedLabel: string;
  readonly associatedTotal: number;
  readonly noteCurrency: string;
  readonly noteTotal: number;
}): InputValidationError {
  const { associatedCurrency, associatedLabel, associatedTotal, noteCurrency, noteTotal } = options;

  return new InputValidationError(
    `La nota de crédito por ${formatMoneyLabel(noteTotal, noteCurrency)} no puede superar el total de ${describeTotal(associatedLabel, associatedTotal, associatedCurrency ?? noteCurrency)}.`,
    undefined,
    `Para anularla entera usá \`--monto ${portableShellArgument(formatArgentineAmountInput(associatedTotal))}\`.`,
  );
}

/**
 * El tope de la NC, uno solo para A, B, C, FCE y la E, al validar y al preguntar en el asistente. Cuando aplica (no sobre
 * otra NC ni en otra moneda) lo decide cada uno.
 */
export function isCreditNoteOverTotal(noteTotal: number, associatedTotal: number): boolean {
  return noteTotal > associatedTotal;
}

/** El mismo aviso en el paso del monto del asistente: `No puede superar el total de la factura C 00003-00000045, de $ 120.000.` */
export function creditNoteOverTotalHint(associatedLabel: string, total: number, currency?: string): string {
  return `No puede superar el total de ${describeTotal(associatedLabel, total, currency)}.`;
}

/**
 * Propia: ARCA solo observa una NC que supera al asociado (10237, WSFEv1 v4.7) y la aprueba igual; en WSFEX no hay
 * control. El tope de la NC, con el mismo criterio que las notas E: solo si van en la misma moneda, porque en otra moneda los
 * totales no se comparan.
 *
 * @internal Exportado para los tests.
 */
export function assertCreditNoteWithinAssociated(options: {
  readonly associated: Pick<IssuedVoucher, 'currency' | 'total'>;
  readonly associatedLabel: string;
  readonly note: { readonly currencyCode: string; readonly total: number };
}): void {
  const { associated, associatedLabel, note } = options;
  const associatedCurrency = associated.currency?.trim().toUpperCase();

  if (associatedCurrency && associatedCurrency !== note.currencyCode.trim().toUpperCase()) {
    return;
  }

  if (isCreditNoteOverTotal(note.total, associated.total)) {
    throw creditNoteOverTotalError({
      associatedCurrency: associated.currency,
      associatedLabel,
      associatedTotal: associated.total,
      noteCurrency: note.currencyCode,
      noteTotal: note.total,
    });
  }
}

/**
 * Lo que una nota FCE tiene que compartir con su asociado, segun el manual (WSFEv1 v4.7, sin probar en testing: hace
 * falta un escenario FCE con otro receptor o moneda):
 * - la moneda, o pesos para ajustar una diferencia de cambio (10181);
 * - emisor y receptor (10183; el emisor ya lo controla la 10155 en `resolveAssociatedVouchers`);
 * - la fecha del asociado, si se paso `--afecha` (10160: "con la misma fecha informada en el asociado").
 */
function assertFceNoteMatchesAssociated(options: {
  readonly associated: Pick<IssuedVoucher, 'currency' | 'date' | 'documentNumber'>;
  readonly associatedLabel: string;
  readonly note: { readonly currencyCode: string; readonly date?: string; readonly documentNumber: number };
  readonly voucherKind: VoucherKindDefinition;
}): void {
  const { associated, associatedLabel, note, voucherKind } = options;
  const subject = formatVoucherWithArticle(voucherKind);
  const associatedCurrency = associated.currency?.trim().toUpperCase();
  const noteCurrency = note.currencyCode.trim().toUpperCase();

  if (associatedCurrency && noteCurrency !== associatedCurrency && noteCurrency !== ARCA_LOCAL_CURRENCY_CODE) {
    throw new InputValidationError(
      `${formatVoucherSubject(voucherKind)} va en la moneda de ${associatedLabel} (${associatedCurrency}) o en pesos, no en ${noteCurrency}: ARCA la rechaza (error 10181).`,
      undefined,
      `Usá \`--moneda ${associatedCurrency}\`, o pesos si ajusta una diferencia de cambio.`,
    );
  }

  if (associated.documentNumber !== note.documentNumber) {
    throw new InputValidationError(
      `${formatVoucherSubject(voucherKind)} tiene que ir al mismo receptor que ${associatedLabel} (${associated.documentNumber}), no a ${note.documentNumber}: ARCA la rechaza (error 10183).`,
      undefined,
      `Usá \`--cuit ${associated.documentNumber}\`.`,
    );
  }

  if (note.date && note.date !== associated.date) {
    throw new InputValidationError(
      `La fecha del asociado (${formatArcaDateAsArgentineDate(note.date)}) no es la de ${associatedLabel} en ARCA (${formatArcaDateAsArgentineDate(associated.date)}): en ${subject} ARCA la rechaza (error 10160).`,
      undefined,
      `Usá \`--afecha ${formatArcaDateAsArgentineDate(associated.date)}\`, o sacala y ARCLI la toma de ARCA.`,
    );
  }
}

/** Si el total del asociado es tope de la nota: solo en una NC y, como en la E, no si ajusta otra NC. */
function capsCreditNote(voucherKind: VoucherKindDefinition, associatedArcaType: number | undefined): boolean {
  const associatedKind = associatedArcaType === undefined ? undefined : getVoucherKindByArcaType(associatedArcaType);

  return noteSide(voucherKind) === 'credito' && noteSide(associatedKind) !== 'credito';
}

/**
 * Si hay que consultar el asociado en ARCA antes de emitir la nota: que exista, el tope de una NC y la fecha de una
 * nota FCE sin `--afecha`. Solo se consultan comprobantes propios; el de otro CUIT no se puede leer.
 */
function shouldLookUpAssociated(
  input: BillingCommandInput,
  voucherKind: VoucherKindDefinition,
  emitterCuit: number,
): boolean {
  const associated = input.associatedVoucher;

  if (!isNote(voucherKind) || !associated?.numero || !associated.puntoVenta) {
    return false;
  }

  return !isForeignAssociated(associated.cuit, emitterCuit);
}

/**
 * El asociado en la solicitud de una nota con numero y punto de venta: `resolveAssociatedVouchers` lo arma siempre o
 * falla con un error de entrada. Si falta, el que llama esta mal armado; no es un error de quien usa ARCLI.
 */
function associatedReference(payload: Pick<VoucherRequest, 'CbtesAsoc'>): VoucherRequestAssociated {
  const reference = payload.CbtesAsoc?.[0];

  if (!reference) {
    throw new Error('La solicitud de la nota no tiene su comprobante asociado: buildVoucherPayload tenía que armarlo.');
  }

  return reference;
}

/**
 * Mas estricta que ARCA: en A, B y C un asociado que no existe es una observacion (10041, WSFEv1 v4.7), en FCE un
 * rechazo (10160). El asociado propio no existe en ARCA. Mismo error que en las notas E: ARCA testing llega a aprobar una nota A, B
 * o C asociada a un comprobante que no existe.
 */
function missingAssociatedVoucherError(associatedLabel: string, reason?: string): InputValidationError {
  return new InputValidationError(
    `ARCA no tiene ${associatedLabel}${reason ? `, así que ${reason}` : ''}.`,
    undefined,
    'Revisá `--ar`, `--apv` y `--ac`: el asociado tiene que ser un comprobante tuyo ya emitido.',
  );
}

/**
 * De donde es el punto de venta de un asociado que ARCA no tiene:
 * - `web-service`: uno de los puntos de venta de web service del emisor. Ahi el comprobante tendria que estar, asi
 *   que casi seguro es un numero mal escrito.
 * - `other`: no es de web service (Comprobantes en linea, controlador fiscal, otro sistema). `FECompConsultar` no
 *   ve esos comprobantes y ARCA los acepta como asociados (10041 solo controla los de un punto de venta electronico;
 *   10211 y 10212 prevén los de controlador fiscal o FactuWeb).
 * - `unknown`: ARCA no respondio y no se sabe.
 */
export type AssociatedPointOfSaleOrigin = 'other' | 'unknown' | 'web-service';

/**
 * Clasifica el punto de venta con `FEParamGetPtosVenta`, que lista solo los de web service (CAE y CAEA). En testing
 * esa lista viene vacia ("Sin Resultados", 602), asi que si no hay lista se mira si ARCA tiene comprobantes de ese
 * tipo en ese punto de venta (`FECompUltimoAutorizado`): si tiene, es de web service.
 *
 * Con `queryFailed` (ARCA contesto con un error, no con el 602) solo vale la lista con datos: que no haya ultimo
 * numero no alcanza para decir que es de otro sistema.
 */
export async function classifyAssociatedPointOfSale(options: {
  readonly history: Pick<VoucherHistoryGateway, 'getLastNumber'>;
  readonly pointOfSale: number;
  readonly queryFailed?: boolean;
  readonly salesPoints?: Pick<ParametersGateway, 'getSalesPoints'>;
  readonly voucherType: number;
}): Promise<AssociatedPointOfSaleOrigin> {
  const { history, pointOfSale, queryFailed, salesPoints, voucherType } = options;
  let listed: readonly number[] | undefined;

  try {
    listed = salesPoints ? (await salesPoints.getSalesPoints()).map((point) => point.number) : undefined;
  } catch {
    listed = undefined;
  }

  if (listed && listed.length > 0) {
    return listed.includes(pointOfSale) ? 'web-service' : 'other';
  }

  if (queryFailed) {
    return 'unknown';
  }

  try {
    if ((await history.getLastNumber(pointOfSale, voucherType)) > 0) {
      return 'web-service';
    }
  } catch {
    return 'unknown';
  }

  return listed ? 'other' : 'unknown';
}

/** `No se pudo consultar la factura C 00050-00000015 en ARCA (600 …)`: ARCA contesto con un error. */
export function describeFailedVoucherQuery(label: string, reason: string): string {
  return `No se pudo consultar ${label} en ARCA (${reason})`;
}

/**
 * El aviso de un asociado que ARCA no tiene (o que no se pudo consultar) en un punto de venta que no es de web service (o que no se pudo
 * clasificar): la nota sigue, sin controlar su tope, y si falta la fecha se recuerda la 10211. Lo usan los flags y el
 * modo interactivo.
 */
function missingAssociatedWarning(options: {
  readonly hasDate: boolean;
  readonly isCreditNote: boolean;
  readonly label: string;
  readonly origin: Exclude<AssociatedPointOfSaleOrigin, 'web-service'>;
  readonly pointOfSale: number;
  /** El motivo, si ARCA contesto con un error: no se puede decir que no lo tiene. */
  readonly queryReason?: string;
}): string {
  const { hasDate, isCreditNote, label, origin, pointOfSale, queryReason } = options;
  const where =
    origin === 'other'
      ? `el punto de venta ${pointOfSale} no es de web service`
      : `no se pudo consultar si el punto de venta ${pointOfSale} es de web service`;

  return [
    `${queryReason === undefined ? `No se encontró ${label} en ARCA` : describeFailedVoucherQuery(label, queryReason)} y ${where}: si es de Comprobantes en línea, de un controlador fiscal o de otro sistema, está bien; si no, revisá \`--ar\`, \`--apv\` y \`--ac\`.`,
    ...(isCreditNote ? ['No se pudo controlar que la nota de crédito no lo supere.'] : []),
    ...(hasDate
      ? []
      : ['Si es de un controlador fiscal o de FactuWeb, ARCA pide su fecha (error 10211): pasala con `--afecha`.']),
  ].join(' ');
}

/**
 * El asociado existe en ARCA (vino con su numero y su CAE), pero no se pudo leer: no es de otro sistema ni un error
 * pasajero. La nota sigue, con lo que quedo sin controlar; sin la fecha, una FCE frena.
 */
function unreadableAssociated(options: {
  readonly arcaType: number;
  readonly error: VoucherQueryError;
  readonly label: string;
  readonly needsDate: boolean;
  readonly voucherKind: VoucherKindDefinition;
}): string {
  const { arcaType, error, label, needsDate, voucherKind } = options;
  const what = `ARCLI no pudo leer los datos de ${label}, que existe en ARCA`;

  if (needsDate) {
    throw new InputValidationError(
      `${what}: no se puede tomar su fecha.`,
      causeDetails(error),
      'Pasá la fecha del asociado con `--afecha <fecha>`.',
    );
  }

  const unchecked = [
    ...(voucherKind.isElectronicCredit ? ['que coincidan la moneda, el receptor y la fecha'] : []),
    ...(capsCreditNote(voucherKind, arcaType) ? ['que la nota de crédito no lo supere'] : []),
  ];

  return unchecked.length > 0 ? `${what}: queda sin controlar ${joinWithAnd(unchecked)}.` : `${what}.`;
}

/** El asociado de una nota, para saber si el que se leyo es el de la entrada. */
export interface AssociatedReference {
  readonly arcaType: number;
  readonly number: number;
  readonly pointOfSale: number;
}

/** Lo que dice ARCA del asociado, sin lo que hace frenar a cualquier nota. */
type AssociatedAnswer =
  | {
      /** El error de ARCA, para el codigo de su causa. */
      readonly error?: VoucherQueryError;
      /** No esta en ARCA (o contesto con un error) y su punto de venta no es de web service, o no se sabe. */
      readonly origin: Exclude<AssociatedPointOfSaleOrigin, 'web-service'>;
      /** El motivo, si ARCA contesto con un error en lugar de decir que no existe. */
      readonly queryReason?: string;
    }
  /** Existe, pero no se pudo leer (`VoucherQueryError.exists`). */
  | { readonly unreadable: VoucherQueryError }
  | {
      /**
       * Sacado de lo guardado en esta computadora, con cuándo se guardó (ISO UTC): no es una respuesta de ARCA, así
       * que la vista previa no lo toma como tal (ver `verifyStoredAssociated`).
       */
      readonly stored?: { readonly savedAt: string };
      readonly voucher: IssuedVoucher;
    };

/**
 * El asociado que ya consulto quien llama (el asistente): si es el de la entrada, no se consulta de nuevo. Si salió de
 * lo guardado (`stored`), sí: lo guardado no es la respuesta de ARCA.
 */
export type ReadAssociated = AssociatedAnswer & AssociatedReference;

/** La consulta: ademas, que falte en un punto de venta de web service o que ARCA no haya respondido. */
type AssociatedLookup = AssociatedAnswer | { readonly missing: true } | { readonly unanswered: unknown };

export interface CheckedAssociated {
  readonly input: BillingCommandInput;
  /** Si ARCA no respondio, contesto con un error o no tiene el asociado, y la nota igual se puede emitir: el asociado y el tope de la NC quedan sin controlar. */
  readonly warnings: readonly string[];
}

/** El motivo de un fallo de ARCA, para otra frase. */
export function reasonOf(error: unknown): string {
  if (error instanceof VoucherQueryError) {
    return error.reason;
  }

  return error instanceof Error ? errorText(error) : 'error desconocido';
}

/**
 * Lo que se controla contra el asociado propio de una nota A, B, C o FCE, con una sola consulta a ARCA antes de la
 * vista previa (o ninguna, si quien llama ya lo leyo: `read`): que exista, que una NC no supere su total y, en una nota FCE sin `--afecha`, su fecha. Devuelve la
 * entrada con esa fecha, asi la vista previa la muestra y la emision no vuelve a consultar.
 *
 * Si ARCA no tiene el asociado y su punto de venta es de web service del emisor, frena como en las notas E: es casi
 * seguro un numero mal escrito. Si el punto de venta no es de web service (Comprobantes en linea, controlador
 * fiscal), sigue con un aviso; la nota FCE sin fecha frena pidiendo `--afecha`. Si ARCA no responde, la nota FCE sin
 * fecha no se puede armar y frena; el resto sigue con un aviso y ARCA decide al emitir.
 *
 * Si existe y no se pudo leer (`VoucherQueryError.exists`), sigue con un aviso (`unreadableAssociated`).
 *
 * Si ARCA contesta con un error (`VoucherQueryError`) no se sabe si existe: no frena como "ARCA no tiene". Pero no se
 * sabe con que contesta para un punto de venta de otro sistema, asi que se lo clasifica igual: si no es de web
 * service sigue como si no estuviera, con el motivo en el texto, y si lo es o no se puede saber, como si no respondiera.
 */
export async function checkAssociatedInArca(options: {
  /** `emisor.facturaA`: sin configurar, el asociado `fa` es el 1 y el 51 se busca solo si no está. */
  readonly facturaA?: FacturaA;
  readonly gateway: Pick<VoucherHistoryGateway, 'getLastNumber' | 'getVoucher'>;
  readonly input: BillingCommandInput;
  /** El ya consultado: se controla igual, sin volver a consultar, si es el de la entrada. */
  readonly read?: ReadAssociated;
  readonly runtime: BillingRuntime;
  readonly salesPoints?: Pick<ParametersGateway, 'getSalesPoints'>;
  readonly service: Pick<BillingService, 'buildVoucherPayload'>;
}): Promise<CheckedAssociated> {
  const { facturaA, gateway, input, read, runtime, salesPoints, service } = options;
  const voucherKind = billingVoucherKind(input);
  const associated = input.associatedVoucher;
  const unchanged: CheckedAssociated = { input, warnings: [] };

  if (!voucherKind || !associated || !shouldLookUpAssociated(input, voucherKind, runtime.cuit)) {
    return unchanged;
  }

  // Valida la entrada antes de consultar: si la nota no se puede armar, no hace falta ir a ARCA.
  const payload = service.buildVoucherPayload(input, runtime, voucherKind);
  const written = associatedReference(payload);
  const query = { arcaType: written.Tipo, number: written.Nro, pointOfSale: written.PtoVta };
  // El que ya leyó quien llama dice también cuál de los de su atajo es.
  const known =
    read &&
    isSameReference({ ...read, arcaType: query.arcaType }, query) &&
    haveSameShortcut(read.arcaType, written.Tipo)
      ? read
      : undefined;
  const lookUp = (arcaType: number) => lookUpAssociated({ gateway, query: { ...query, arcaType }, salesPoints });
  const { arcaType, lookup } =
    associated.tipo !== undefined || known
      ? await lookUpKnownType(associated.tipo ?? known?.arcaType ?? written.Tipo, known, lookUp)
      : await lookUpByShortcut({ facturaA, lookUp, query });

  return checkLookedUpAssociated({
    associated,
    // Con `facturaA`, el atajo puede ser cualquiera de los dos: queda escrito cuál, para no volver a preguntarlo.
    input:
      arcaType === written.Tipo && (facturaA === undefined || !withheldOf(arcaType))
        ? input
        : { ...input, associatedVoucher: { ...associated, tipo: arcaType } },
    lookup,
    payload,
    reference: { ...written, Tipo: arcaType },
    voucherKind,
  });
}

interface TypedLookup {
  readonly arcaType: number;
  readonly lookup: AssociatedLookup;
}

async function lookUpKnownType(
  arcaType: number,
  read: ReadAssociated | undefined,
  lookUp: (arcaType: number) => Promise<AssociatedLookup>,
): Promise<TypedLookup> {
  return { arcaType, lookup: read && !isStored(read) && read.arcaType === arcaType ? read : await lookUp(arcaType) };
}

/** El sujeto a retención del mismo atajo, si lo hay. */
const withheldOf = (arcaType: number) => voucherKindsOf(getVoucherKindByArcaType(arcaType)?.shortcut).find(isWithheld);

const existsInArca = (lookup: AssociatedLookup) => 'voucher' in lookup || 'unreadable' in lookup;

/**
 * El asociado escrito con su atajo (`--ac fa`) puede ser el A común o el sujeto a retención, que ARCA numera aparte: vale
 * el que existe, sea cual sea la config de hoy. Si existen los dos, o no se sabe, no se adivina: hay que pasar el código.
 */
async function lookUpByShortcut(options: {
  readonly facturaA: FacturaA | undefined;
  readonly lookUp: (arcaType: number) => Promise<AssociatedLookup>;
  readonly query: AssociatedReference;
}): Promise<TypedLookup> {
  const { facturaA, lookUp, query } = options;
  const first = { arcaType: query.arcaType, lookup: await lookUp(query.arcaType) };
  const withheld = withheldOf(query.arcaType);

  // Quien nunca configuró `emisor.facturaA` no emite los sujetos a retención: el otro se busca solo si este no está.
  if (!withheld || (facturaA === undefined && (existsInArca(first.lookup) || 'unanswered' in first.lookup))) {
    return first;
  }

  const second = { arcaType: withheld.arcaType, lookup: await lookUp(withheld.arcaType) };
  const [found, other] = existsInArca(first.lookup) ? [first, second] : [second, first];

  if (existsInArca(found.lookup) && !existsInArca(other.lookup) && !('unanswered' in other.lookup)) {
    return found;
  }

  if (
    !existsInArca(found.lookup) &&
    (facturaA === undefined || ('missing' in first.lookup && 'missing' in second.lookup))
  ) {
    return first;
  }

  throw ambiguousAssociatedError(query, [first, second]);
}

/** El asociado puede ser cualquiera de los dos: existen ambos, o ARCA no dijo cuál. */
function ambiguousAssociatedError(query: AssociatedReference, lookups: readonly TypedLookup[]): InputValidationError {
  const names = lookups
    .map(({ arcaType }) => describeAssociated(arcaType, query.pointOfSale, query.number))
    .join(' o ');
  const codes = lookups.map(({ arcaType }) => `\`--at ${arcaType}\``).join(' o ');
  const suggestion = `Decí cuál es con su código en lugar de \`--ac\`: ${codes}.`;
  const unanswered = lookups.find(({ lookup }) => 'unanswered' in lookup)?.lookup;

  if (unanswered && 'unanswered' in unanswered) {
    const { unanswered: error } = unanswered;

    return new InputValidationError(
      `No se pudo consultar en ARCA si el comprobante asociado es ${names}: ${reasonOf(error)}`,
      causeDetails(error),
      suggestion,
      error,
    );
  }

  return new InputValidationError(
    lookups.every(({ lookup }) => existsInArca(lookup))
      ? `El comprobante asociado puede ser ${names}: ARCA tiene los dos.`
      : `No se sabe si el comprobante asociado es ${names}: ARCA no tiene ninguno de los dos.`,
    undefined,
    suggestion,
  );
}

function isStored(read: ReadAssociated): boolean {
  return 'voucher' in read && read.stored !== undefined;
}

function isSameReference(left: AssociatedReference, right: AssociatedReference): boolean {
  return left.arcaType === right.arcaType && left.number === right.number && left.pointOfSale === right.pointOfSale;
}

/** Consulta el asociado y, si ARCA no lo tiene o contesta con un error, de donde es su punto de venta. No controla nada. */
async function lookUpAssociated(options: {
  readonly gateway: Pick<VoucherHistoryGateway, 'getLastNumber' | 'getVoucher'>;
  readonly query: AssociatedReference;
  readonly salesPoints?: Pick<ParametersGateway, 'getSalesPoints'>;
}): Promise<AssociatedLookup> {
  const { gateway, query, salesPoints } = options;
  const classifyPointOfSale = (queryFailed: boolean) =>
    classifyAssociatedPointOfSale({
      history: gateway,
      pointOfSale: query.pointOfSale,
      queryFailed,
      salesPoints,
      voucherType: query.arcaType,
    });
  let voucher: IssuedVoucher | undefined;

  try {
    voucher = await gateway.getVoucher(query.number, query.pointOfSale, query.arcaType);
  } catch (error) {
    if (error instanceof VoucherQueryError && error.exists) {
      return { unreadable: error };
    }

    return error instanceof VoucherQueryError && (await classifyPointOfSale(true)) === 'other'
      ? { error, origin: 'other', queryReason: error.reason }
      : { unanswered: error };
  }

  if (voucher) {
    return { voucher };
  }

  const origin = await classifyPointOfSale(false);

  return origin === 'web-service' ? { missing: true } : { origin };
}

/** Lo que se controla con el asociado ya consultado. Ver `checkAssociatedInArca`. */
function checkLookedUpAssociated(options: {
  readonly associated: NonNullable<BillingCommandInput['associatedVoucher']>;
  readonly input: BillingCommandInput;
  readonly lookup: AssociatedLookup;
  readonly payload: ReturnType<BillingService['buildVoucherPayload']>;
  readonly reference: VoucherRequestAssociated;
  readonly voucherKind: VoucherKindDefinition;
}): CheckedAssociated {
  const { associated, input, lookup, payload, reference, voucherKind } = options;
  const label = describeAssociated(reference.Tipo, reference.PtoVta, reference.Nro);
  const needsDate = voucherKind.isElectronicCredit && !associated.fecha;

  if ('unreadable' in lookup) {
    return {
      input,
      warnings: [
        unreadableAssociated({ arcaType: reference.Tipo, error: lookup.unreadable, label, needsDate, voucherKind }),
      ],
    };
  }

  if ('unanswered' in lookup) {
    const { unanswered } = lookup;

    if (needsDate) {
      throw new InputValidationError(
        `No se pudo consultar en ARCA ${label} para tomar su fecha: ${reasonOf(unanswered)}`,
        causeDetails(unanswered),
        'Probá de nuevo en un rato o pasá la fecha del asociado con `--afecha <fecha>`.',
        unanswered,
      );
    }

    const unchecked =
      noteSide(voucherKind) === 'credito' ? `que la nota de crédito no supere ${label}` : `que exista ${label}`;

    return { input, warnings: [`No se pudo verificar en ARCA ${unchecked}: ${reasonOf(unanswered)}`] };
  }

  if ('missing' in lookup) {
    throw missingAssociatedVoucherError(label, needsDate ? 'no se puede tomar su fecha' : undefined);
  }

  if ('origin' in lookup) {
    const { error, origin, queryReason } = lookup;

    if (needsDate) {
      throw new InputValidationError(
        `${
          queryReason === undefined
            ? `No se encontró ${label} en ARCA`
            : `${describeFailedVoucherQuery(label, queryReason)} y el punto de venta ${reference.PtoVta} no es de web service`
        }, así que no se puede tomar su fecha.`,
        error && causeDetails(error),
        'Si es de Comprobantes en línea o de un controlador fiscal, pasá su fecha con `--afecha <fecha>`. Si no, revisá `--ar`, `--apv` y `--ac`.',
      );
    }

    return {
      input,
      warnings: [
        missingAssociatedWarning({
          hasDate: Boolean(associated.fecha),
          isCreditNote: noteSide(voucherKind) === 'credito',
          label,
          origin,
          pointOfSale: reference.PtoVta,
          queryReason,
        }),
      ],
    };
  }

  const { voucher } = lookup;

  if (voucherKind.isElectronicCredit) {
    assertFceNoteMatchesAssociated({
      associated: voucher,
      associatedLabel: label,
      note: { currencyCode: payload.MonId, date: reference.CbteFch, documentNumber: payload.DocNro ?? 0 },
      voucherKind,
    });
  }

  if (capsCreditNote(voucherKind, reference.Tipo)) {
    assertCreditNoteWithinAssociated({
      associated: voucher,
      associatedLabel: label,
      note: { currencyCode: payload.MonId, total: payload.ImpTotal },
    });
  }

  if (!needsDate) {
    return { input, warnings: [] };
  }

  return {
    input: { ...input, associatedVoucher: { ...associated, fecha: formatArcaDateAsArgentineDate(voucher.date) } },
    warnings: [],
  };
}

/*
 * LIBRO-1 PR 3b (decisión 11): lo que se compara al verificar el asociado guardado (`verifyStoredAssociated`). Solo
 * cuenta lo que, guardado lo de ARCA, la base corrige; si no, cada nota repetiría el aviso y la consulta:
 * - un dato que ARCA no informa no cuenta (completar no escribe un valor vacío de ARCA, `completeRecord`);
 * - las alícuotas no se comparan: con el detalle completo, las tablas hijas no se reescriben (nunca se borran filas,
 *   diseño 2.2), y la nota no las usa (la alícuota sale del neto y el IVA, `copyInvoiceAmounts`).
 */

/** Los datos del asociado que usa una nota, por grupo: lo que `compareAssociated` dice que difiere. */
export type AssociatedField = 'amounts' | 'cae' | 'concept' | 'currency' | 'date' | 'ivaCondition' | 'receiver';

/** Igual, o ARCA no lo informa. */
const sameOrUninformed = <T>(saved: T | undefined, arca: T | undefined, same = (left: T, right: T) => left === right) =>
  arca === undefined || (saved !== undefined && same(saved, arca));

const sameCents = (saved: number | undefined, arca: number | undefined) =>
  sameOrUninformed(saved ?? 0, arca, (left, right) => toCents(left) === toCents(right));

/** La moneda sin informar en lo guardado es pesos, con cotización 1: lo que ARCA asume. */
const sameCurrency = (saved: IssuedVoucher, arca: IssuedVoucher) =>
  sameOrUninformed(
    saved.currency ?? ARCA_LOCAL_CURRENCY_CODE,
    arca.currency,
    (left, right) => left.trim().toUpperCase() === right.trim().toUpperCase(),
  ) &&
  sameOrUninformed(
    saved.exchangeRate ?? 1,
    arca.exchangeRate,
    (left, right) => toSixDecimals(left) === toSixDecimals(right),
  );

/** Lo que se compara de cada grupo. Lo que la nota no usa (vencimiento del CAE, observaciones, resultado, período) no está. */
const ASSOCIATED_FIELDS: ReadonlyArray<
  readonly [AssociatedField, (saved: IssuedVoucher, arca: IssuedVoucher) => boolean]
> = [
  ['cae', (saved, arca) => sameOrUninformed(saved.cae, arca.cae)],
  ['date', (saved, arca) => saved.date === arca.date],
  [
    'receiver',
    (saved, arca) => saved.documentTypeCode === arca.documentTypeCode && saved.documentNumber === arca.documentNumber,
  ],
  ['ivaCondition', (saved, arca) => sameOrUninformed(saved.receiverIvaConditionCode, arca.receiverIvaConditionCode)],
  ['currency', sameCurrency],
  [
    'amounts',
    (saved, arca) =>
      sameCents(saved.total, arca.total) &&
      sameCents(saved.netAmount, arca.netAmount) &&
      sameCents(saved.ivaAmount, arca.ivaAmount) &&
      sameCents(saved.exemptAmount, arca.exemptAmount) &&
      sameCents(saved.untaxedAmount, arca.untaxedAmount) &&
      sameCents(saved.taxesAmount, arca.taxesAmount),
  ],
  ['concept', (saved, arca) => sameOrUninformed(saved.concept, arca.concept)],
];

/**
 * En qué difiere lo guardado de un asociado de lo que tiene ARCA, solo en lo que usa la nota y ARCA informa: CAE,
 * fecha, receptor, condición de IVA, moneda y cotización, importes (en centavos) y concepto. Cada grupo una vez; sin
 * diferencias, `[]`.
 */
export function compareAssociated(saved: IssuedVoucher, arca: IssuedVoucher): readonly AssociatedField[] {
  return ASSOCIATED_FIELDS.filter(([, same]) => !same(saved, arca)).map(([field]) => field);
}

/**
 * Una nota FCE de anulacion necesita que el comprador haya rechazado antes el asociado en el Registro de FCE; si no,
 * ARCA la rechaza con 10154. Se consulta el estado en wsfecred y se avisa, sin frenar: el Registro puede cambiar
 * entre la vista previa y la emision, y un rechazo de ARCA no emite nada. Solo comprobantes propios.
 *
 * Va despues de `checkAssociatedInArca`, con la entrada que ya tiene la fecha del asociado.
 */
export async function checkFceCancellationInRegistry(options: {
  readonly gateway: Pick<FceRegistryGateway, 'getVoucherState'>;
  readonly input: BillingCommandInput;
  readonly runtime: BillingRuntime;
  readonly service: Pick<BillingService, 'buildVoucherPayload'>;
}): Promise<string[]> {
  const { gateway, input, runtime, service } = options;
  const voucherKind = billingVoucherKind(input);
  const associated = input.associatedVoucher;
  const emitterCuit = runtime.cuit;

  if (
    !voucherKind?.isElectronicCredit ||
    !isNote(voucherKind) ||
    !input.cancellation ||
    !associated?.numero ||
    !associated.puntoVenta ||
    isForeignAssociated(associated.cuit, emitterCuit)
  ) {
    return [];
  }

  const reference = associatedReference(service.buildVoucherPayload(input, runtime, voucherKind));

  const label = describeAssociated(reference.Tipo, reference.PtoVta, reference.Nro);
  let state: FceRegistryState | undefined;

  try {
    state = await gateway.getVoucherState({
      arcaType: reference.Tipo,
      cuit: emitterCuit,
      number: reference.Nro,
      pointOfSale: reference.PtoVta,
    });
  } catch (error) {
    return [
      `No se pudo consultar en el Registro de FCE si el comprador rechazó ${label}: ${reasonOf(error).replace(/\.$/, '')}. Si no lo rechazó, ARCA rechaza la nota de anulación con el error 10154.`,
    ];
  }

  // Sin estado, el Registro no lo tiene: que exista lo controla ARCA al emitir.
  if (state === undefined || state === 'Rechazado') {
    return [];
  }

  const overInvoice = isFceInvoice(getVoucherKindByArcaType(reference.Tipo));
  const todo = overInvoice
    ? 'Pedile al comprador que lo rechace o, si no es una anulación, emitila sin `--anulacion`.'
    : 'Pedile al comprador que lo rechace antes de emitir.';

  return [
    `El comprador no rechazó ${label} en el Registro de FCE (estado: ${FCE_REGISTRY_STATE_LABELS[state]}) y la nota de anulación lo necesita: ARCA la rechaza con el error 10154. ${todo}`,
  ];
}
