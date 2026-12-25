import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { formatExchangeRate } from '../../lib/numbers/argentine-amount';
import { isPositiveInteger, POSITIVE_INTEGER_REASON } from '../../lib/numbers/strict-integer';
import { assertRules } from '../../lib/rules/rules';
import { arcaRewrite, fitsArcaRewrite } from '../../lib/text/arca-rewrite';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { normalizeSearchText } from '../../lib/text/search';
import { upperFirst } from '../../lib/text/title-case';
import { creditNoteOverTotalError, isCreditNoteOverTotal } from '../billing/billing.associated-lookup';
import { ARCA_LOCAL_CURRENCY_CODE, isSameCurrency } from '../catalog/currency-codes';
import {
  EXPORT_CREDIT_NOTE_KIND,
  EXPORT_DEBIT_NOTE_KIND,
  EXPORT_VOUCHER_KIND,
  EXPORT_VOUCHER_KINDS,
  type ExportVoucherKind,
  getExportVoucherKindByArcaType,
  getExportVoucherKindByShortcut,
} from '../catalog/export-kinds';
import { EXPORT_TEXT_LIMITS } from '../catalog/export-texts';
import { DEFAULT_EXPORT_TYPE, SERVICES_EXPORT_TYPE } from '../catalog/export-values';
import { formatVoucherSubject, formatVoucherWithArticle } from '../catalog/voucher-names';
import { isForeignAssociated } from '../vouchers/associated-voucher.merge';
import { VoucherQueryError, voucherQueryErrorMessage } from '../vouchers/voucher-history';
import { formatVoucherNumber } from '../vouchers/voucher-number';

import { describeWrittenRate } from './export.currency';
import { resolveExportRuleDate } from './export.dates';
import { CHECK_COPIED_TEXTS_HINT, copiedDoubtfulWarnings } from './export.free-texts';
import type { ExportGateway } from './export.gateway';
import { assertExportPointOfSaleRange, EXPORT_ASSOCIATED_POINT_OF_SALE_LABEL } from './export.numbering';
import type { ExportRule, ExportRuleContext } from './export.rule-types';
import { isSameExportClient, isSameExportCountry, isSameExportIncoterm } from './export.same';
import type {
  ExportAssociatedVoucherInput,
  ExportIssuedVoucher,
  ExportVoucherInput,
  ExportVoucherQuery,
} from './export.types';

const ASSOCIATED_SHORTCUTS = EXPORT_VOUCHER_KINDS.map((kind) => `\`${kind.shortcut}\``)
  .join(', ')
  .replace(/, ([^,]+)$/, ' o $1');

/** `la factura de exportación E 00003-00000012`, para usar dentro de una frase. */
function describeVoucher(voucher: {
  readonly arcaType: number;
  readonly number: number;
  readonly pointOfSale: number;
}) {
  const kind = getExportVoucherKindByArcaType(voucher.arcaType);
  const name = kind ? formatVoucherWithArticle(kind) : `el comprobante tipo ${voucher.arcaType}`;

  return `${name} ${formatVoucherNumber(voucher.pointOfSale, voucher.number)}`;
}

function missingAssociatedNumberError(kind: ExportVoucherKind): InputValidationError {
  return new InputValidationError(
    `Falta el número del comprobante asociado de ${formatVoucherWithArticle(kind)}. Usá \`--ar <número>\` (y \`--apv\` si es de otro punto de venta).`,
  );
}

/**
 * Si la nota va con comprobante asociado. ARCA lo exige solo en las notas de servicios (2047, WSFEX v3.1.0): en bienes
 * y otros `Cmps_asoc` no es obligatorio (testing aprobó una NC de bienes sin asociado), por ejemplo para un descuento
 * por volumen sobre varias facturas. Sin `--ar` la nota no hereda nada: cliente, destino y lo demas van por flag. Con
 * `--ac`, `--at`, `--apv` o `--acuit` y sin `--ar` es error: falta el numero.
 */
export function exportNoteHasAssociated(input: ExportVoucherInput, kind: ExportVoucherKind): boolean {
  const associated = input.associatedVoucher;

  if (associated?.number !== undefined) {
    return true;
  }

  const hasOtherData =
    associated !== undefined &&
    (Boolean(associated.shortcut?.trim()) ||
      associated.arcaType !== undefined ||
      associated.pointOfSale !== undefined ||
      Boolean(associated.cuit?.trim()));

  if (hasOtherData) {
    throw missingAssociatedNumberError(kind);
  }

  if ((input.exportType ?? DEFAULT_EXPORT_TYPE) === SERVICES_EXPORT_TYPE) {
    throw new InputValidationError(
      `${formatVoucherSubject(kind)} de servicios lleva el comprobante asociado: ARCA lo exige (error 2047). Usá \`--ar <número>\`, o \`--tipo-expo 1\` o \`4\` si la nota es de bienes u otros.`,
    );
  }

  return false;
}

