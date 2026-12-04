import type { ClientData } from '../modules/clients/client-store';
import type { VoucherRecord } from '../modules/vouchers/voucher-record-store';

import { type At, copyVoucherBackup, movableClock, saveVouchersAt, seedClientStore } from './local-data-seed';

/**
 * Los datos de ejemplo de `yarn datos:ejemplo` (scripts/dev/datos-ejemplo.ts, TEST-26): clientes de prueba con alias y
 * razón social con prefijo `t-` y comprobantes de testing a su documento, con copias diarias y una de antes de migrar.
 * Todo es ficticio: los CUITs son de prueba (dígito verificador válido) y los emails, de example.com. Nunca toca
 * producción. Volver a sembrar no duplica: lo que ya estaba queda como estaba.
 */

/** Los clientes, con la hora de su último uso (uno distinto por cliente). */
const CLIENTS: readonly (ClientData & { readonly alias: string; readonly lastUsedAt: string })[] = [
  {
    alias: 't-acme',
    condicionIva: 1,
    contacto: 'María Gómez (compras)',
    domicilio: 'Av. Siempreviva 742, piso 5, CABA',
    emails: ['compras@example.com', 'pagos@example.com'],
    lastUsedAt: '2026-11-28T16:00:00.000Z',
    nombre: 't-ACME S.A.',
    nombreFantasia: 'Acme',
    notas: 'Factura a 30 días. Mandar copia a pagos.',
    numeroDocumento: '30711111111',
    telefono: '11 4444-5555',
    tipoDocumento: 80,
  },
  {
    alias: 't-juan',
    condicionIva: 5,
    emails: ['juan@example.com'],
    lastUsedAt: '2026-11-27T16:00:00.000Z',
    nombre: 't-Juan Pérez',
    numeroDocumento: '12345678',
    tipoDocumento: 96,
  },
  {
    alias: 't-mono',
    condicionIva: 6,
    domicilio: 'San Martín 450, Rosario, Santa Fe',
    emails: ['laura@example.com'],
    lastUsedAt: '2026-11-27T15:00:00.000Z',
    nombre: 't-Laura Fernández',
    numeroDocumento: '27222222228',
    tipoDocumento: 80,
  },
  {
    alias: 't-us',
    cuitPais: '55000002126',
    domicilio: '1 Main St, Springfield, IL',
    emails: ['billing@example.com'],
    idImpositivo: 'US-000-TEST',
    lastUsedAt: '2026-11-28T15:00:00.000Z',
    nombre: 't-Acme Inc.',
    pais: 212,
  },
];

/** Los clientes se crean antes que los comprobantes: su copia diaria es del 25. */
const CLIENTS_CREATED_AT = '2026-11-25T15:00:00.000Z';

const base = { detalleCompleto: true, fuente: 'emitido', resultado: 'A' } as const;

/** A, B y C con IVA o sin, según la letra. */
function wsfe(
  tipo: number,
  numero: number,
  fecha: string,
  netoCentavos: number,
  receptor: Pick<
    VoucherRecord,
    'receptorCondicionIva' | 'receptorNombre' | 'receptorNumeroDocumento' | 'receptorTipoDocumento'
  >,
): VoucherRecord {
  const conIva = tipo !== 11 && tipo !== 13;
  const ivaCentavos = conIva ? Math.round(netoCentavos * 0.21) : 0;

  return {
    ...base,
    ...receptor,
    alicuotasIva: conIva ? [{ alicuotaId: 5, baseCentavos: netoCentavos, importeCentavos: ivaCentavos }] : [],
    cae: String(76_100_000_000_000 + tipo * 100 + numero),
    caeVencimiento: '2026-12-08',
    concepto: 2,
    cotizacion: '1.000000',
    fecha,
    ivaCentavos,
    moneda: 'PES',
    netoCentavos,
    numero,
    puntoVenta: 2,
    servicio: 'wsfe',
    servicioDesde: '2026-11-01',
    servicioHasta: '2026-11-30',
    tipo,
    totalCentavos: netoCentavos + ivaCentavos,
    vencimientoPago: '2026-12-15',
  };
}

