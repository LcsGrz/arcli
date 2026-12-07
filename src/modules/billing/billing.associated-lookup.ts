import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { causeDetails } from '../../lib/errors/error-summary';
import { errorText } from '../../lib/files/file-error';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { FCE_REGISTRY_STATE_LABELS, type FceRegistryGateway, type FceRegistryState } from '../fce/fce-registry';
import type { ParametersGateway } from '../parameters/parameters';
import { type IssuedVoucher, type VoucherHistoryGateway, VoucherQueryError } from '../vouchers/voucher-history';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { toCents, toSixDecimals } from '../vouchers/voucher-record.values';

import { formatMoneyLabel } from './billing.labels';
import type { BillingCommandInput } from './billing.schemas';
import type { BillingService } from './billing.service';
import type { VoucherKindDefinition } from './billing.types';
import type { BillingRuntime } from './billing.types.internal';
import { ARCA_LOCAL_CURRENCY_CODE } from './currency-codes';
import { getVoucherKindByArcaType, getVoucherKindByShortcut, isFceInvoice, isNote, noteSide } from './voucher-kind-map';
import { formatVoucherSubject, formatVoucherWithArticle } from './voucher-names';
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
    `Para anularla entera usá \`--monto ${formatArgentineAmountInput(associatedTotal)}\`.`,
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

  return !isOtherCuitAssociated(associated, emitterCuit);
}

/** Si el asociado es de otro CUIT (`--acuit`). Llega normalizado: el schema lo deja en 11 digitos (`parseCuit`). */
function isOtherCuitAssociated(
  associated: NonNullable<BillingCommandInput['associatedVoucher']>,
  emitterCuit: number,
): boolean {
  return associated.cuit !== undefined && associated.cuit !== String(emitterCuit);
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
export function describeQueryFailure(label: string, reason: string): string {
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
    `${queryReason === undefined ? `No se encontró ${label} en ARCA` : describeQueryFailure(label, queryReason)} y ${where}: si es de Comprobantes en línea, de un controlador fiscal o de otro sistema, está bien; si no, revisá \`--ar\`, \`--apv\` y \`--ac\`.`,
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
  readonly gateway: Pick<VoucherHistoryGateway, 'getLastNumber' | 'getVoucher'>;
  readonly input: BillingCommandInput;
  /** El ya consultado: se controla igual, sin volver a consultar, si es el de la entrada. */
  readonly read?: ReadAssociated;
  readonly runtime: BillingRuntime;
  readonly salesPoints?: Pick<ParametersGateway, 'getSalesPoints'>;
  readonly service: Pick<BillingService, 'buildVoucherPayload'>;
}): Promise<CheckedAssociated> {
  const { gateway, input, read, runtime, salesPoints, service } = options;
  const voucherKind = getVoucherKindByShortcut(input.shortcut);
  const associated = input.associatedVoucher;
  const unchanged: CheckedAssociated = { input, warnings: [] };

  if (!voucherKind || !associated || !shouldLookUpAssociated(input, voucherKind, runtime.cuit)) {
    return unchanged;
  }

  // Valida la entrada antes de consultar: si la nota no se puede armar, no hace falta ir a ARCA.
  const payload = service.buildVoucherPayload(input, runtime, voucherKind);
  const reference = associatedReference(payload);
  const query = { arcaType: reference.Tipo, number: reference.Nro, pointOfSale: reference.PtoVta };
  const lookup =
    read && !isStored(read) && isSameReference(read, query)
      ? read
      : await lookUpAssociated({ gateway, query, salesPoints });

  return checkLookedUpAssociated({ associated, input, lookup, payload, reference, voucherKind });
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
            : `${describeQueryFailure(label, queryReason)} y el punto de venta ${reference.PtoVta} no es de web service`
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
  const voucherKind = getVoucherKindByShortcut(input.shortcut);
  const associated = input.associatedVoucher;
  const emitterCuit = runtime.cuit;

  if (
    !voucherKind?.isElectronicCredit ||
    !isNote(voucherKind) ||
    !input.cancellation ||
    !associated?.numero ||
    !associated.puntoVenta ||
    isOtherCuitAssociated(associated, emitterCuit)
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