/** El tipo del asociado por atajo (`--ac fe`) o por codigo (`--at 19`). Sin ninguno, la factura E. */
function resolveAssociatedKind(input: ExportAssociatedVoucherInput | undefined): ExportVoucherKind {
  const byShortcut = input?.shortcut ? getExportVoucherKindByShortcut(input.shortcut) : undefined;
  const byType = input?.arcaType === undefined ? undefined : getExportVoucherKindByArcaType(input.arcaType);

  if (input?.shortcut && !byShortcut) {
    throw new InputValidationError(
      `El comprobante asociado de una nota E tiene que ser otro comprobante E: usá ${ASSOCIATED_SHORTCUTS} en \`--ac\`, no "${input.shortcut}".`,
    );
  }

  if (input?.arcaType !== undefined && !byType) {
    throw new InputValidationError(
      `El comprobante asociado de una nota E tiene que ser otro comprobante E: \`--at\` acepta 19, 20 o 21, no ${input.arcaType}.`,
    );
  }

  if (byShortcut && byType && byShortcut !== byType) {
    throw new InputValidationError(
      `El atajo "${byShortcut.shortcut}" es el tipo ${byShortcut.arcaType}, no el ${byType.arcaType}. Usá uno solo para el comprobante asociado.`,
    );
  }

  return byShortcut ?? byType ?? EXPORT_VOUCHER_KIND;
}

/**
 * Que comprobante consultar en ARCA. Sin `--ac` es una factura E y sin `--apv`, del punto de venta de la nota. El
 * asociado de una E es siempre del propio emisor (error 2031), asi que `--acuit` solo puede repetir ese CUIT.
 */
export function resolveExportAssociatedQuery(options: {
  readonly emitterCuit: number;
  readonly input?: ExportAssociatedVoucherInput;
  readonly kind: ExportVoucherKind;
  readonly pointOfSale: number;
}): ExportVoucherQuery {
  const { emitterCuit, input, kind } = options;
  const associatedKind = resolveAssociatedKind(input);

  if (input?.number === undefined) {
    throw missingAssociatedNumberError(kind);
  }

  if (!isPositiveInteger(input.number)) {
    throw new InputValidationError(`El número del comprobante asociado ${POSITIVE_INTEGER_REASON}.`);
  }

  const pointOfSale = input.pointOfSale ?? options.pointOfSale;

  if (!isPositiveInteger(pointOfSale)) {
    throw new InputValidationError(`El punto de venta del comprobante asociado ${POSITIVE_INTEGER_REASON}.`);
  }

  assertExportPointOfSaleRange(pointOfSale, EXPORT_ASSOCIATED_POINT_OF_SALE_LABEL);

  if (isForeignAssociated(input.cuit, emitterCuit)) {
    throw new InputValidationError(
      `En las notas E el comprobante asociado tiene que ser tuyo (CUIT ${emitterCuit}): ARCA rechaza otro CUIT (error 2031). Sacá \`--acuit\`.`,
    );
  }

  return { arcaType: associatedKind.arcaType, number: input.number, pointOfSale };
}

/**
 * Avisos de lo que trae el asociado y no se usa. La fecha solo llega del JSON de `--cargar`: `--afecha` se saltea
 * antes, con el aviso de los flags de A, B y C.
 */
export function exportAssociatedVoucherWarnings(input: ExportAssociatedVoucherInput | undefined): string[] {
  return input?.date
    ? [
        'En las notas E la fecha del comprobante asociado sale de ARCA: "comprobanteAsociado.fecha" del JSON de `--cargar` no se usa.',
      ]
    : [];
}

/**
 * Lo que la factura no comparte con las notas: ARCA rechaza en una nota la fecha de pago (1673), `CanMisMonExt`
 * (1605) y `Permiso_existente` distinto de vacio (1550). Los permisos de embarque si van, opcionales, en las notas de
 * bienes: se informan sin `--permiso-existente` (ver `buildExportPayload`).
 */
