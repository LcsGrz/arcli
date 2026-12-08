import { detailedExportRecord, detailedRecord } from '../../../vouchers/__tests__/voucher-record.fixtures';
import type { StoredVoucherRecord, VoucherRecord } from '../../../vouchers/voucher-record-store';

/*
 * Los comprobantes de noviembre de 2026 de los archivos esperados (`LIBRO_IVA_DIGITAL_VENTAS_*.txt`), en el mismo
 * orden. Todo es ficticio: CUITs de prueba, nombres inventados y CAEs que no existen. `LIBRO_IVA_DIGITAL_VENTAS.md`
 * explica, campo por campo, qué línea sale de cada uno.
 */

const SAVED_AT = '2026-12-01T12:00:00.000Z';

/**
 * Sin tributos, en pesos y con el detalle completo: cada caso cambia lo suyo. Sin cambiar nada, es una Factura A de
 * $ 10.000 + 21 % ($ 12.100), que entra en el libro.
 */
const NO_TAXES = {
  cotizacion: '1.000000',
  detalleCompleto: true,
  exentoCentavos: 0,
  moneda: 'PES',
  noGravadoCentavos: 0,
  puntoVenta: 3,
  totalCentavos: 1_210_000,
  tributos: [],
  tributosCentavos: 0,
} as const;

const ACME = {
  receptorNombre: 'ACME S.A.',
  receptorNumeroDocumento: '30711111111',
  receptorTipoDocumento: 80,
} as const;

/** Una A o B de ARCLI guardada en la base. */
export function storedRecord(overrides: Partial<VoucherRecord>): StoredVoucherRecord {
  const record = { ...detailedRecord({ ...NO_TAXES, ...overrides }), savedAt: SAVED_AT };
  delete record.documentos;

  return record;
}

/** Lo mismo, sin nombre del receptor (como lo trae `consultar` de ARCA, que no lo informa en A/B/C). */
export function storedRecordWithoutName(overrides: Partial<VoucherRecord>): StoredVoucherRecord {
  const record = { ...storedRecord(overrides) };
  delete record.receptorNombre;

  return record;
}

/** Una E guardada: sin alícuotas ni neto, como la guarda WSFEX. */
export function storedExportRecord(overrides: Partial<VoucherRecord>): StoredVoucherRecord {
  const record = { ...detailedExportRecord(overrides), savedAt: SAVED_AT };
  delete record.documentos;

  return record;
}

const iva = (alicuotaId: number, baseCentavos: number, importeCentavos: number) => ({
  alicuotaId,
  baseCentavos,
  importeCentavos,
});

