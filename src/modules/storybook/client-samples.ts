import type { AppError } from '../../lib/errors/app-error';
import { clientNotFoundError } from '../clients/client-errors';
import { formatExistingClientAsText } from '../clients/client-existing.presenter';
import type { StoredClient } from '../clients/client-store';
import { describeEmittedClientSave, describeUnreadableClients } from '../clients/client-warnings.presenter';
import {
  formatClientAsText,
  formatClientListAsText,
  formatClientRemovalAsText,
  formatClientRemovedText,
} from '../clients/clients.presenter';
import { toLocalDataAppError } from '../local-data/local-data-app-errors';
import { LocalDataError } from '../local-data/local-data-error';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

/*
 * CLIENTES-1 en el storybook (escena Clientes): la lista con y sin búsqueda, la ficha de una empresa con sus últimos
 * comprobantes y sus valores habituales, la de un cliente del exterior con el nombre del país y los suyos de la E, lo
 * que se ve al agregar (con y sin nombre, y el aviso del padrón), al agregar uno que ya está (lo distinto, en tabla o
 * partido si no entra), antes de eliminar y después, y el error con parecidos. Todo ficticio.
 */

const stored = (partial: Partial<StoredClient> & Pick<StoredClient, 'id'>): StoredClient => ({
  createdAt: '2026-11-20T15:00:00.000Z',
  updatedAt: '2026-11-20T15:00:00.000Z',
  ...partial,
});

const COMPANY = stored({
  alias: 'acme',
  condicionIva: 1,
  contacto: 'María Gómez (compras)',
  domicilio: 'Av. Corrientes 1234, piso 5, CABA',
  emails: ['compras@acme-ar.example', 'pagos@acme-ar.example'],
  id: '0b5d8f6e-1c2a-4e3b-9f00-000000000001',
  lastUsedAt: '2026-12-02T18:30:00.000Z',
  nombre: 'Acme Argentina SA',
  nombreFantasia: 'Acme',
  notas: 'Factura a 30 días. Mandar copia a pagos.',
  numeroDocumento: '30711111111',
  telefono: '11 4444-5555',
  tipoDocumento: 80,
  // Sus valores habituales: la ficha los muestra aparte, y con `--cliente` o en el asistente llegan solos.
  valoresPorDefecto: {
    abc: { alicuotaIva: '10.5', concepto: 'servicios', condicionVenta: 'contado', descripcion: 'Soporte mensual' },
  },
});

const PERSON = stored({
  condicionIva: 5,
  id: '0b5d8f6e-1c2a-4e3b-9f00-000000000002',
  lastUsedAt: '2026-11-30T14:10:00.000Z',
  nombre: 'Juan Pérez',
  numeroDocumento: '12345678',
  tipoDocumento: 96,
});

/** Del exterior, con el país cargado por nombre (el nombre, como lo informa ARCA, en `extras`). */
const FOREIGN = stored({
  alias: 'acme-us',
  cuitPais: '55000002126',
  domicilio: '1 Main St, Springfield, IL',
  emails: ['billing@acme-us.example'],
  extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } },
  id: '0b5d8f6e-1c2a-4e3b-9f00-000000000003',
  idImpositivo: 'US-000-TEST',
  lastUsedAt: '2026-11-15T16:45:00.000Z',
  nombre: 'Acme Inc.',
  pais: 212,
  valoresPorDefecto: { e: { codigoMoneda: 'DOL', idioma: 2, incoterm: 'FOB', tipoExpo: 1 } },
});

/** Del exterior, cargado por código sin red: sin el nombre del país. */
const FOREIGN_BY_CODE = stored({
  alias: 'globex',
  id: '0b5d8f6e-1c2a-4e3b-9f00-000000000004',
  nombre: 'Globex Corp.',
  pais: 203,
});

const NEW_COMPANY = stored({
  alias: 'espiga',
  id: '0b5d8f6e-1c2a-4e3b-9f00-000000000005',
  nombre: 'Panadería La Espiga SRL',
  numeroDocumento: '30700000008',
  tipoDocumento: 80,
});

/** Guardado sin padrón y sin nombre: se titula con el CUIT. */
const WITHOUT_NAME = stored({
  id: '0b5d8f6e-1c2a-4e3b-9f00-000000000006',
  numeroDocumento: '30699999993',
  tipoDocumento: 80,
});