export function assertExportNoteFields(input: ExportVoucherInput, kind: ExportVoucherKind): void {
  const subject = formatVoucherSubject(kind);

  if (input.paymentDate?.trim()) {
    throw new InputValidationError(
      `${subject} no lleva fecha de pago: ARCA la rechaza (error 1673). Sacá \`--fecha-pago\`.`,
    );
  }

  // 1605 (WSFEX v3.1.0); ARCA testing no la aplica y aprueba la nota con CanMisMonExt en S (TEST-8).
  if (input.sameCurrency) {
    throw new InputValidationError(
      `${subject} no lleva \`--misma-moneda\`: ARCA solo lo acepta en la factura (error 1605).`,
    );
  }

  if (input.permitsExisting) {
    throw new InputValidationError(
      `${subject} no lleva \`--permiso-existente\`: ARCA pide ese campo vacío en las notas (error 1550). Los permisos de embarque van solos, con \`--permiso\`.`,
    );
  }
}

/**
 * El aviso de los textos que la nota tomo de ARCA con `¿` (`doubtfulTexts` del asociado): puede faltar una letra, o ser
 * el signo de una pregunta. Lo que se escribio en la nota no cuenta. Sin `namesOptions` (el asistente) tambien mira los
 * items, que arrancan con los del asociado.
 */
export function associatedTextsWarnings(
  associated: ExportIssuedVoucher,
  note: {
    /** La nota ya completada con su asociado. */
    readonly input: ExportVoucherInput;
    readonly namesOptions: boolean;
    readonly rawInput: ExportVoucherInput;
  },
): string[] {
  const { input, namesOptions, rawInput } = note;
  const texts = (associated.doubtfulTexts ?? []).filter(({ field, value }) =>
    field === 'item' || field === 'itemCode'
      ? !namesOptions &&
        (rawInput.description === value || rawInput.items?.some(({ description }) => description === value))
      : rawInput[field] === undefined && input[field] === value,
  );
  const flags = texts.flatMap(({ field }) =>
    field === 'item' || field === 'itemCode' ? [] : [`\`${EXPORT_TEXT_LIMITS[field].flag}\``],
  );

  return copiedDoubtfulWarnings(
    `La nota toma de ${describeVoucher(associated)}`,
    texts,
    namesOptions
      ? `Si falta alguna, pasá el texto correcto con ${joinWithAnd(flags, ' o ')}.`
      : CHECK_COPIED_TEXTS_HINT,
  );
}

/**
 * El mismo cliente, tambien si se corrigio el nombre que ARCA guardo con `¿`: no se pierde lo que depende de el. Se
 * compara con el nombre como lo devuelve ARCA: da lo mismo si el asociado esta guardado en esta computadora (con sus
 * letras) o no.
 */
function isAssociatedClient(written: string, associated: string): boolean {
  return (
    isSameExportClient(written, associated) ||
    fitsArcaRewrite(normalizeSearchText(written).trim(), normalizeSearchText(arcaRewrite(associated)).trim())
  );
}

/** Lo del asociado que depende de otro dato: va solo si ese dato de la nota es el mismo. */
function dependentFields(
  associated: ExportIssuedVoucher,
  note: {
    readonly clientName: string;
    readonly currencyCode: string;
    readonly destinationCountry: string;
    readonly incoterm?: string;
  },
): Pick<
  ExportVoucherInput,
  'clientAddress' | 'clientCountryCuit' | 'clientTaxId' | 'exchangeRate' | 'incotermDescription'
> {
  const sameClient = isAssociatedClient(note.clientName, associated.clientName);
  const sameCountry = isSameExportCountry(note.destinationCountry, String(associated.destinationCountry));
  const sameIncoterm = isSameExportIncoterm(note.incoterm ?? '', associated.incoterm ?? '');
  const sameCurrency = isSameCurrency(note.currencyCode, associated.currencyCode);

  return {
    clientAddress: sameClient ? associated.clientAddress : undefined,
    clientCountryCuit: sameCountry ? associated.clientCountryCuit : undefined,
    clientTaxId: sameClient ? associated.clientTaxId : undefined,
    exchangeRate: sameCurrency && associated.exchangeRate > 0 ? associated.exchangeRate : undefined,
    incotermDescription: sameIncoterm ? associated.incotermDescription : undefined,
  };
}

/**
 * Los datos de la nota que faltan salen del asociado: cliente, domicilio, destino, CUIT del pais, ID impositivo,
 * tipo de exportacion, moneda y cotizacion, idioma, incoterm, forma de pago y actividad. Lo que vino por flag gana.
 * La cotizacion del asociado solo se toma si la moneda es la misma: en servicios ARCA exige esa (error 2053). Tampoco se
 * toma lo que depende de un dato que cambio: con otro cliente, su domicilio y su ID impositivo; con otro pais, su CUIT
 * (si uno es el nombre y el otro el codigo, lo decide `ExportService` con la tabla); con otro incoterm, su descripcion.
 */