/** Los once casos, en el orden de las líneas de `LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt`. */
export const NOVEMBER_RECORDS: readonly StoredVoucherRecord[] = [
  // 1. Factura A con 21 % y 10,5 %.
  storedRecord({
    ...ACME,
    alicuotasIva: [iva(5, 10_000_000, 2_100_000), iva(4, 5_000_000, 525_000)],
    cae: '86000000000001',
    fecha: '2026-11-03',
    ivaCentavos: 2_625_000,
    netoCentavos: 15_000_000,
    numero: 101,
    tipo: 1,
    totalCentavos: 17_625_000,
  }),
  // 2. Factura B a consumidor final sin identificar (documento 99, sin nombre guardado).
  storedRecordWithoutName({
    alicuotasIva: [iva(5, 1_000_000, 210_000)],
    cae: '86000000000002',
    fecha: '2026-11-05',
    ivaCentavos: 210_000,
    netoCentavos: 1_000_000,
    numero: 201,
    receptorCondicionIva: 5,
    receptorNumeroDocumento: '0',
    receptorTipoDocumento: 99,
    tipo: 6,
    totalCentavos: 1_210_000,
  }),
  // 3. Factura B a un DNI, con ñ y tildes en el nombre.
  storedRecord({
    alicuotasIva: [iva(5, 826_446, 173_554)],
    cae: '86000000000003',
    fecha: '2026-11-06',
    ivaCentavos: 173_554,
    netoCentavos: 826_446,
    numero: 202,
    receptorCondicionIva: 5,
    receptorNombre: 'Peña Martínez, José',
    receptorNumeroDocumento: '12345678',
    receptorTipoDocumento: 96,
    tipo: 6,
    totalCentavos: 1_000_000,
  }),
  // 4. Nota de crédito A: los importes van en positivo.
  storedRecord({
    ...ACME,
    alicuotasIva: [iva(5, 100_000, 21_000)],
    asociados: [{ numero: 101, puntoVenta: 3, tipo: 1 }],
    cae: '86000000000004',
    fecha: '2026-11-10',
    ivaCentavos: 21_000,
    netoCentavos: 100_000,
    numero: 15,
    tipo: 3,
    totalCentavos: 121_000,
  }),
  // 5. Factura A en dólares: cotización con 6 decimales, importes en moneda original.
  storedRecord({
    alicuotasIva: [iva(5, 100_000, 21_000)],
    cae: '86000000000005',
    cotizacion: '1452.123456',
    fecha: '2026-11-12',
    ivaCentavos: 21_000,
    moneda: 'DOL',
    netoCentavos: 100_000,
    numero: 102,
    receptorNombre: 'Globo Servicios SRL',
    receptorNumeroDocumento: '20111111112',
    receptorTipoDocumento: 80,
    tipo: 1,
    totalCentavos: 121_000,
  }),
  // 6. Factura A solo exenta: sin filas de alícuota en la base.
  storedRecord({
    ...ACME,
    alicuotasIva: [],
    cae: '86000000000006',
    exentoCentavos: 5_000_000,
    fecha: '2026-11-14',
    ivaCentavos: 0,
    netoCentavos: 0,
    numero: 103,
    tipo: 1,
    totalCentavos: 5_000_000,
  }),
  // 7. FCE A, con vencimiento de pago (que no va al campo 22).
  storedRecord({
    ...ACME,
    alicuotasIva: [iva(5, 200_000_000, 42_000_000)],
    cae: '86000000000007',
    fecha: '2026-11-17',
    ivaCentavos: 42_000_000,
    netoCentavos: 200_000_000,
    numero: 7,
    opcionales: [{ opcionalId: '2101', valor: '0000000000000000000000' }],
    tipo: 201,
    totalCentavos: 242_000_000,
    vencimientoPago: '2026-12-17',
  }),
  // 8. Recibo B a un DNI.
  storedRecord({
    alicuotasIva: [iva(5, 50_000, 10_500)],
    cae: '86000000000008',
    fecha: '2026-11-20',
    ivaCentavos: 10_500,
    netoCentavos: 50_000,
    numero: 9,
    receptorCondicionIva: 5,
    receptorNombre: 'Sosa, Ana',
    receptorNumeroDocumento: '23456789',
    receptorTipoDocumento: 96,
    tipo: 9,
    totalCentavos: 60_500,
  }),
  // 9. Factura E en dólares, a un cliente del exterior (CUIT país de prueba).
  storedExportRecord({
    cae: '86000000000009',
    cotizacion: '1450.500000',
    fecha: '2026-11-21',
    moneda: 'DOL',
    numero: 31,
    puntoVenta: 4,
    receptorCuitPais: '55000002126',
    receptorNombre: 'Acme Inc.',
    totalCentavos: 250_000,
  }),
  // 10. Factura A con un nombre de 60 caracteres: se corta a 30.
  storedRecord({
    alicuotasIva: [iva(5, 300_000, 63_000)],
    cae: '86000000000010',
    fecha: '2026-11-25',
    ivaCentavos: 63_000,
    netoCentavos: 300_000,
    numero: 104,
    receptorNombre: 'Compañía Industrial y Comercial del Litoral Sociedad Anónima',
    receptorNumeroDocumento: '30722222223',
    receptorTipoDocumento: 80,
    tipo: 1,
    totalCentavos: 363_000,
  }),
  // 11. Factura B con € en el nombre: no está en Latin-1 y se escribe EUR.
  storedRecord({
    alicuotasIva: [iva(5, 20_000, 4_200)],
    cae: '86000000000011',
    fecha: '2026-11-28',
    ivaCentavos: 4_200,
    netoCentavos: 20_000,
    numero: 203,
    receptorCondicionIva: 4,
    receptorNombre: 'Café € Norte',
    receptorNumeroDocumento: '27222222228',
    receptorTipoDocumento: 80,
    tipo: 6,
    totalCentavos: 24_200,
  }),
];
