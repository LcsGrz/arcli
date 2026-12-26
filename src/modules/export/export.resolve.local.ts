import {
  formatArcaDateAsArgentineDate,
  formatDateAsArcaDate,
  parseArgentineDateInputAsArcaDate,
} from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { amountReason, EXCHANGE_RATE_DECIMALS, tooManyDecimalsReason } from '../../lib/numbers/argentine-amount';
import { assertRules } from '../../lib/rules/rules';
import { foreignExchangeRateReason } from '../billing/billing.currency';
import { type ExportVoucherKind, isExportNote } from '../catalog/export-kinds';
import { DEFAULT_EXPORT_CURRENCY_CODE, type ExportType } from '../catalog/export-values';
import type { ArcliConfig } from '../config/config.schemas';
import { assertSavedItemCurrencies } from '../items/saved-items';

import { resolveExportType } from './export.catalogs';
import { isForeignExportCurrency, writtenRateHint } from './export.currency';
import { resolveExportVoucherDate } from './export.dates';
import { assertExportIncoterm } from './export.incoterm';
import { assertExportItemsTotal, assertExportItemTexts, assertExportItemValuesBeforeTables } from './export.items';
import { applyExportAssociatedDefaults, assertExportNoteFields, exportNoteHasAssociated } from './export.notes';
import { resolveExportPointOfSale } from './export.numbering';
import type { ResolvedAssociatedVoucher } from './export.resolve.associated';
import { EXPORT_DATE_RULES } from './export.rules';
import { assertExportTextLengths } from './export.text-fields';
import type { ExportVoucherInput } from './export.types';

/**
 * Lo que hay que validar antes de tocar la red: un flag que falta no tiene por que autenticar en WSAA. En las notas,
 * cliente, domicilio, destino y actividad pueden salir del asociado, asi que se validan despues de consultarlo.
 */
export function assertExportLocalFields(input: ExportVoucherInput, kind: ExportVoucherKind): void {
  // Con items ya lo completo `completeExportAmount`: aca llega sin monto solo si tampoco hay items (EXPO-14).
  if (input.amount === undefined) {
    throw new InputValidationError(
      'Falta el monto total. Usá `--monto` (`montoTotal`) o, con el detalle, `--item` (`items`): el total es la suma de los ítems.',
    );
  }

  // Como en A, B y C: con mas decimales se redondearia en silencio y el total no coincidiria con el item.
  const reason = amountReason(input.amount);

  if (reason) {
    throw new InputValidationError(describeInvalidInput('El monto total', reason, input.amount));
  }

  // Con mas de seis decimales, ARCA recibiria otra cotizacion. Que sea mayor a 0 depende de la moneda.
  const rate = input.exchangeRate;
  const rateReason = rate === undefined ? undefined : tooManyDecimalsReason(rate, EXCHANGE_RATE_DECIMALS);

  if (rateReason) {
    throw new InputValidationError(
      describeInvalidInput('La cotización', rateReason, rate),
      undefined,
      writtenRateHint(input),
    );
  }

  if (isExportNote(kind)) {
    assertExportNoteFields(input, kind);
  }

  // Sin moneda escrita, la de la nota es la de su asociado: se mira al completarla (`resolveExportRequest`).
  if (input.currencyCode?.trim() || !isExportNote(kind) || !exportNoteHasAssociated(input, kind)) {
    assertSavedItemCurrencies(input.items, input.currencyCode?.trim() || DEFAULT_EXPORT_CURRENCY_CODE);
  }

  assertExportTextLengths(input);
  assertExportItemTexts(input.items);
  assertExportItemValuesBeforeTables(input.items);
  assertExportItemsTotal(input.items, input.amount, input.currencyCode);
}

/**
 * Lo que pide la factura (y la nota, ya completada con su asociado) antes de consultar las tablas. La actividad no:
 * `Actividades` no es obligatorio en WSFEX v3.1.0 (la 2100 solo prohibe el bloque vacio).
 */