export function applyExportAssociatedDefaults(
  input: ExportVoucherInput,
  associated: ExportIssuedVoucher,
): ExportVoucherInput {
  const currencyCode = input.currencyCode ?? associated.currencyCode;
  const clientName = input.clientName ?? associated.clientName;
  const destinationCountry = input.destinationCountry ?? String(associated.destinationCountry);
  const incoterm = input.incoterm ?? associated.incoterm;
  const inherited = dependentFields(associated, { clientName, currencyCode, destinationCountry, incoterm });

  return {
    ...input,
    activity: input.activity ?? associated.activities[0],
    clientAddress: input.clientAddress ?? inherited.clientAddress,
    clientCountryCuit: input.clientCountryCuit ?? inherited.clientCountryCuit,
    clientName,
    clientTaxId: input.clientTaxId ?? inherited.clientTaxId,
    currencyCode,
    destinationCountry,
    exchangeRate: input.exchangeRate ?? inherited.exchangeRate,
    exportType: input.exportType ?? associated.exportType,
    incoterm,
    incotermDescription: input.incotermDescription ?? inherited.incotermDescription,
    language: input.language ?? associated.language,
    paymentTerms: input.paymentTerms ?? associated.paymentTerms,
  };
}

/** El asociado de una nota E, para la regla de su fecha (`ExportRuleContext.associated`). */
export function exportAssociatedRuleContext(
  voucher: ExportIssuedVoucher,
): NonNullable<ExportRuleContext['associated']> {
  return { date: voucher.date, label: describeVoucher(voucher) };
}

/**
 * La nota E no es anterior al comprobante que ajusta. En las notas de servicios es la 2052 (WSFEX v3.1.0; la prueba
 * `arca-rules.arca.ts`, "nota de servicios anterior al asociado"); en bienes y otros es propia: ARCA no la controla y
 * una nota anterior a lo que ajusta no tiene sentido. Sin fecha de la nota, la de hoy; sin `today` tampoco, no corre.
 */
export const EXPORT_NOTE_AFTER_ASSOCIATED_RULE: ExportRule = {
  check: (input, { associated, today }) => {
    const date = input.voucherDate?.trim() ? resolveExportRuleDate(input.voucherDate, today) : today;

    if (!associated || !date || date >= associated.date) {
      return undefined;
    }

    const kind = input.voucherKind ?? EXPORT_VOUCHER_KIND;

    return `La fecha de ${formatVoucherWithArticle(kind)} (${formatArcaDateAsArgentineDate(date)}) no puede ser anterior a la de ${associated.label} (${formatArcaDateAsArgentineDate(associated.date)}).`;
  },
  fields: ['voucherDate'],
  id: 'export-note-after-associated',
};

/**
 * Lo que ARCA va a controlar contra el asociado, validado antes de emitir. En la nota de servicios (tipo 2) ARCA pide
 * el mismo tipo, destino y moneda (o pesos), la misma cotizacion y una fecha igual o posterior (2049 a 2053); una ND
 * solo ajusta una factura (2041, 2042) y una NC, una factura o una ND (2045). Lo que manda es el tipo de la nota, no el
 * del asociado. La fecha y el tope de la NC valen para todos los tipos: una nota anterior al comprobante que ajusta, o
 * una NC mayor, no tienen sentido (propias).
 */
