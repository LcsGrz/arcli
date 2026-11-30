import type { BillingExecutionResult } from '../../billing/billing.types.internal';
import type { ExportExecutionResult, ExportIssuedVoucher } from '../../export/export.types';
import type { IssuedVoucher } from '../voucher-history';
import type { SaveOutcome, StoredVoucherRecord, VoucherRecord, VoucherRecordStore } from '../voucher-record-store';

/*
 * Tests primero (LIBRO-1 PR 1): la API que proponen docs/backlog/diseno-libro-1.md (2.2) y el esquema v1
 * (src/services/data/vouchers-schema.ts), escrita antes del código. Cada nombre es camelCase de su columna. Cuando el
 * puerto real tenga estos campos, estos tipos se borran y los tests usan los de voucher-record-store.ts.
 */

/** Una fila de `alicuotas_iva`; `orden` es la posición en la lista. */
interface RecordIvaAliquot {
  readonly alicuotaId: number;
  readonly baseCentavos: number;
  readonly importeCentavos: number;
}

/** Una fila de `tributos`. `alicuota` en TEXT decimal. */
interface RecordTax {
  readonly alicuota?: string;
  readonly baseCentavos?: number;
  readonly descripcion?: string;
  readonly importeCentavos: number;
  readonly tributoId: number;
}

/** Una fila de `opcionales`. */
interface RecordOptional {
  readonly opcionalId: string;
  readonly valor?: string;
}