function assertRequiredFields(input: ExportVoucherInput): void {
  if (!input.clientName?.trim()) {
    throw new InputValidationError(
      'Falta el nombre del cliente. Usá `--receptor-nombre`, o `--cliente` con un cliente guardado.',
    );
  }

  if (!input.clientAddress?.trim()) {
    throw new InputValidationError('Falta el domicilio del cliente. Usá `--receptor-domicilio`.');
  }

  if (!input.destinationCountry?.trim()) {
    throw new InputValidationError('Falta el país de destino. Usá `--pais-destino`.');
  }
}

/** El pedido completo, hasta donde se resuelve sin las tablas de WSFEX. */
export interface ExportRequest {
  /** La de la entrada o la de la config. */
  readonly activityCode: number | undefined;
  readonly associated: ResolvedAssociatedVoucher | undefined;
  readonly exportType: ExportType;
  /** La entrada, completada con el asociado si es una nota. */
  readonly input: ExportVoucherInput;
  readonly paymentDate: string;
  readonly pointOfSale: number;
  /** La entrada como se escribio, sin lo del asociado. */
  readonly rawInput: ExportVoucherInput;
  readonly today: string;
  readonly voucherDate: string;
  readonly voucherKind: ExportVoucherKind;
}

/** Completa la entrada con el asociado y valida todo lo que no necesita las tablas. */
export function resolveExportRequest(options: {
  readonly associated: ResolvedAssociatedVoucher | undefined;
  readonly config: ArcliConfig;
  readonly now: Date;
  readonly rawInput: ExportVoucherInput;
  readonly voucherKind: ExportVoucherKind;
}): ExportRequest {
  const { associated, config, now, rawInput, voucherKind } = options;
  const today = formatDateAsArcaDate(now);
  const input = associated ? applyExportAssociatedDefaults(rawInput, associated.voucher) : rawInput;
  const activityCode = input.activity ?? config.exportacion?.actividad;

  assertRequiredFields(input);
  assertSavedItemCurrencies(input.items, input.currencyCode?.trim() || DEFAULT_EXPORT_CURRENCY_CODE);

  // Como el asistente, que no deja escribirla. Solo la escrita: una nota puede heredar la de su asociado.
  const localRateReason = foreignExchangeRateReason(rawInput.exchangeRate);

  if (localRateReason && isForeignExportCurrency(input.currencyCode)) {
    throw new InputValidationError(
      `La cotización ${localRateReason} en moneda extranjera. Pasá la real con \`--cotizacion-moneda\` (o \`cotizacionMoneda\` del JSON de \`--cargar\`), o sacala para usar la ${isExportNote(voucherKind) ? 'del comprobante asociado' : 'de aduana que publica ARCA'}.`,
    );
  }

  const exportType = resolveExportType(input.exportType);
  const voucherDate = resolveExportVoucherDate(input.voucherDate, now);
  const paymentDate = input.paymentDate?.trim()
    ? parseArgentineDateInputAsArcaDate(input.paymentDate, now)
    : voucherDate;

  // 1500 y 1674, con las fechas ya resueltas: las mismas reglas que el asistente al preguntarlas.
  assertRules(
    EXPORT_DATE_RULES,
    {
      exportType,
      paymentDate: formatArcaDateAsArgentineDate(paymentDate),
      voucherDate: formatArcaDateAsArgentineDate(voucherDate),
      voucherKind,
    },
    { today },
  );
  assertExportIncoterm({
    exportType,
    incoterm: input.incoterm,
    incotermDescription: input.incotermDescription,
    isNote: isExportNote(voucherKind),
  });

  // La ultima de las locales, antes de consultar las tablas (ERR-11). En una nota con asociado ya se valido al buscarlo.
  const pointOfSale = resolveExportPointOfSale(input.pointOfSale, config);

  return {
    activityCode,
    associated,
    exportType,
    input,
    paymentDate,
    pointOfSale,
    rawInput,
    today,
    voucherDate,
    voucherKind,
  };
}
