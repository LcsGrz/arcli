import { InputValidationError } from '../../lib/errors/app-error';
import { ARCA_LOST_LETTER } from '../../lib/text/arca-rewrite';
import type { ArcliConfig } from '../config/config.schemas';
import { missingPrintedNames } from '../export/export.printed-names';
import { EXPORT_TEXT_LIMITS, exportTextFieldError } from '../export/export.text-fields';
import {
  DEFAULT_EXPORT_UNIT_CODE,
  type ExportExecutionResult,
  type ExportIssuedVoucher,
  type ExportPrintedNames,
} from '../export/export.types';
import type { VoucherDetail } from '../vouchers/voucher-query';
import { exportIssuedVoucherFromRecord } from '../vouchers/voucher-record.mapping';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

import { issuerAtEmission } from './issued-pdf';
import type { BillingPdfInput } from './pdf-generation';

/*
 * El PDF de una E (o su nota) ya emitida: como `issuedPdf`, arma lo mismo que tiene quien acaba de emitir. En la E casi
 * todo va en el comprobante; lo que `FEXGetCMP` no trae son los nombres de las tablas (`ExportPrintedNames`).
 */

export type IssuedExportDetail = Extract<VoucherDetail, { service: 'wsfex' }>;

/** Lo que se puede pasar para el PDF de la E: los textos del cliente y la descripción de su único ítem. */
export type ExportPdfInput = Pick<BillingPdfInput, 'pdfDescription' | 'receiverAddress' | 'receiverName'>;

/** Los textos libres que van en el PDF; `item`, la descripción de uno. */
export type ExportPdfText =
  | 'clientAddress'
  | 'clientName'
  | 'clientTaxId'
  | 'commercialObservations'
  | 'incotermDescription'
  | 'item'
  | 'observations'
  | 'paymentTerms';

/** Un texto que trajo ARCA con `¿`: puede haber cambiado letras (`isArcaRewrite`). */
export interface DoubtfulExportText {
  readonly field: ExportPdfText;
  /** Solo en `item`: cuál es, desde 1, y si es el único (se puede pasar con `--descripcion`). */
  readonly item?: { readonly only: boolean; readonly position: number };
  readonly value: string;
}

export interface IssuedExportPdf {
  /** La de hoy, con el emisor de cuando se emitió. */
  readonly config: ArcliConfig;
  readonly doubtful: readonly DoubtfulExportText[];
  /** Lo que no se consiguió de las tablas de ARCA: el PDF lleva el código, o nada. */
  readonly missingNames: ReadonlyArray<keyof ExportPrintedNames>;
  /** Lo del cliente que ARCA no informó. */
  readonly missingTexts: ReadonlyArray<'clientAddress' | 'clientName'>;
  readonly result: ExportExecutionResult;
}

/** Lo que se pasa por opción para la E, con los largos de la emisión. La condición de venta no va: lleva forma de pago. */
export function parseExportPdfInput(options: {
  readonly description?: string;
  readonly receiverAddress?: string;
  readonly receiverName?: string;
  readonly saleCondition?: string;
}): ExportPdfInput {
  if (options.saleCondition !== undefined) {
    throw new InputValidationError(
      'La factura E y sus notas no llevan condición de venta: quitá `--condicion-venta`. Su PDF dice la forma de pago con que se emitió.',
    );
  }

  const typed = {
    clientAddress: options.receiverAddress?.trim(),
    clientName: options.receiverName?.trim(),
    description: options.description?.trim(),
  };

  for (const field of ['clientAddress', 'clientName', 'description'] as const) {
    const { flag } = EXPORT_TEXT_LIMITS[field];
    const error = exportTextFieldError(field, typed[field]);

    if (typed[field] === '') {
      throw new InputValidationError(`Falta el texto de \`${flag}\`.`);
    }

    if (error) {
      throw new InputValidationError(`${error} Acortá \`${flag}\`.`);
    }
  }

  return { pdfDescription: typed.description, receiverAddress: typed.clientAddress, receiverName: typed.clientName };
}

