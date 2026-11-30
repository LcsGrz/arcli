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
