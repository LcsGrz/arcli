import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, vi } from 'vitest';

import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { openSqliteVoucherRecordStore } from '../../../services/data';
import { soapAnswer } from '../../../testing/arca-server';
import { databaseSnapshot } from '../../../testing/database-snapshot';
import { type CsvVoucher, issuedCsv } from '../../../testing/issued-csv';
import { localDataPathsFor } from '../../../testing/local-data-seed';
import { confirm } from '../../interactive/prompts';

import { arca, location, plain, type Run, run } from './pendientes.fixture';

/**
 * Lo común de los tests de `arcli comprobantes importar`: el programa entero, SQLite de verdad y el SDK contra el ARCA
 * falso, con los hooks de `usePendingCommands`. Se importa en producción; lo que se mira es la base, antes y después.
 *
 * Lo que eligieron estos tests y el plan no fija: los códigos de `motivo` y que cada no importado traiga `comando`.
 */

type Motive = 'cae-en-otro-numero' | 'ilegible' | 'moneda-extranjera' | 'otro-cae' | 'rango' | 'tipo-desconocido';

export interface ImportJson {
  readonly avisos: readonly string[];
  readonly completados: number;
  readonly iguales: number;
  readonly importado: boolean;
  readonly noImportados: ReadonlyArray<{
    /** El `arcli consultar` que lo trae de ARCA; `null` si no sirve. */
    readonly comando: string | null;
    /** `null` si la fila no se pudo leer. */
    readonly comprobante: string | null;
    readonly linea: number;
    readonly motivo: Motive;
  }>;
  readonly nuevos: number;
  /** El que abarcan los comprobantes, los dos días incluidos. */
  readonly periodo: { readonly desde: string; readonly hasta: string } | null;
}

export const vouchersFile = (environment: ArcliEnvironment = 'produccion') =>
  localDataPathsFor(location().dataDirectory, location().cuit).vouchersFile(environment);

export const base = (environment?: ArcliEnvironment) => databaseSnapshot(vouchersFile(environment));

export const store = (environment: ArcliEnvironment = 'produccion') =>
  openSqliteVoucherRecordStore({
    backups: { enabled: false },
    clock: { now: () => new Date() },
    ...location(environment),
    version: '0.0.0-test',
  });

/** Lo guardado, por CAE, como lo leen los demás comandos. */
export async function saved(environment?: ArcliEnvironment) {
  const { records } = await store(environment).readPeriod('1900-01-01', '2999-12-31');

  return new Map(records.map((record) => [record.cae, record]));
}

let cae = 0;

/** Un CAE ficticio que no se repite. */
export const nextCae = () => String(86_400_000_000_000 + ++cae);

/** Una Factura C del punto de venta 3, como viene en el archivo. */
export const invoiceC = (numero: number, changes: Partial<CsvVoucher> = {}): CsvVoucher => ({
  cae: nextCae(),
  numero,
  total: 100_000,
  ...changes,
});

/** El mismo comprobante, como lo guardó ARCLI al emitirlo: con lo que se mandó a ARCA. */
export const emitted = (voucher: CsvVoucher, changes: Partial<VoucherRecord> = {}): VoucherRecord => ({
  alicuotasIva: [],
  asociados: [],
  cae: voucher.cae,
  concepto: 1,
  cotizacion: '1.000000',
  detalleCompleto: true,
  exentoCentavos: 0,
  fecha: voucher.fecha ?? '2026-10-05',
  fuente: 'emitido',
  ivaCentavos: voucher.iva ?? 0,
  moneda: 'PES',
  netoCentavos: voucher.neto ?? voucher.total,
  noGravadoCentavos: 0,
  numero: voucher.numero,
  opcionales: [],
  puntoVenta: voucher.puntoVenta ?? 3,
  receptorNumeroDocumento: voucher.receptorNumero ?? '0',
  receptorTipoDocumento: voucher.receptorTipo ?? 99,
  servicio: 'wsfe',
  tipo: voucher.tipo ?? 11,
  totalCentavos: voucher.total,
  tributos: [],
  tributosCentavos: 0,
  ...changes,
});