/** Con lo pasado a mano, que gana. */
function withTyped(voucher: ExportIssuedVoucher, typed: ExportPdfInput): ExportIssuedVoucher {
  const { items = [] } = voucher;
  const [item] = items;

  if (typed.pdfDescription && (items.length !== 1 || !item)) {
    throw new InputValidationError(
      `Este comprobante tiene ${items.length} ítems: \`--descripcion\` cambia la descripción solo cuando hay uno.`,
    );
  }

  return {
    ...voucher,
    clientAddress: typed.receiverAddress || voucher.clientAddress,
    clientName: typed.receiverName || voucher.clientName,
    items: typed.pdfDescription && item ? [{ ...item, description: typed.pdfDescription }] : items,
  };
}

/** Los textos con `¿` que no se pasaron a mano. `sent`: los demás son los que se mandaron al emitir. */
function doubtfulTexts(voucher: ExportIssuedVoucher, typed: ExportPdfInput, sent: boolean): DoubtfulExportText[] {
  const { items = [] } = voucher;
  // Una versión anterior reemplazaba estos tres con lo de ARCA también en lo emitido (`completeRecord`).
  const client: DoubtfulExportText[] = [
    { field: 'clientName', value: typed.receiverName ? '' : voucher.clientName },
    { field: 'clientAddress', value: typed.receiverAddress ? '' : voucher.clientAddress },
    { field: 'clientTaxId', value: voucher.clientTaxId ?? '' },
  ];
  const others: DoubtfulExportText[] = [
    ...items.map(({ description }, index) => ({
      field: 'item' as const,
      item: { only: items.length === 1, position: index + 1 },
      value: typed.pdfDescription ? '' : description,
    })),
    { field: 'paymentTerms', value: voucher.paymentTerms ?? '' },
    { field: 'incotermDescription', value: voucher.incotermDescription ?? '' },
    { field: 'commercialObservations', value: voucher.commercialObservations ?? '' },
    { field: 'observations', value: voucher.observations ?? '' },
  ];

  return [...client, ...(sent ? [] : others)].filter(({ value }) => value.includes(ARCA_LOST_LETTER));
}

