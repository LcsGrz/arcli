import { describe, expect, it } from 'vitest';

import type { ClientData, StoredClient } from '../../../clients/client-store';
import { clientToSave, type ClientToSaveOptions } from '../client-offer';

/**
 * "¿Guardamos a … como cliente para la próxima?" (CLIENTES-1 PR 5, criterios 11 y 13): cuándo se ofrece y con qué
 * pregunta y alias propuesto. La pregunta y el guardado los hace el flujo.
 */

const ACME: ClientData = {
  condicionIva: 1,
  domicilio: 'Av. Siempreviva 742',
  nombre: 'ACME S.A.',
  numeroDocumento: '30711111111',
  tipoDocumento: 80,
};

const OFFER: ClientToSaveOptions = {
  authorized: true,
  data: ACME,
  fromSavedClient: false,
  lookup: { kind: 'read' },
  offered: true,
};

describe('clientToSave', () => {
  it('con CAE y un receptor escrito a mano que no está: la pregunta con su nombre y el alias propuesto', () => {
    expect(clientToSave(OFFER)).toEqual({
      data: ACME,
      message: '¿Guardamos a ACME S.A. como cliente para la próxima?',
      needsName: false,
      proposedAlias: 'acme-sa',
    });
  });

  it('sin nombre (un DNI sin PDF): la pregunta lo nombra por su documento y pide el nombre', () => {
    const dni: ClientData = { condicionIva: 5, numeroDocumento: '30123456', tipoDocumento: 96 };

    expect(clientToSave({ ...OFFER, data: dni })).toEqual({
      data: dni,
      message: '¿Guardamos a DNI 30.123.456 como cliente para la próxima?',
      needsName: true,
    });
  });

  it('la E, sin documento pero con país, también', () => {
    const foreign: ClientData = { nombre: 'X Ltd', pais: 212 };

    expect(clientToSave({ ...OFFER, data: foreign })).toMatchObject({ proposedAlias: 'x-ltd' });
  });

  it('el alias que traigan los datos no cuenta: se propone desde el nombre', () => {
    expect(clientToSave({ ...OFFER, data: { ...ACME, alias: 'otro' } })?.data).toEqual(ACME);
  });

  it.each<[string, Partial<ClientToSaveOptions>]>([
    ['sin CAE', { authorized: false }],
    ['con la clave en false', { offered: false }],
    ['el receptor era un cliente guardado', { fromSavedClient: true }],
    ['Repetir o una nota sobre una factura (sin datos)', { data: undefined }],
    ['consumidor final sin documento', { data: { condicionIva: 5, nombre: 'Juan' } }],
    ['un pasaporte, que no se guarda', { data: { condicionIva: 5, numeroDocumento: '123456', tipoDocumento: 94 } }],
    ['la base no se puede leer', { lookup: { kind: 'unreadable' } }],
    ['el documento ya está guardado', { lookup: { kind: 'read', saved: { ...ACME, id: 'a' } as StoredClient } }],
  ])('no se ofrece: %s', (_name, changes) => {
    expect(clientToSave({ ...OFFER, ...changes })).toBeUndefined();
  });
});
