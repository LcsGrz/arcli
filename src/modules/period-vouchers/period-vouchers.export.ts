import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { InputValidationError } from '../../lib/errors/app-error';
import { renderJson } from '../../ui/primitives';
import { arcaVoucherName, isExportVoucherType, voucherKindOfType } from '../catalog/voucher-types';
import type { ArcliEnvironment } from '../config/config.schemas';
import { voucherShortcutByArcaType } from '../vouchers/voucher-fetch-command';
import { fromCents, fromDecimalText, optionalPesos } from '../vouchers/voucher-record.values';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';
import type { VoucherDateRange } from '../vouchers/voucher-series';

import { type PeriodVouchers, signedCents } from './period-vouchers';

/*
 * Lo que se lleva quien consulta un período: el JSON (el de `--json` y el del archivo, el mismo) y el CSV para una
 * planilla en español.
 */

export const orNull = <T>(value: T | undefined): T | null => value ?? null;

/** La letra en mayúscula. */
function letterOf(tipo: number): string | undefined {
  return voucherKindOfType(tipo)?.letter.toUpperCase();
}

/**
 * El documento del receptor. La E no lleva uno de la tabla de ARCA: va el ID impositivo o, sin ese, la CUIT del país,
 * como texto porque puede tener letras. Un consumidor final sin identificar (documento 99, número 0) no tiene.
 */
function documentOf(record: StoredVoucherRecord): number | string | undefined {
  if (isExportVoucherType(record.tipo)) {
    return record.receptorIdImpositivo ?? record.receptorCuitPais;
  }

  return Number(record.receptorNumeroDocumento ?? 0) || undefined;
}

// --- JSON -------------------------------------------------------------------------------------------------------------

/** Lo que se exporta de un comprobante, emitido o recibido, sin la otra parte. */
type ExportedVoucher = Pick<
  StoredVoucherRecord,
  | 'cae'
  | 'cotizacion'
  | 'exentoCentavos'
  | 'fecha'
  | 'ivaCentavos'
  | 'moneda'
  | 'netoCentavos'
  | 'noGravadoCentavos'
  | 'numero'
  | 'puntoVenta'
  | 'tipo'
  | 'totalCentavos'
  | 'tributosCentavos'
>;

/** La otra parte: el receptor de lo emitido o el emisor de lo recibido. */
export interface Counterpart {
  readonly documento?: number | string;
  readonly nombre?: string;
  readonly tipoDocumento?: number;
}

const receiverOf = (record: StoredVoucherRecord): Counterpart => ({
  documento: documentOf(record),
  nombre: record.receptorNombre,
  tipoDocumento: record.receptorTipoDocumento,
});

export function serializeRecord(
  record: ExportedVoucher,
  role: 'emisor' | 'receptor',
  { documento, nombre, tipoDocumento }: Counterpart,
) {
  const { tipo } = record;
  const amount = (cents: number | undefined) => orNull(optionalPesos(signedCents(tipo, cents)));

  return {
    atajo: orNull(voucherShortcutByArcaType(tipo)),
    cae: record.cae,
    comprobante: arcaVoucherName(tipo),
    cotizacion: orNull(fromDecimalText(record.cotizacion)),
    exento: amount(record.exentoCentavos),
    fecha: record.fecha,
    iva: amount(record.ivaCentavos),
    letra: orNull(letterOf(tipo)),
    moneda: orNull(record.moneda),
    neto: amount(record.netoCentavos),
    noGravado: amount(record.noGravadoCentavos),
    numero: record.numero,
    numeroDocumento: orNull(documento),
    puntoVenta: record.puntoVenta,
    [role]: orNull(nombre),
    tipoArca: tipo,
    tipoDocumento: orNull(tipoDocumento),
    total: fromCents(signedCents(tipo, record.totalCentavos)),
    tributos: amount(record.tributosCentavos),
  };
}

export const serializeTotals = (totales: PeriodVouchers['totales']) =>
  totales.map(({ cantidad, moneda, totalCentavos }) => ({
    cantidad,
    moneda: orNull(moneda),
    total: fromCents(totalCentavos),
  }));

/** De quién y de dónde es lo guardado. */
export interface PeriodVouchersOwner {
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
}

/** El `--json` de `arcli comprobantes`, que es también el `.json` que exporta. */
export function serializePeriodVouchers(
  { completo, faltantes, filtros, periodo, records, totales }: PeriodVouchers,
  { cuit, environment }: PeriodVouchersOwner,
) {
  const { cliente } = filtros;

  return {
    completo,
    comprobantes: records.map((record) => serializeRecord(record, 'receptor', receiverOf(record))),
    cuit,
    entorno: environment,
    faltantes: faltantes.map(({ comando, desde, hasta, puntoVenta, tipo }) => ({
      comando,
      desde,
      hasta,
      puntoVenta,
      tipoArca: tipo,
    })),
    filtros: {
      cliente: cliente
        ? {
            alias: orNull(cliente.alias),
            nombre: orNull(cliente.nombre),
            numeroDocumento: cliente.numeroDocumento === undefined ? null : Number(cliente.numeroDocumento),
          }
        : null,
      puntoVenta: orNull(filtros.puntoVenta),
      tipoArca: orNull(filtros.tipo),
    },
    periodo: { desde: periodo.desde, hasta: periodo.hasta },
    totales: serializeTotals(totales),
  };
}