/** Lo consultado con la forma del resultado de la emisión. */
function resultOfIssuedExport(
  { environment, pointOfSale, voucherKind }: IssuedExportDetail,
  voucher: ExportIssuedVoucher,
  cuit: string | undefined,
): ExportExecutionResult {
  const { associatedVoucher, permits = [], printedNames = {} } = voucher;

  return {
    display: {
      associatedVoucher: printedNames.associatedDate
        ? { currencyCode: '', date: printedNames.associatedDate, displayName: '', total: 0 }
        : undefined,
      countryCuitName: printedNames.countryCuit,
      countryName: printedNames.country,
      currencyName: printedNames.currency,
      unitNames: printedNames.units ?? {},
    },
    dryRun: false,
    environment,
    payload: {
      Cbte_nro: voucher.number,
      Cbte_Tipo: voucherKind.arcaType,
      Cliente: voucher.clientName,
      ...(associatedVoucher
        ? {
            Cmps_asoc: {
              Cmp_asoc: [
                {
                  // ARCLI manda siempre el del emisor: es el que vale si no quedó guardado.
                  Cbte_cuit: associatedVoucher.cuit ?? Number(cuit),
                  Cbte_nro: associatedVoucher.number,
                  Cbte_punto_vta: associatedVoucher.pointOfSale,
                  Cbte_tipo: associatedVoucher.arcaType,
                },
              ],
            },
          }
        : {}),
      // Sin CUIT del país, FEXGetCMP lo informa en 0.
      Cuit_pais_cliente: voucher.clientCountryCuit || undefined,
      Domicilio_cliente: voucher.clientAddress,
      Dst_cmp: voucher.destinationCountry,
      Fecha_cbte: voucher.date,
      Fecha_pago: voucher.paymentDate,
      Forma_pago: voucher.paymentTerms ?? '',
      Id: voucher.requestId ?? 0,
      Id_impositivo: voucher.clientTaxId ?? '',
      Idioma_cbte: voucher.language ?? 0,
      Imp_total: voucher.total,
      Incoterms: voucher.incoterm ?? '',
      Incoterms_Ds: voucher.incotermDescription ?? '',
      Items: {
        Item: (voucher.items ?? []).map((item) => ({
          Pro_bonificacion: item.discount,
          Pro_codigo: item.code ?? '',
          Pro_ds: item.description,
          Pro_precio_uni: item.unitPrice,
          Pro_qty: item.quantity,
          Pro_total_item: item.total,
          Pro_umed: item.unit,
        })),
      },
      Moneda_ctz: voucher.exchangeRate,
      Moneda_Id: voucher.currencyCode,
      Obs: voucher.observations ?? '',
      Obs_comerciales: voucher.commercialObservations ?? '',
      // Los permisos no se imprimen: van por completitud.
      Permiso_existente: permits.length > 0 ? 'S' : '',
      ...(permits.length > 0
        ? {
            Permisos: {
              Permiso: permits.map(({ destination, permit }) => ({
                Dst_merc: destination ?? voucher.destinationCountry,
                Id_permiso: permit,
              })),
            },
          }
        : {}),
      Punto_vta: pointOfSale,
      Tipo_expo: voucher.exportType,
    },
    response: {
      arcaNumber: voucher.number,
      cae: voucher.cae ?? null,
      caeVencimiento: voucher.caeExpiration ?? null,
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      raw: null,
      resultado: voucher.result ?? null,
      status: 'aprobado',
      suggestions: [],
    },
    voucherKind,
  };
}

/**
 * Lo que hace falta para el PDF de una E. `record` es lo guardado de ese mismo comprobante: si se emitió con ARCLI vale
 * entero, porque ARCA cambia letras en sus textos. `typed` gana y no se guarda.
 */
export function issuedExportPdf(options: {
  readonly config: ArcliConfig;
  readonly detail: IssuedExportDetail;
  readonly record?: StoredVoucherRecord;
  readonly typed?: ExportPdfInput;
}): IssuedExportPdf {
  const { config, detail, record, typed = {} } = options;
  const saved =
    record?.fuente === 'emitido' && record.detalleCompleto ? exportIssuedVoucherFromRecord(record) : undefined;
  const source: ExportIssuedVoucher = saved
    ? {
        ...saved,
        // Los de lo consultado, si no se pudieron guardar.
        printedNames: {
          ...detail.voucher.printedNames,
          ...saved.printedNames,
          units: { ...detail.voucher.printedNames?.units, ...saved.printedNames?.units },
        },
      }
    : detail.voucher;
  const voucher = withTyped(source, typed);
  // La unidad 7 sin nombre sale como "unidad": no hay código que explicar.
  const onlyDefaultUnits = (voucher.items ?? []).every(
    ({ unit }) => unit === DEFAULT_EXPORT_UNIT_CODE || voucher.printedNames?.units?.[unit],
  );

  return {
    config: { ...config, emisor: issuerAtEmission(config, record) },
    doubtful: doubtfulTexts(voucher, typed, saved !== undefined),
    missingNames: missingPrintedNames(voucher).filter((name) => name !== 'units' || !onlyDefaultUnits),
    missingTexts: (['clientName', 'clientAddress'] as const).filter((field) => !voucher[field]),
    result: resultOfIssuedExport(detail, voucher, config.cuit),
  };
}

/** Si a lo guardado le faltan nombres para el PDF (`lookupVoucher`, `lacks`): se guardan al emitir desde la 2.9. */
export function lacksPrintedNames(saved: VoucherDetail): boolean {
  return saved.service === 'wsfex' && missingPrintedNames(saved.voucher).length > 0;
}
