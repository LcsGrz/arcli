import type { VoucherRequest } from '../../billing/voucher-request';
import type { ExportVoucherPayload } from '../../export/export.types';
import type { NewPending } from '../pending-store';

/* Pendientes ficticios de los tests de la cola: la suite de contrato, las transiciones y el adaptador de SQLite. */

export function billingRequest(overrides: Partial<VoucherRequest> = {}): VoucherRequest {
  const numero = overrides.CbteDesde ?? 41;

  return {
    CantReg: 1,
    CbteDesde: numero,
    CbteFch: '20261126',
    CbteHasta: numero,
    CbteTipo: 11,
    Concepto: 1,
    CondicionIVAReceptorId: 5,
    DocNro: 12345678,
    DocTipo: 96,
    ImpIVA: 0,
    ImpNeto: 1234.35,
    ImpOpEx: 0,
    ImpTotConc: 0,
    ImpTotal: 1234.35,
    ImpTrib: 0,
    MonCotiz: 1,
    MonId: 'PES',
    PtoVta: 2,
    ...overrides,
  };
}

export function exportRequest(overrides: Partial<ExportVoucherPayload> = {}): ExportVoucherPayload {
  return {
    Cbte_Tipo: 19,
    Cbte_nro: 7,
    Cliente: 'Acme Inc.',
    Domicilio_cliente: '1 Main St',
    Dst_cmp: 212,
    Fecha_cbte: '20261126',
    Forma_pago: 'Transferencia',
    Id: 9001,
    Id_impositivo: 'US-000-TEST',
    Idioma_cbte: 1,
    Imp_total: 100.5,
    Incoterms: '',
    Incoterms_Ds: '',
    Items: { Item: [] },
    Moneda_Id: 'DOL',
    Moneda_ctz: 1500,
    Obs: '',
    Obs_comerciales: '',
    Permiso_existente: '',
    Punto_vta: 3,
    Tipo_expo: 2,
    ...overrides,
  };
}

const BILLING = {
  atajo: 'fc',
  contexto: { descripcion: 'Clases de noviembre', receptorNombre: 'Juana Prueba' },
  entrada: { descripcion: 'Clases de noviembre', montoTotal: 1234.35, puntoVenta: 2 },
  puntoVenta: 2,
  receptor: '12345678',
  servicio: 'wsfe',
  tipo: 11,
} as const;

/** Una Factura C que se está por mandar. */
export function emissionPending(solicitud = billingRequest()): NewPending {
  return { ...BILLING, origen: 'emision', solicitud };
}

/** La misma, que no se llegó a mandar porque ARCA no contestó el último número. */
export function queuedPending(): NewPending {
  return {
    ...BILLING,
    error: { codigo: 'ARCA_UNAVAILABLE', texto: 'ARCA no contesta' },
    fecha: '2026-11-26',
    moneda: 'PES',
    origen: 'cola',
    totalCentavos: 123_435,
  };
}

/** Una Factura E que se está por mandar. */
export function exportPending(solicitud = exportRequest()): NewPending {
  return {
    atajo: 'e',
    contexto: { paisNombre: 'ESTADOS UNIDOS' },
    entrada: { puntoVenta: 3, receptorNombre: 'Acme Inc.' },
    origen: 'emision',
    puntoVenta: 3,
    receptor: 'Acme Inc.',
    servicio: 'wsfex',
    solicitud,
    tipo: 19,
  };
}
