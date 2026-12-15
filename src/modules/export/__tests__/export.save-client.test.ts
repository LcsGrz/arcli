import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import type { StoredClient } from '../../clients/client-store';
import type { ExportFlagInput, ExportJsonInput } from '../export.json-input';
import { clientDataFromExportResult, exportReceiverIdentity, resolveExportSaveClient } from '../export.save-client';
import type { ExportExecutionResult } from '../export.types';

/**
 * Guardar el receptor de la E como cliente (CLIENTES-1 PR 5), lo que dejó sin fijar Stryker en la 2.7: con un cliente
 * guardado no se guarda, cómo se reconoce al receptor entre los guardados antes de resolver el país, y los datos que se
 * guardan. Datos ficticios.
 */

const SAVED: StoredClient = {
  alias: 'xltd',
  createdAt: '',
  extras: { 'arcli.pais': { codigo: 203, nombre: 'BRASIL' } },
  id: 'x',
  idImpositivo: 'BR-000-TEST',
  nombre: 'X Ltda',
  pais: 203,
  updatedAt: '',
};

function failureOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('No falló.');
}

const layers = (file: ExportJsonInput, flags: ExportFlagInput = {}) => ({ file, flags });
const context = { hasAssociatedVoucher: false, receiver: { nombre: 'Otro', pais: 212 } };

describe('resolveExportSaveClient con un cliente guardado', () => {
  it.each([
    ['--cliente', layers({}, { cliente: 'xltd', guardarCliente: true })],
    ['la clave cliente', layers({ cliente: 'xltd' }, { guardarCliente: true })],
  ])('%s y guardar el receptor: error', (_name, written) => {
    expect(failureOf(() => resolveExportSaveClient(written, context)).error).toBe(
      '`--guardar-cliente` y `--cliente` juntos no: el cliente de `--cliente` ya está guardado.',
    );
  });

  it('un --cliente o una clave cliente en blanco no es un cliente guardado', () => {
    expect(
      resolveExportSaveClient(layers({ cliente: ' ' }, { cliente: ' ', guardarCliente: 'nuevo' }), context),
    ).toEqual({
      alias: 'nuevo',
    });
  });
});

describe('exportReceiverIdentity: el receptor escrito, para reconocerlo entre los guardados', () => {
  it('cada dato escrito, con el país por código', () => {
    expect(
      exportReceiverIdentity({
        clientAddress: 'Rua Falsa 1',
        clientCountryCuit: 55000002126,
        clientName: 'X Ltda',
        clientTaxId: 'BR-000-TEST',
        destinationCountry: ' 203 ',
      }),
    ).toEqual({
      cuitPais: '55000002126',
      domicilio: 'Rua Falsa 1',
      idImpositivo: 'BR-000-TEST',
      nombre: 'X Ltda',
      pais: 203,
    });
  });

  it.each([
    ['un nombre', 'Brasil'],
    ['un nombre que empieza con dígitos', '203 Brasil'],
    ['un nombre que termina con dígitos', 'Brasil 203'],
  ])('el país escrito como %s queda por nombre, sin código', (_name, destinationCountry) => {
    expect(exportReceiverIdentity({ destinationCountry })).toEqual({ paisNombre: destinationCountry });
  });

  it('sin país, o en blanco, ninguno', () => {
    expect(exportReceiverIdentity({})).toEqual({});
    expect(exportReceiverIdentity({ destinationCountry: ' ' })).toEqual({});
  });

  it('el mismo receptor ya guardado con ese alias, con el país por nombre, no es "otro cliente" (P1)', () => {
    const receiver = exportReceiverIdentity({ clientTaxId: 'br000test', destinationCountry: 'brasil' });

    expect(
      resolveExportSaveClient(layers({}, { guardarCliente: 'xltd' }), {
        existing: [SAVED],
        hasAssociatedVoucher: false,
        receiver,
      }),
    ).toEqual({ alias: 'xltd' });
  });
});

describe('clientDataFromExportResult: lo escrito en blanco y los espacios', () => {
  const result = {
    display: { countryName: ' ESTADOS UNIDOS ' },
    payload: { Cliente: ' X Ltd ', Domicilio_cliente: ' 1 High St ', Dst_cmp: 212, Id_impositivo: ' ' },
  } as unknown as Pick<ExportExecutionResult, 'display' | 'payload'>;

  it('un nombre o domicilio del asistente en blanco no pisa lo que fue a ARCA, que va sin espacios', () => {
    expect(clientDataFromExportResult(result, { address: ' ', name: '  ' })).toEqual({
      domicilio: '1 High St',
      extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } },
      nombre: 'X Ltd',
      pais: 212,
    });
  });

  it('sin el nombre del país (la tabla no lo dio): el código solo, sin extras', () => {
    expect(clientDataFromExportResult({ ...result, display: {} } as typeof result)).toEqual({
      domicilio: '1 High St',
      nombre: 'X Ltd',
      pais: 212,
    });
  });
});