const acme = {
  receptorCondicionIva: 1,
  receptorNombre: 't-ACME S.A.',
  receptorNumeroDocumento: '30711111111',
  receptorTipoDocumento: 80,
};
const juan = {
  receptorCondicionIva: 5,
  receptorNombre: 't-Juan Pérez',
  receptorNumeroDocumento: '12345678',
  receptorTipoDocumento: 96,
};
const mono = {
  receptorCondicionIva: 6,
  receptorNombre: 't-Laura Fernández',
  receptorNumeroDocumento: '27222222228',
  receptorTipoDocumento: 80,
};

/** Los comprobantes de testing, en tres días: la primera escritura de cada día deja la copia diaria. */
const VOUCHERS: readonly At<VoucherRecord>[] = [
  { at: '2026-11-26T15:00:00.000Z', value: wsfe(1, 1, '2026-11-26', 10_000_000, acme) },
  { at: '2026-11-26T16:00:00.000Z', value: wsfe(6, 1, '2026-11-26', 2_500_000, juan) },
  { at: '2026-11-27T15:00:00.000Z', value: wsfe(1, 2, '2026-11-27', 4_200_000, mono) },
  { at: '2026-11-27T16:00:00.000Z', value: wsfe(11, 1, '2026-11-27', 1_875_050, juan) },
  {
    at: '2026-11-28T15:00:00.000Z',
    value: {
      ...base,
      cae: '76100000001901',
      cotizacion: '1000.000000',
      exportacion: { formaPago: 'Transferencia', idioma: 2, incoterm: 'EXW', tipoExpo: 2 },
      fecha: '2026-11-28',
      items: [
        {
          cantidad: '10.000000',
          descripcion: 'Horas de desarrollo',
          enviadoAArca: true,
          precioUnitario: '50.000000',
          total: '500.000000',
          unidad: 7,
        },
      ],
      moneda: 'DOL',
      numero: 1,
      puntoVenta: 4,
      receptorCuitPais: '55000002126',
      receptorIdImpositivo: 'US-000-TEST',
      receptorNombre: 't-Acme Inc.',
      receptorPais: 212,
      servicio: 'wsfex',
      tipo: 19,
      totalCentavos: 50_000,
    },
  },
  {
    at: '2026-11-28T16:00:00.000Z',
    value: {
      ...wsfe(3, 1, '2026-11-28', 1_000_000, acme),
      asociados: [{ fecha: '2026-11-26', numero: 1, puntoVenta: 2, tipo: 1 }],
      descripcion: 'Bonificación por demora',
    },
  },
];

/** La copia del 26 también como una de antes de migrar del 25 (más vieja). */
const DAILY_COPY = 'comprobantes-2026-11-26-120000.db';
const MIGRATION_COPY = 'comprobantes-2026-11-25-120000-antes-de-1001.db';

/** Lo sembrado y lo que ya estaba. */
export interface ExampleDataReport {
  readonly clients: { readonly added: readonly string[]; readonly existing: readonly string[] };
  readonly migrationCopy: { readonly name: string; readonly result: 'copied' | 'existing' | 'missing' };
  readonly vouchers: { readonly added: number; readonly existing: number };
}

/** Siembra los clientes `t-` y los comprobantes de testing de un CUIT en una carpeta de datos. */
export async function seedExampleData(dataDirectory: string, cuit: string): Promise<ExampleDataReport> {
  const target = { cuit, dataDirectory };
  const clock = movableClock(new Date(CLIENTS_CREATED_AT));
  const store = seedClientStore(target, clock);
  const added: string[] = [];
  const existing: string[] = [];

  for (const { lastUsedAt, ...client } of CLIENTS) {
    if (await store.findByAlias(client.alias)) {
      existing.push(client.alias);
      continue;
    }

    clock.set(CLIENTS_CREATED_AT);
    const created = await store.create(client);
    clock.set(lastUsedAt);
    await store.touch(created.id);
    added.push(client.alias);
  }

  const outcomes = await saveVouchersAt(target, 'testing', VOUCHERS);
  const savedCount = outcomes.filter(({ kind }) => kind === 'saved').length;

  return {
    clients: { added, existing },
    migrationCopy: { name: MIGRATION_COPY, result: copyVoucherBackup(target, DAILY_COPY, MIGRATION_COPY) },
    vouchers: { added: savedCount, existing: outcomes.length - savedCount },
  };
}