const voucher = (numero: number, fecha: string, totalCentavos: number, tipo = 11): StoredVoucherRecord =>
  ({
    cae: `761000000000${String(numero).padStart(2, '0')}`,
    fecha,
    numero,
    puntoVenta: 2,
    tipo,
    totalCentavos,
  }) as StoredVoucherRecord;

export function buildClientSamples(): string[] {
  return [
    formatClientListAsText([COMPANY, PERSON, FOREIGN, FOREIGN_BY_CODE]),
    formatClientListAsText([COMPANY, FOREIGN], 'acme'),
    // Vacía: el aviso gris de toda lista vacía.
    formatClientListAsText([]),
    formatClientAsText(COMPANY, {
      latest: {
        environment: 'produccion',
        vouchers: [
          voucher(13, '2026-12-02', 1_210_000, 13),
          voucher(12, '2026-12-02', 24_200_000),
          voucher(11, '2026-12-01', 36_300_000),
        ],
      },
    }),
    // Sin comprobantes guardados: el aviso gris en lugar de la tabla, con la leyenda debajo.
    formatClientAsText(PERSON, { latest: { environment: 'testing', vouchers: [] } }),
    formatClientAsText(FOREIGN),
    formatClientAsText(FOREIGN_BY_CODE),
    formatClientAsText(NEW_COMPANY, { saved: true }),
    formatClientAsText(WITHOUT_NAME, { saved: true }),
    // Agregar uno que ya está: lo distinto lado a lado; con datos largos, cada uno con lo guardado y lo nuevo debajo.
    formatExistingClientAsText({
      differences: [
        { campo: 'domicilio', guardado: COMPANY.domicilio, nuevo: 'Av. Corrientes 1000, CABA' },
        { campo: 'telefono', guardado: COMPANY.telefono, nuevo: '11 5555-6666' },
        { campo: 'notas', nuevo: 'Pide factura antes del 5.' },
      ],
      input: {},
      saved: COMPANY,
    }),
    formatExistingClientAsText({
      differences: [
        { campo: 'condicionIva', guardado: 1, nuevo: 6 },
        { campo: 'emails', guardado: COMPANY.emails, nuevo: [...(COMPANY.emails ?? []), 'tesoreria@acme-ar.example'] },
        {
          campo: 'valoresPorDefecto',
          guardado: COMPANY.valoresPorDefecto,
          nuevo: { abc: { ...COMPANY.valoresPorDefecto?.abc, concepto: 'productos' } },
        },
      ],
      input: {},
      saved: COMPANY,
    }),
    formatClientRemovalAsText(PERSON),
    formatClientRemovedText(PERSON),
  ];
}

/** El aviso del padrón al agregar sin certificado (`clientes agregar` lo muestra en un panel de atención). */
export const SAMPLE_PADRON_WARNING =
  'No se pudo consultar el padrón de ARCA: falta la ruta del certificado para producción. Se guardó con lo escrito. Configurala con `arcli config establecer cert.produccion <ruta>`. Después, completalo con `arcli clientes editar 30-69999999-3 --padron`.';

/**
 * En el asistente (CLIENTES-1 PR 4), la base de clientes que no se puede leer: "Cliente guardado" no aparece y el
 * receptor se carga a mano. Va en el panel de datos locales.
 */
export function sampleUnreadableClients(): string {
  return describeUnreadableClients(
    toLocalDataAppError(new LocalDataError('damaged', 'database disk image is malformed'), 'read', {
      base: 'clientes',
    }),
    'el receptor se carga a mano',
  );
}

/** `CLIENT_NOT_FOUND` con un parecido sin alias. */
export function sampleClientNotFound(): AppError {
  return clientNotFoundError('perez', [{ handle: '12.345.678', name: 'Juan Pérez' }]);
}

/**
 * "¿Guardamos a … como cliente?" después de emitir en el asistente (CLIENTES-1 PR 5): la línea de lo guardado y el
 * aviso de un guardado que falló (la base tomada por otro ARCLI), como los muestra `save-client.flow.ts`.
 */
export function sampleEmittedClientSaves(): { readonly failed: readonly string[]; readonly saved: string } {
  const saved = describeEmittedClientSave({
    result: { client: { ...NEW_COMPANY, alias: 'la-espiga' }, kind: 'created' },
  }).saved;
  const failed = describeEmittedClientSave({
    result: {
      error: toLocalDataAppError(new LocalDataError('locked', 'database is locked'), 'read', { base: 'clientes' }),
      kind: 'failed',
    },
  }).warnings;

  return { failed, saved: saved ?? '' };
}