/** Una fila de `asociados`. `fecha` en `YYYY-MM-DD`. */
interface RecordAssociated {
  readonly cuit?: string;
  readonly fecha?: string;
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Una fila de `items`: cantidad, precio, bonificación y total en TEXT decimal con 6 decimales. */
interface RecordItem {
  readonly alicuotaIvaId?: number;
  readonly bonificacion?: string;
  readonly cantidad?: string;
  readonly codigo?: string;
  readonly descripcion?: string;
  readonly enviadoAArca: boolean;
  readonly precioUnitario?: string;
  readonly total?: string;
  readonly unidad?: number;
}

/** La fila de `exportacion` (solo la E). */
interface RecordExport {
  readonly formaPago?: string;
  readonly idSolicitud?: number;
  readonly idioma?: number;
  readonly incoterm?: string;
  readonly incotermDescripcion?: string;
  readonly observaciones?: string;
  readonly observacionesComerciales?: string;
  readonly permisoExistente?: string;
  readonly tipoExpo?: number;
}

/** Una fila de `permisos` (solo la E). */
interface RecordPermit {
  readonly destino?: number;
  readonly permiso: string;
}

/** Un crudo para `documentos`: `entrada`, `solicitud`, `respuesta`, `consulta`, `pdf-entrada`. */
interface RecordDocument {
  readonly clase: string;
  readonly contenido: unknown;
  readonly operacion?: string;
}

/** El detalle opcional que suma LIBRO-1 a `VoucherRecord`. Fechas `YYYY-MM-DD`, dinero en centavos. */
interface VoucherRecordDetail {
  readonly actividades?: readonly number[];
  readonly alicuotasIva?: readonly RecordIvaAliquot[];
  readonly asociados?: readonly RecordAssociated[];
  readonly caeVencimiento?: string;
  readonly concepto?: number;
  readonly cotizacion?: string;
  readonly cotizacionFecha?: string;
  readonly descripcion?: string;
  readonly detalleCompleto?: boolean;
  readonly documentos?: readonly RecordDocument[];
  readonly exentoCentavos?: number;
  readonly exportacion?: RecordExport;
  readonly items?: readonly RecordItem[];
  readonly ivaCentavos?: number;
  readonly loteId?: string;
  readonly mismaMoneda?: boolean;
  readonly moneda?: string;
  readonly netoCentavos?: number;
  readonly noGravadoCentavos?: number;
  readonly observacionesArca?: readonly string[];
  readonly opcionales?: readonly RecordOptional[];
  readonly periodoAsociadoDesde?: string;
  readonly periodoAsociadoHasta?: string;
  readonly permisos?: readonly RecordPermit[];
  readonly receptorCondicionIva?: number;
  readonly receptorCuitPais?: string;
  readonly receptorDomicilio?: string;
  readonly receptorIdImpositivo?: string;
  readonly receptorNombre?: string;
  readonly receptorNumeroDocumento?: string;
  readonly receptorPais?: number;
  readonly receptorTipoDocumento?: number;
  readonly resultado?: string;
  readonly servicioDesde?: string;
  readonly servicioHasta?: string;
  readonly tributos?: readonly RecordTax[];
  readonly tributosCentavos?: number;
  readonly vencimientoPago?: string;
}

export type DetailedVoucherRecord = VoucherRecord & VoucherRecordDetail;

/** Una diferencia entre lo guardado y lo que trajo ARCA (`SaveOutcome.differences`). */
interface RecordDifference {
  readonly field: string;
}

type DetailedSaveOutcome = SaveOutcome & { readonly differences?: readonly RecordDifference[] };

/** El puerto con las operaciones nuevas de LIBRO-1. */
export interface LibroVoucherRecordStore extends VoucherRecordStore {
  findByCae(cae: string): Promise<(StoredVoucherRecord & VoucherRecordDetail) | undefined>;
  /** Una sola lectura: los vigentes de esos números (los que no están, no vienen). */
  findByNumbers(
    tipo: number,
    puntoVenta: number,
    numeros: readonly number[],
  ): Promise<ReadonlyArray<StoredVoucherRecord & VoucherRecordDetail>>;
  recordLastNumber(tipo: number, puntoVenta: number, numero: number): Promise<void>;
  save(record: DetailedVoucherRecord): Promise<DetailedSaveOutcome>;
  /** Todo en una transacción; un resultado por registro, en el mismo orden. */
  saveAll(records: readonly DetailedVoucherRecord[]): Promise<readonly DetailedSaveOutcome[]>;
}

/** `IssuedVoucher` con el tipo de emisión que lee services/arca de `EmisionTipo`. */
export type IssuedVoucherWithEmission = IssuedVoucher & { readonly emissionType?: 'CAE' | 'CAEA' };

/** Lo que exporta src/modules/vouchers/voucher-record.mapping.ts. `undefined` es "no guardar". */
export interface VoucherRecordMapping {
  exportIssuedVoucherFromRecord(record: DetailedVoucherRecord): ExportIssuedVoucher;
  issuedVoucherFromRecord(record: DetailedVoucherRecord): IssuedVoucherWithEmission;
  recordFromBillingEmission(
    result: BillingExecutionResult,
    options?: { readonly loteId?: string },
  ): DetailedVoucherRecord | undefined;
  recordFromExportEmission(
    result: ExportExecutionResult,
    options?: { readonly loteId?: string },
  ): DetailedVoucherRecord | undefined;
  recordFromExportIssuedVoucher(voucher: ExportIssuedVoucher): DetailedVoucherRecord | undefined;
  recordFromIssuedVoucher(
    voucher: IssuedVoucherWithEmission,
    scope: { readonly puntoVenta: number; readonly tipo: number },
  ): DetailedVoucherRecord | undefined;
}

/**
 * El módulo de los mapeos, si ya existe. Se carga con una ruta variable para que este archivo compile y corra antes
 * de que exista (cada test falla con "todavía no existe"); al implementarlo, cambiar por un import estático.
 */
export async function loadVoucherRecordMapping(): Promise<VoucherRecordMapping> {
  const path = new URL('../voucher-record.mapping.ts', import.meta.url).href;
  const loaded = (await import(/* @vite-ignore */ path).catch(() => undefined)) as VoucherRecordMapping | undefined;

  if (loaded === undefined) {
    throw new Error('src/modules/vouchers/voucher-record.mapping.ts todavía no existe (LIBRO-1 PR 1).');
  }

  return loaded;
}

/** Una Factura A ficticia con todo el detalle de A/B/C (CUIT de prueba). Cada test cambia lo que le importa. */
export function detailedRecord(overrides: Partial<DetailedVoucherRecord> = {}): DetailedVoucherRecord {
  return {
    alicuotasIva: [{ alicuotaId: 5, baseCentavos: 1_000_000, importeCentavos: 210_000 }],
    asociados: [],
    caeVencimiento: '2026-12-06',
    cae: '76123456789012',
    concepto: 2,
    cotizacion: '1.000000',
    descripcion: 'Servicios de noviembre',
    detalleCompleto: true,
    exentoCentavos: 0,
    fecha: '2026-11-26',
    fuente: 'emitido',
    ivaCentavos: 210_000,
    mismaMoneda: false,
    moneda: 'PES',
    netoCentavos: 1_000_000,
    noGravadoCentavos: 0,
    numero: 1,
    opcionales: [],
    puntoVenta: 2,
    receptorCondicionIva: 1,
    receptorDomicilio: 'Calle Falsa 123',
    receptorNombre: 'Cliente de Prueba SA',
    receptorNumeroDocumento: '20111111112',
    receptorTipoDocumento: 80,
    resultado: 'A',
    servicio: 'wsfe',
    servicioDesde: '2026-11-01',
    servicioHasta: '2026-11-30',
    tipo: 1,
    totalCentavos: 1_245_000,
    tributos: [
      { alicuota: '3.5', baseCentavos: 1_000_000, descripcion: 'IIBB', importeCentavos: 35_000, tributoId: 2 },
    ],
    tributosCentavos: 35_000,
    vencimientoPago: '2026-12-10',
    ...overrides,
  };
}

/** Una Factura E ficticia (wsfex) con todo el detalle. */
export function detailedExportRecord(overrides: Partial<DetailedVoucherRecord> = {}): DetailedVoucherRecord {
  return {
    actividades: [620100],
    caeVencimiento: '2026-11-09',
    cae: '76111111111111',
    cotizacion: '1174.500000',
    detalleCompleto: true,
    exportacion: {
      formaPago: 'Transferencia',
      idioma: 1,
      incoterm: 'FOB',
      incotermDescripcion: 'Free on board',
      permisoExistente: 'S',
      tipoExpo: 1,
    },
    fecha: '2026-10-30',
    fuente: 'emitido',
    items: [
      {
        bonificacion: '0.000000',
        cantidad: '2.500000',
        codigo: 'P-1',
        descripcion: 'Producto de prueba',
        enviadoAArca: true,
        precioUnitario: '600.000000',
        total: '1500.000000',
        unidad: 7,
      },
    ],
    mismaMoneda: true,
    moneda: 'DOL',
    numero: 12,
    permisos: [{ destino: 212, permiso: '26001EC01000001A' }],
    puntoVenta: 4,
    receptorCuitPais: '50000000016',
    receptorDomicilio: '123 Main St',
    receptorIdImpositivo: '12-3456789',
    receptorNombre: 'ACME LLC',
    receptorPais: 212,
    resultado: 'A',
    servicio: 'wsfex',
    tipo: 19,
    totalCentavos: 150_000,
    ...overrides,
  };
}

/** Sin `documentos` ni `savedAt`: lo que vuelve igual al leer. */
export function withoutRawData(record: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'documentos' && key !== 'savedAt'));
}
