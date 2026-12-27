import { addDaysToArcaDate, formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { formatExchangeRate } from '../../lib/numbers/argentine-amount';
import {
  assertCurrencyInTable,
  describeExchangeRateRange,
  isExchangeRateInRange,
  officialExchangeRateWarning,
  type OfficialRate,
  officialRateNotice,
} from '../billing/billing.currency';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { isExportNote } from '../catalog/export-kinds';
import { type ExportType, SERVICES_EXPORT_TYPE } from '../catalog/export-values';

import {
  describeWrittenRate,
  type ExportQuotationDate,
  findExportQuotation,
  readExportQuotations,
  resolveExportCurrency,
  resolveExportQuotation,
  resolveExportQuotationDate,
} from './export.currency';
import type { ExportPreviewGateway } from './export.gateway';
import type { ExportRequest } from './export.resolve.local';
import type { StartedExportTables } from './export.resolve.tables';
import { type ExportTableReader, queryFailureReason } from './export.tables';
import type { ExportQuotation, ExportVoucherInput } from './export.types';

/**
 * En la factura de servicios en moneda extranjera ARCA exige exactamente la cotizacion de aduana del dia habil anterior
 * (2053, WSFEX v3.1.0), y con `--misma-moneda`, la oficial de ese dia (historial 3.0.0 y 1604). Una
 * `--cotizacion-moneda` distinta sale rechazada: se compara con la de ARCA y se frena antes. Si ARCA no informa la
 * moneda, no hay contra que comparar y sigue.
 */
function assertExportExchangeRateMatches(options: {
  readonly exportType: ExportType;
  readonly given: number;
  readonly input: ExportVoucherInput;
  readonly official: ExportQuotation | undefined;
}): void {
  const { given, official } = options;

  if (!official || official.rate === given) {
    return;
  }

  const subject =
    options.exportType === SERVICES_EXPORT_TYPE
      ? 'En servicios ARCA exige la cotización de aduana'
      : 'Con `--misma-moneda` ARCA exige la cotización oficial';
  const code = options.exportType === SERVICES_EXPORT_TYPE ? 2053 : 1604;
  const written = describeWrittenRate(options.input);
  const day = official.date ? ` del ${formatArcaDateAsArgentineDate(official.date)}` : '';

  throw new InputValidationError(
    `${subject} de ${official.code} del día hábil anterior, ${formatExchangeRate(official.rate)}${day}, y ${written} es ${formatExchangeRate(given)}: ARCA la rechaza (error ${code}). Sacá ${written} y ARCLI usa la de ARCA.`,
  );
}

/**
 * De donde salio la cotizacion sin `--cotizacion-moneda`. En servicios y con el pago en la misma moneda es obligatoria
 * la del dia habil anterior, asi que solo se avisa si ese dia no hubo (un fin de semana o un feriado) y va la ultima
 * que publico ARCA. En el resto es un default y se avisa siempre, como en A, B y C: con el dia, si ARCA no publico la
 * del dia que se pidio.
 */
function exportQuotationWarnings(options: {
  readonly currencyCode: string;
  readonly exportType: ExportType;
  readonly quotation: ExportQuotation;
  readonly quotationDate: ExportQuotationDate;
  readonly voucherDate: string;
}): string[] {
  const { currencyCode, exportType, quotation, quotationDate, voucherDate } = options;
  const asked = formatArcaDateAsArgentineDate(quotationDate.date);
  const otherDay =
    quotation.date && quotation.date !== quotationDate.date ? formatArcaDateAsArgentineDate(quotation.date) : undefined;

  if (quotationDate.rule === 'voucher-date') {
    return [
      officialExchangeRateWarning({
        code: currencyCode,
        detail: otherDay ? `, la de aduana del ${otherDay}: ARCA no publicó la del ${asked}` : ', la de aduana',
        rate: quotation.rate,
      }),
    ];
  }

  if (!otherDay) {
    return [];
  }

  const subject = exportType === SERVICES_EXPORT_TYPE ? 'En servicios' : 'Con `--misma-moneda`';
  const used = `la del ${otherDay} (${formatExchangeRate(quotation.rate)})`;

  return [
    `${subject} ARCA exige la cotización de ${quotation.code} del día hábil anterior a ${quotationDate.date < addDaysToArcaDate(voucherDate, -1) ? 'hoy, porque la fecha del comprobante es futura' : 'la fecha del comprobante'} (error 2053): se usa ${used}, la última que publicó hasta el ${asked}.`,
  ];
}

/**
 * 1667 (WSFEX v3.1.0, p. 19), solo en la factura: la cotizacion va "entre el 2% y el 400% de la oficial" (citado en TEST-8), y no hasta
 * "superior en un 400%" como la 10119: por eso no comparte su maximo. Solo avisa: en testing no se puede probar, porque
 * sus cotizaciones son ficticias.
 */
const EXPORT_EXCHANGE_RATE_LIMITS = { maxRatio: 4, minRatio: 0.02 } as const;

/**
 * Lo que tiene la cotizacion escrita contra la oficial. En servicios y con `--misma-moneda` tiene que ser la de ARCA y
 * frena; en bienes y otros avisa si esta fuera de rango. Si ARCA no contesta, avisa que no se comparo; si contesta sin esa
 * moneda, decide al emitir.
 */
async function checkWrittenExchangeRate(options: {
  readonly code: string;
  readonly exportType: ExportType;
  readonly gateway: Pick<ExportPreviewGateway, 'getQuotations'>;
  readonly input: ExportVoucherInput;
  readonly quotationDate: ExportQuotationDate;
  readonly rate: number;
  readonly tables: ExportTableReader;
}): Promise<string[]> {
  const { exportType, gateway, input, quotationDate, rate, tables } = options;
  const code = options.code.trim().toUpperCase();
  const table = await tables.read(() => readExportQuotations(gateway, code, quotationDate));
  const official = findExportQuotation(code, table.rows);

  const mustMatch = quotationDate.rule === 'previous-business-day';

  if (!table.ok) {
    const rejection = mustMatch
      ? `la rechaza si no es la oficial del día hábil anterior (error ${exportType === SERVICES_EXPORT_TYPE ? 2053 : 1604})`
      : `la puede rechazar si no está entre el ${EXPORT_EXCHANGE_RATE_LIMITS.minRatio * 100} % y el ${EXPORT_EXCHANGE_RATE_LIMITS.maxRatio * 100} % de la oficial (error 1667)`;

    return [`No se pudo comparar la cotización con la de ARCA (${queryFailureReason(table.error)}): ${rejection}.`];
  }

  if (mustMatch) {
    assertExportExchangeRateMatches({ exportType, given: rate, input, official });

    return [];
  }

  return official && !isExchangeRateInRange(rate, official.rate, EXPORT_EXCHANGE_RATE_LIMITS)
    ? [
        `${describeExchangeRateRange({ code, limits: EXPORT_EXCHANGE_RATE_LIMITS, official: official.rate, rate, source: 'lo que dice el manual de ARCA' })} ARCA la puede rechazar (error 1667): revisá ${describeWrittenRate(input, '`--cm`')}.`,
      ]
    : [];
}

/** La moneda, contra su tabla, y su cotizacion: la de ARCA o la escrita, comparada. */
export async function resolveExportMoney(options: {
  readonly gateway: ExportPreviewGateway;
  readonly officialRate?: OfficialRate;
  readonly request: ExportRequest;
  readonly started: StartedExportTables;
  readonly tables: ExportTableReader;
}) {
  const { gateway, officialRate, request, started, tables } = options;
  const { exportType, input, today, voucherDate, voucherKind } = request;
  const currency = resolveExportCurrency(input);
  // Una moneda extranjera que no esta en la tabla es error de entrada (1590), antes de buscar su cotizacion; los pesos
  // no se controlan.
  const currencyTable = await tables.read(() => started.currencies);
  const isLocalCurrency = currency.fields.Moneda_Id === ARCA_LOCAL_CURRENCY_CODE;
  const requestedCurrency = input.currencyCode?.trim() || currency.fields.Moneda_Id;

  assertCurrencyInTable({
    arcaCode: currency.fields.Moneda_Id,
    requested: requestedCurrency,
    service: 'wsfex',
    table: isLocalCurrency ? [] : currencyTable.rows.map((entry) => entry.code),
  });
  const quotationDate = resolveExportQuotationDate({
    currencyCode: currency.fields.Moneda_Id,
    exportType,
    isNote: isExportNote(voucherKind),
    sameCurrency: currency.fields.CanMisMonExt === 'S',
    // Al programarlo, la de hoy: ARCA todavia no tiene la de ese dia.
    today: officialRate?.referenceDay ?? today,
    voucherDate,
  });
  const quotation = currency.needsQuotation
    ? resolveExportQuotation(
        currency.fields.Moneda_Id,
        await readExportQuotations(gateway, currency.fields.Moneda_Id, quotationDate),
        quotationDate.date,
      )
    : undefined;

  // `--cotizacion-moneda`: en servicios o con `--misma-moneda` tiene que ser la de ARCA (2053, 1604), y en bienes y
  // otros se avisa si esta fuera de rango (1667). Solo en la factura: la de una nota, heredada
  // del asociado o escrita con `--cm`, no se compara.
  const exchangeRateWarnings =
    currency.needsQuotation || isLocalCurrency || isExportNote(voucherKind)
      ? []
      : await checkWrittenExchangeRate({
          code: currency.fields.Moneda_Id,
          exportType,
          gateway,
          input,
          quotationDate,
          rate: currency.fields.Moneda_ctz,
          tables,
        });
  const exchangeRate = quotation?.rate ?? currency.fields.Moneda_ctz;
  let quotationWarnings: string[] = [];

  if (quotation) {
    quotationWarnings = officialRate
      ? [officialRateNotice(officialRate, quotation.rate)]
      : exportQuotationWarnings({
          // El codigo como se escribio, como en A, B y C.
          currencyCode: requestedCurrency.toUpperCase(),
          exportType,
          quotation,
          quotationDate,
          voucherDate,
        });
  }

  return {
    currency: {
      ...currency.fields,
      Moneda_Id: quotation?.code ?? currency.fields.Moneda_Id,
      Moneda_ctz: exchangeRate,
    },
    currencyTable,
    exchangeRateWarnings,
    isLocalCurrency,
    officialQuotation: quotation !== undefined,
    quotationWarnings,
    requestedCurrency,
  };
}