export function assertExportNoteMatchesAssociated(options: {
  readonly associated: ExportIssuedVoucher;
  readonly kind: ExportVoucherKind;
  readonly note: {
    readonly amount: number;
    readonly currencyCode: string;
    readonly date: string;
    readonly destinationCountry: number;
    readonly exchangeRate: number;
    readonly exportType: number;
    /** De donde salio la cotizacion escrita, para nombrarla. */
    readonly fromFile?: ExportVoucherInput['fromFile'];
  };
}): void {
  const { associated, kind, note } = options;
  const label = describeVoucher(associated);

  if (associated.result && associated.result !== 'A') {
    throw new InputValidationError(
      `${upperFirst(label)} no está autorizada en ARCA: una nota E solo ajusta comprobantes aprobados.`,
    );
  }

  assertRules(
    [EXPORT_NOTE_AFTER_ASSOCIATED_RULE],
    { voucherDate: formatArcaDateAsArgentineDate(note.date), voucherKind: kind },
    { associated: exportAssociatedRuleContext(associated) },
  );

  const sameCurrency = isSameCurrency(note.currencyCode, associated.currencyCode);

  if (kind === EXPORT_CREDIT_NOTE_KIND && associated.arcaType !== EXPORT_CREDIT_NOTE_KIND.arcaType && sameCurrency) {
    if (isCreditNoteOverTotal(note.amount, associated.total)) {
      throw creditNoteOverTotalError({
        associatedCurrency: associated.currencyCode,
        associatedLabel: label,
        associatedTotal: associated.total,
        noteCurrency: note.currencyCode,
        noteTotal: note.amount,
      });
    }
  }

  // 2040 a 2055 (WSFEX v3.1.0) miran el tipo de la nota: "Si está autorizando un comprobante de Servicio". Una nota
  // de bienes u otros ajusta cualquier factura, ND o NC sin esos controles: ARCA testing aprobó una NC de tipo 4 sobre
  // una factura de servicios, con otro destino y otra cotización (REGLAS-7).
  if (note.exportType !== SERVICES_EXPORT_TYPE) {
    return;
  }

  // 2049: la nota de servicios solo ajusta un comprobante de servicios.
  if (note.exportType !== associated.exportType) {
    throw new InputValidationError(
      `${upperFirst(label)} es de tipo de exportación ${associated.exportType}: en servicios la nota tiene que ser del mismo tipo (error 2049). Sacá \`--tipo-expo\`.`,
    );
  }

  if (kind === EXPORT_DEBIT_NOTE_KIND && associated.arcaType !== EXPORT_VOUCHER_KIND.arcaType) {
    throw new InputValidationError(
      `En servicios una nota de débito E solo ajusta una factura E, no ${label} (errores 2041 y 2042). Usá \`--ac fe\`.`,
    );
  }

  if (kind === EXPORT_CREDIT_NOTE_KIND && associated.arcaType === EXPORT_CREDIT_NOTE_KIND.arcaType) {
    throw new InputValidationError(
      `En servicios una nota de crédito E ajusta una factura o una nota de débito E, no otra nota de crédito (error 2045).`,
    );
  }

  if (
    kind === EXPORT_CREDIT_NOTE_KIND &&
    associated.arcaType === EXPORT_DEBIT_NOTE_KIND.arcaType &&
    associated.associatedVoucher !== undefined &&
    associated.associatedVoucher.arcaType !== EXPORT_VOUCHER_KIND.arcaType
  ) {
    throw new InputValidationError(
      `${upperFirst(label)} no ajusta una factura E: ARCA no acepta notas sobre ella (error 2055).`,
    );
  }

  if (note.destinationCountry !== associated.destinationCountry) {
    throw new InputValidationError(
      `En servicios el país de destino tiene que ser el de ${label} (${associated.destinationCountry}): ARCA rechaza otro (error 2050). Sacá \`--pais-destino\`.`,
    );
  }

  if (!sameCurrency && !isSameCurrency(note.currencyCode, ARCA_LOCAL_CURRENCY_CODE)) {
    throw new InputValidationError(
      `En servicios la nota va en la moneda de ${label} (${associated.currencyCode}) o en pesos: ARCA rechaza otra (error 2051).`,
    );
  }

  if (sameCurrency && note.exchangeRate !== associated.exchangeRate) {
    throw new InputValidationError(
      `En servicios la cotización tiene que ser la de ${label} (${formatExchangeRate(associated.exchangeRate)}): ARCA rechaza otra (error 2053). Sacá ${describeWrittenRate(note)}.`,
    );
  }
}

/**
 * El comprobante que ajusta la nota, o `null` si ARCA no lo tiene. Si ARCA contesta con un error, el texto dice que es
 * el asociado, con el mismo codigo.
 */
export async function fetchExportAssociatedVoucher(
  gateway: Pick<ExportGateway, 'getVoucher'>,
  query: ExportVoucherQuery,
): Promise<ExportIssuedVoucher | null> {
  try {
    return await gateway.getVoucher(query);
  } catch (error) {
    if (!(error instanceof VoucherQueryError && error.code === 'ARCA_EXPORT_ERROR')) {
      throw error;
    }

    throw new VoucherQueryError(
      voucherQueryErrorMessage(
        `el comprobante asociado ${formatVoucherNumber(query.pointOfSale, query.number)}`,
        error.reason,
      ),
      error.details,
      error.suggestion,
      error.reason,
      { cause: error, code: error.code },
    );
  }
}

/** El asociado no existe en ARCA. */
export function missingExportAssociatedVoucherError(query: ExportVoucherQuery): InputValidationError {
  return new InputValidationError(
    `ARCA no tiene ${describeVoucher(query)}.`,
    undefined,
    'Revisá `--ar`, `--apv` y `--ac`: el asociado tiene que estar emitido por WSFEX.',
  );
}
