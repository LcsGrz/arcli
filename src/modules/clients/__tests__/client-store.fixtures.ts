import type { ClientData } from '../client-store';

/*
 * Datos de ejemplo de los tests del puerto de clientes (CLIENTES-1 PR 1): src/modules/clients/client-store.ts,
 * client-rules.ts y src/services/data/sqlite-client-store.ts.
 */

/** CUITs, DNI y datos ficticios (los CUITs tienen dígito verificador válido). */
export const CLIENT_CUIT = '30711111111';
export const CLIENT_CUIT_DASHED = '30-71111111-1';
export const OTHER_CLIENT_CUIT = '27222222228';
export const CLIENT_DNI = '12345678';

/** Una empresa de A/B/C con CUIT; cada test cambia lo que le importa. */
export function companyClient(overrides: Partial<ClientData> = {}): ClientData {
  return {
    alias: 'loro',
    condicionIva: 1,
    domicilio: 'Calle Falsa 123, CABA',
    emails: ['compras@example.com'],
    nombre: 'Distribuidora Ñandú SRL',
    nombreFantasia: 'Pájaro Azul',
    numeroDocumento: CLIENT_CUIT,
    tipoDocumento: 80,
    ...overrides,
  };
}

/** Una persona con DNI, sin alias. */
export function personClient(overrides: Partial<ClientData> = {}): ClientData {
  return {
    condicionIva: 5,
    emails: ['juan@example.org'],
    nombre: 'Juan Pérez',
    numeroDocumento: CLIENT_DNI,
    tipoDocumento: 96,
    ...overrides,
  };
}

/** Un cliente del exterior, sin documento argentino. */
export function foreignClient(overrides: Partial<ClientData> = {}): ClientData {
  return {
    alias: 'acme-us',
    cuitPais: '55000002126',
    domicilio: '1 Main St, Springfield',
    idImpositivo: 'US-000-TEST',
    nombre: 'Acme Inc.',
    pais: 212,
    ...overrides,
  };
}