/** ARCA tiene ese comprobante, o en su número uno con esos cambios. */
export function arcaHas(voucher: CsvVoucher, changes: Readonly<Record<string, unknown>> = {}): void {
  const { iva = 0, neto = voucher.total, numero, total } = voucher;

  arca().keep('FECAESolicitar', numero, {
    CbteDesde: numero,
    CbteFch: (voucher.fecha ?? '2026-10-05').replaceAll('-', ''),
    CbteHasta: numero,
    CbteTipo: voucher.tipo ?? 11,
    CodAutorizacion: voucher.cae,
    Concepto: 1,
    DocNro: voucher.receptorNumero ?? 0,
    DocTipo: voucher.receptorTipo ?? 99,
    EmisionTipo: 'CAE',
    FchVto: '20261115',
    ImpIVA: iva / 100,
    ImpNeto: neto / 100,
    ImpOpEx: 0,
    ImpTotal: total / 100,
    ImpTotConc: 0,
    ImpTrib: 0,
    MonCotiz: 1,
    MonId: 'PES',
    PtoVta: voucher.puntoVenta ?? 3,
    Resultado: 'A',
    ...changes,
  });
}

/** ARCA informa esos puntos de venta para web services. Sin esto, no informa ninguno. */
export const arcaInformsPoints = (...numbers: readonly number[]): void =>
  arca().respond((operation) =>
    operation === 'FEParamGetPtosVenta'
      ? {
          cuerpo: soapAnswer(
            operation,
            `<FEParamGetPtosVentaResult><ResultGet>${numbers.map((Nro) => `<PtoVenta><Nro>${Nro}</Nro><EmisionTipo>CAE</EmisionTipo><Bloqueado>N</Bloqueado><FchBaja>NULL</FchBaja></PtoVenta>`).join('')}</ResultGet></FEParamGetPtosVentaResult>`,
          ),
          estado: 200,
        }
      : undefined,
  );

/** Escribe el archivo y devuelve su ruta. */
export function csvFile(content: Buffer | readonly CsvVoucher[] | string, name = 'emitidos.csv'): string {
  const path = join(location().dataDirectory, 'descargas', name);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Array.isArray(content) ? issuedCsv(content as readonly CsvVoucher[]) : (content as string));

  return path;
}

type Content = Parameters<typeof csvFile>[0];

/** `arcli comprobantes importar` con un archivo que tiene eso. */
export const importar = (content: Content, ...args: readonly string[]): Promise<Run> =>
  run('comprobantes', 'importar', csvFile(content), ...args);

/** `importar … --json`, que tiene que salir bien. */
export async function importJson(content: Content, ...args: readonly string[]): Promise<ImportJson> {
  const { code, stderr, stdout } = await importar(content, ...args, '--json');

  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as ImportJson;
}

/** `importar … --confirmar --json`, como lo corre un script. */
export const importAll = (content: Content) => importJson(content, '--confirmar');

export const countsOf = ({ completados, iguales, noImportados, nuevos }: ImportJson) => ({
  completados,
  iguales,
  noImportados: noImportados.length,
  nuevos,
});

/** El error de un `--json`: `codigo` y lo que se lee, con stdout vacío. */
export function errorOf({ code, stderr, stdout }: Run): { readonly codigo: string; readonly texto: string } {
  expect(code, `no falló: ${stdout}`).not.toBe(0);
  expect(stdout).toBe('');

  const { codigo, error, sugerencia } = JSON.parse(stderr) as Record<string, string | null>;

  return { codigo: String(codigo), texto: plain(`${error} ${sugerencia ?? ''}`) };
}

/** Lo que se leyó en las preguntas. */
export const asked = () => plain(JSON.stringify(vi.mocked(confirm).mock.calls));
