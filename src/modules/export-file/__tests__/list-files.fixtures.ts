import { summaryFile } from '../../billed-summary/billed-summary.export';
import type { BilledSummary } from '../../billed-summary/billed-summary.types';
import type { StoredClient } from '../../clients/client-store';
import { clientsFile } from '../../clients/clients.export';
import type { StoredItem } from '../../items/item-store';
import { itemsFile } from '../../items/items.export';
import type { StoredPending } from '../../pending/pending-store';
import { pendingsFile } from '../../pending/pendings.export';
import type { PeriodVouchers } from '../../period-vouchers/period-vouchers';
import { periodVouchersFile } from '../../period-vouchers/period-vouchers.export';
import type { ReceivedVouchers } from '../../period-vouchers/received-vouchers';
import { receivedVouchersFile } from '../../period-vouchers/received-vouchers.export';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';

/* Un registro con todo y otro con lo mínimo de cada lista que se exporta. Todos los datos son ficticios. */

/** El 1/12 a las 02:30 UTC todavía es 30/11 en Argentina. */
const LAST_USED = '2026-12-01T02:30:00.000Z';
const SAVED = { createdAt: '2026-11-01T12:00:00.000Z', id: 'id', updatedAt: '2026-11-01T12:00:00.000Z' };
const OWNER = { cuit: 20111111112, environment: 'produccion' } as const;

export const HARD_TEXT = 'ÑANDÚ & "Hijos" <SRL> 🦤\nsegunda línea';
export const FORMULA = '=HYPERLINK("http://example.com";"x")';

const CLIENTS: readonly StoredClient[] = [
  {
    ...SAVED,
    alias: 'nandu',
    condicionIva: 1,
    contacto: '@ana',
    cuitPais: '55000002126',
    domicilio: 'Av. Güemes 742',
    emails: ['a@example.com', 'b@example.com'],
    idImpositivo: '-US-1',
    lastUsedAt: LAST_USED,
    nombre: HARD_TEXT,
    nombreFantasia: FORMULA,
    notas: '-10 % de descuento',
    numeroDocumento: '30712222227',
    pais: 203,
    telefono: '+54 11 5555',
    tipoDocumento: 80,
    valoresPorDefecto: { abc: { descripcion: 'Abono' } },
  },
  { ...SAVED, nombre: 'José' },
];

const ITEMS: readonly StoredItem[] = [
  {
    ...SAVED,
    alias: 'diseno',
    codigo: '0012345678901234567',
    descripcion: 'Diseño',
    lastUsedAt: LAST_USED,
    moneda: 'PES',
    precio: 1_234_567.5,
    unidad: 'hora',
  },
  { ...SAVED, descripcion: '+Bonificado', moneda: 'DOL', precio: 0, unidad: 'unidad' },
];

const pending = (data: Partial<StoredPending>): StoredPending =>
  ({
    atajo: 'fc',
    createdAt: SAVED.createdAt,
    estado: 'sin-enviar',
    id: '12345678-0000-4000-8000-000000000000',
    origen: 'cola',
    puntoVenta: 3,
    servicio: 'wsfe',
    tipo: 11,
    updatedAt: SAVED.updatedAt,
    ...data,
  }) as StoredPending;

const PENDINGS: readonly StoredPending[] = [
  pending({
    contexto: { receptorNombre: FORMULA },
    fecha: '2026-11-30',
    moneda: 'PES',
    receptor: '30712222227',
    totalCentavos: 123_435,
  }),
  pending({}),
];

const voucher = (data: Partial<StoredVoucherRecord>): StoredVoucherRecord =>
  ({
    cae: '86000000000001',
    fecha: '2026-11-01',
    numero: 1,
    puntoVenta: 2,
    tipo: 11,
    totalCentavos: 0,
    ...data,
  }) as StoredVoucherRecord;

const FULL_VOUCHER = {
  cae: '86123456789012',
  cotizacion: '1450.500000',
  exentoCentavos: 10,
  fecha: '2026-03-01',
  ivaCentavos: 21_000,
  moneda: 'DOL',
  netoCentavos: 100_000,
  noGravadoCentavos: 0,
  numero: 99_999_999,
  puntoVenta: 99_998,
  totalCentavos: 121_010,
  tributosCentavos: 1,
};

const PERIOD = { desde: '2026-01-01', hasta: '2026-12-31' };

const VOUCHERS: PeriodVouchers = {
  completo: true,
  faltantes: [],
  filtros: {},
  periodo: PERIOD,
  records: [
    // Nota de Crédito A: resta.
    voucher({
      ...FULL_VOUCHER,
      receptorNombre: HARD_TEXT,
      receptorNumeroDocumento: '30712222227',
      receptorTipoDocumento: 80,
      tipo: 3,
    }),
    voucher({ receptorIdImpositivo: 'US-000-TEST', receptorNombre: FORMULA, tipo: 19 }),
    voucher({ receptorNumeroDocumento: '0' }),
  ],
  totales: [],
};

const RECEIVED: ReceivedVouchers = {
  periodo: PERIOD,
  records: [
    {
      ...FULL_VOUCHER,
      emisorNombre: 'PROVEEDOR SA',
      emisorNumeroDocumento: '30711111111',
      emisorTipoDocumento: 80,
      moneda: 'PES',
      monedaOriginal: 'USD',
      tipo: 1,
    },
  ],
  totales: [],
};

const SUMMARY: BilledSummary = {
  anterior: false,
  cantidad: 1234,
  comparacion: {
    clientesNuevos: 2,
    diferenciaCentavos: -123_456,
    periodo: { desde: '2025-01-01', hasta: '2025-11-30' },
    porcentaje: -12.34,
    totalCentavos: 1_000_000,
  },
  completo: true,
  dueDates: [],
  environment: 'produccion',
  faltantes: [],
  limite: {
    categoria: 'D',
    origen: 'categoria',
    porcentaje: 1234.56,
    restoCentavos: -5_000_050,
    topeCentavos: 3_062_865_143,
  },
  mejorCliente: {
    documento: 30711111111,
    nombre: 'ACME S.A.',
    porcentaje: 45.71,
    tipoDocumento: 80,
    totalCentavos: 456_789,
  },
  periodo: { ...PERIOD, cierre: '2026-12-31', hasta: '2026-11-30' },
  posteriores: { cantidad: 0, totalCentavos: 0 },
  tableNotices: [],
  totalCentavos: 3_067_865_193,
};

/** Lo que exporta cada comando. */
export const FILES = {
  clientes: clientsFile(CLIENTS),
  comprobantes: periodVouchersFile(VOUCHERS, OWNER),
  items: itemsFile(ITEMS),
  pendientes: pendingsFile(PENDINGS, 'produccion', []),
  recibidos: receivedVouchersFile(RECEIVED, OWNER),
  resumen: summaryFile(SUMMARY, OWNER),
} as const;

export const EMPTY_CLIENTS = clientsFile([]);
