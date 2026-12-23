import type { BillingExecutionResult } from '../../billing/billing.types.internal';
import type { UnnumberedVoucherRequest } from '../../billing/voucher-request';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { getVoucherKindByShortcut } from '../../catalog/voucher-kind-map';
import type { ExportExecutionResult, ExportVoucherPayload } from '../../export/export.types';
import type { VoucherRecord } from '../voucher-record-store';

/*
 * Comprobantes ficticios con todo el detalle de LIBRO-1, para los tests de los mapeos y del adaptador (CUITs de
 * prueba). Cada nombre es el de su columna del esquema v1 en camelCase.
 */

/** Una Factura A ficticia con todo el detalle de A/B/C (CUIT de prueba). Cada test cambia lo que le importa. */
export function detailedRecord(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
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
export function detailedExportRecord(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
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

/** El CAE de `billingResult`. */
const EMITTED_CAE = '76123456789012';

/** Una Factura A ficticia emitida con CAE (CUIT de prueba). */
export function billingResult(
  payload: Partial<UnnumberedVoucherRequest> = {},
  overrides: Partial<BillingExecutionResult> = {},
): BillingExecutionResult {
  const voucherKind = getVoucherKindByShortcut('fa');

  if (!voucherKind) {
    throw new Error('Falta el atajo fa.');
  }

  return {
    dryRun: false,
    environment: 'testing',
    payload: {
      CantReg: 1,
      CbteFch: '20261126',
      CbteTipo: voucherKind.arcaType,
      Concepto: 2,
      CondicionIVAReceptorId: 1,
      DocNro: 20111111112,
      DocTipo: 80,
      FchServDesde: '20261101',
      FchServHasta: '20261130',
      FchVtoPago: '20261210',
      ImpIVA: 2100,
      ImpNeto: 10_000,
      ImpOpEx: 0,
      ImpTotConc: 0,
      ImpTotal: 12_100,
      ImpTrib: 0,
      Iva: [{ BaseImp: 10_000, Id: 5, Importe: 2100 }],
      MonCotiz: 1,
      MonId: 'PES',
      PtoVta: 2,
      ...payload,
    },
    receiver: { ivaConditionFromPadron: false, name: 'Cliente de Prueba SA' },
    response: {
      arcaNumber: 15,
      cae: EMITTED_CAE,
      caeVencimiento: '20261206',
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      raw: { CbteDesde: 15, CodAutorizacion: EMITTED_CAE },
      resultado: 'A',
      status: 'aprobado',
      suggestions: [],
    },
    voucherKind,
    voucherNumber: 15,
    ...overrides,
  };
}

/** Una Factura E ficticia de servicios emitida con CAE. */
export function exportResult(
  payload: Partial<ExportVoucherPayload> = {},
  overrides: Partial<ExportExecutionResult> = {},
): ExportExecutionResult {
  return {
    display: { unitNames: {} },
    dryRun: false,
    environment: 'testing',
    payload: {
      Actividades: { Actividad: [{ Id: 620100 }] },
      CanMisMonExt: 'S',
      Cbte_nro: 12,
      Cbte_Tipo: 19,
      Cliente: 'ACME LLC',
      Cuit_pais_cliente: 50000000016,
      Domicilio_cliente: '123 Main St',
      Dst_cmp: 212,
      Fecha_cbte: '20261030',
      Forma_pago: 'Transferencia',
      Id: 5,
      Id_impositivo: '12-3456789',
      Idioma_cbte: 1,
      Imp_total: 1500,
      Incoterms: '',
      Incoterms_Ds: '',
      Items: {
        Item: [
          {
            Pro_bonificacion: 0,
            Pro_codigo: 'S-1',
            Pro_ds: 'Servicios',
            Pro_precio_uni: 600,
            Pro_qty: 2.5,
            Pro_total_item: 1500,
            Pro_umed: 7,
          },
        ],
      },
      Moneda_ctz: 1174.5,
      Moneda_Id: 'DOL',
      Obs: '',
      Obs_comerciales: '',
      Permiso_existente: '',
      Punto_vta: 4,
      Tipo_expo: 2,
      ...payload,
    },
    response: {
      cae: '76111111111111',
      caeVencimiento: '20261109',
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      raw: null,
      resultado: 'A',
      status: 'aprobado',
      suggestions: [],
    },
    voucherKind: EXPORT_VOUCHER_KIND,
    ...overrides,
  };
}