// --- CSV --------------------------------------------------------------------------------------------------------------

/** Un importe como lo lee una planilla en español: `-1210,00`, sin separador de miles. */
function csvAmount(cents: number | undefined): string {
  return cents === undefined ? '' : fromCents(cents).toFixed(2).replace('.', ',');
}

/** `1450.500000` como `1450,5`. */
function csvRate(rate: string | undefined): string {
  return rate === undefined ? '' : String(Number(rate)).replace('.', ',');
}

/**
 * Un texto de afuera (el nombre del receptor, su ID): si empieza como una fórmula, con un apóstrofo adelante, para que
 * la planilla no la ejecute. Las comillas del CSV no alcanzan: las saca antes de mirar el primer carácter.
 */
function csvText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Entre comillas si tiene el separador, comillas o un salto de línea. */
function csvCell(cell: string): string {
  return /[;"\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

export type CsvColumn<R> = readonly [title: string, cell: (record: R) => string];

export const voucherColumns = <R extends ExportedVoucher>(
  role: 'Emisor' | 'Receptor',
  counterpartOf: (record: R) => Counterpart,
): ReadonlyArray<CsvColumn<R>> => [
  ['Fecha', ({ fecha }) => formatArgentineDate(fecha)],
  ['Tipo', ({ tipo }) => arcaVoucherName(tipo)],
  ['Letra', ({ tipo }) => letterOf(tipo) ?? ''],
  ['Punto de venta', ({ puntoVenta }) => String(puntoVenta)],
  ['Número', ({ numero }) => String(numero)],
  ['Documento', (record) => csvText(String(counterpartOf(record).documento ?? ''))],
  [role, (record) => csvText(counterpartOf(record).nombre ?? '')],
  ['Moneda', ({ moneda }) => moneda ?? ''],
  ['Cotización', ({ cotizacion }) => csvRate(cotizacion)],
  ['Neto', ({ netoCentavos, tipo }) => csvAmount(signedCents(tipo, netoCentavos))],
  ['No gravado', ({ noGravadoCentavos, tipo }) => csvAmount(signedCents(tipo, noGravadoCentavos))],
  ['Exento', ({ exentoCentavos, tipo }) => csvAmount(signedCents(tipo, exentoCentavos))],
  ['IVA', ({ ivaCentavos, tipo }) => csvAmount(signedCents(tipo, ivaCentavos))],
  ['Tributos', ({ tipo, tributosCentavos }) => csvAmount(signedCents(tipo, tributosCentavos))],
  ['Total', ({ tipo, totalCentavos }) => csvAmount(signedCents(tipo, totalCentavos))],
  ['CAE', ({ cae }) => cae],
];

/** Con BOM, para que Excel lea las tildes, y `;` entre columnas, que es lo que separa un Excel en español. */
export function toCsv<R>(columns: ReadonlyArray<CsvColumn<R>>, records: readonly R[]): string {
  const rows = [columns.map(([title]) => title), ...records.map((record) => columns.map(([, cell]) => cell(record)))];

  return `\uFEFF${rows.map((cells) => `${cells.map(csvCell).join(';')}\r\n`).join('')}`;
}

// --- El archivo -------------------------------------------------------------------------------------------------------

export type ExportFormat = 'csv' | 'json';

/** El formato, por la extensión del archivo. */
export function exportFormatOf(path: string): ExportFormat {
  const extension = /\.(csv|json)$/i.exec(path)?.[1]?.toLowerCase();

  if (extension !== 'csv' && extension !== 'json') {
    throw new InputValidationError(`\`--exportar\` "${path}" tiene que terminar en .csv o .json.`);
  }

  return extension;
}

/** El nombre que propone el asistente, con los días del período. */
export function exportFileName({ desde, hasta }: VoucherDateRange, format: ExportFormat): string {
  return `comprobantes-${desde}${desde === hasta ? '' : `-a-${hasta}`}.${format}`;
}

/** Lo que lleva el archivo. */
export function periodVouchersFile(format: ExportFormat, result: PeriodVouchers, owner: PeriodVouchersOwner): string {
  return format === 'csv'
    ? toCsv(voucherColumns('Receptor', receiverOf), result.records)
    : `${renderJson(serializePeriodVouchers(result, owner))}\n`;
}
