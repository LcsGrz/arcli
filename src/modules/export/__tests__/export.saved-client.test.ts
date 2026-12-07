import { describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { companyClient, foreignClient } from '../../clients/__tests__/client-store.fixtures';
import { findClient } from '../../clients/client-actions';
import { LocalDataError } from '../../local-data/local-data-error';
import { type ExportInputOptions, resolveExportInput } from '../export.input';
import type { ExportJsonInput } from '../export.json-input';
import { EXPORT_CREDIT_NOTE_KIND } from '../export.kinds';
import { lookupExportSavedClient } from '../export.saved-client';

/**
 * El cliente guardado en la E y la transición de `--cliente` a `--receptor-nombre` (CLIENTES-1 PR 3): guardado si
 * existe; si no, nombre con aviso de deprecado; base ilegible, nombre con el aviso de la base.
 */

const NOW = new Date('2026-11-11T15:00:00Z');
const DEPRECATED = /deprecad/;

async function resolve(
  options: { readonly file?: ExportJsonInput; readonly flags?: ExportJsonInput } & Partial<ExportInputOptions> = {},
  find?: (ref: string) => Promise<never>,
) {
  const store = memoryClientStore([foreignClient(), companyClient()]);
  const savedClient = await lookupExportSavedClient({
    file: options.file,
    find: find ?? ((ref) => findClient(store, ref)),
    flags: options.flags,
  });

  return resolveExportInput({ now: NOW, ...options, savedClient });
}

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

describe('fe --cliente con un cliente guardado', () => {
  it('completa nombre, domicilio, país, CUIT del país e ID impositivo, sin avisos', async () => {
    const plan = await resolve({ flags: { cliente: 'acme-us' } });

    expect(plan.input).toMatchObject({
      clientAddress: '1 Main St, Springfield',
      clientCountryCuit: 55000002126,
      clientName: 'Acme Inc.',
      clientTaxId: 'US-000-TEST',
      destinationCountry: '212',
      savedClient: { alias: 'acme-us', id: 'cliente-1' },
    });
    expect(plan.warnings).toEqual([]);
  });

  it('lo escrito gana: --receptor-nombre, --receptor-domicilio y el país', async () => {
    const plan = await resolve({
      flags: {
        cliente: 'acme-us',
        paisDestino: '203',
        receptorDomicilio: 'Otra 123',
        receptorNombre: 'Acme Europe BV',
      },
    });

    expect(plan.input).toMatchObject({
      clientAddress: 'Otra 123',
      clientName: 'Acme Europe BV',
      destinationCountry: '203',
    });
  });

  it('la clave cliente de --cargar con un guardado, igual', async () => {
    expect((await resolve({ file: { cliente: 'acme-us' } })).input.savedClient).toEqual({
      alias: 'acme-us',
      id: 'cliente-1',
    });
  });

  it('uno con documento argentino: error que sugiere arcli fc --cliente', async () => {
    const error = await failureOf(() => resolve({ flags: { cliente: 'loro', paisDestino: '212' } }));

    expect(error).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'cliente' },
      sugerencia: expect.stringContaining('arcli fc --cliente loro'),
    });
  });
});

describe('revisión: otro país y dos receptores', () => {
  it.each([
    ['flag', { flags: { cliente: 'acme-us', paisDestino: '203' } }],
    ['--cargar', { file: { paisDestino: 203 }, flags: { cliente: 'acme-us' } }],
  ])('otro país (%s) descarta el CUIT del país y el ID impositivo del guardado', async (_name, options) => {
    const plan = await resolve(options);

    expect(plan.input).toMatchObject({ clientName: 'Acme Inc.', destinationCountry: '203' });
    expect(plan.input.clientCountryCuit).toBeUndefined();
    expect(plan.input.clientTaxId).toBeUndefined();
  });

  // Revisión 2: un nombre no se puede comparar con el código hasta tener la tabla; se decide al resolver.
  it('el país por nombre conserva el CUIT del país y el ID impositivo, y deja el país del guardado para comparar', async () => {
    const plan = await resolve({ flags: { cliente: 'acme-us', paisDestino: 'Estados Unidos' } });

    expect(plan.input).toMatchObject({
      clientCountryCuit: 55000002126,
      clientTaxId: 'US-000-TEST',
      destinationCountry: 'Estados Unidos',
      savedClientCountry: { code: 212, countryCuit: true, taxId: true },
    });
  });

  it('el mismo país que el guardado no descarta nada', async () => {
    expect((await resolve({ flags: { cliente: 'acme-us', paisDestino: '212' } })).input).toMatchObject({
      clientCountryCuit: 55000002126,
      clientTaxId: 'US-000-TEST',
    });
  });

  // Revisión 2: solo un nombre propio en el archivo es otro receptor; el resto pisa el dato, como en A, B y C.
  it.each([
    [
      'receptorNombre en el archivo con el guardado del archivo',
      { file: { cliente: 'acme-us', receptorNombre: 'Otra LLC' } },
      'receptorNombre',
    ],
    [
      'receptorNombre en el archivo con --cliente',
      { file: { receptorNombre: 'Otra LLC' }, flags: { cliente: 'acme-us' } },
      'receptorNombre',
    ],
    [
      'cliente como nombre en el archivo con --cliente',
      { file: { cliente: 'Otra LLC' }, flags: { cliente: 'acme-us' } },
      'cliente',
    ],
  ])('un guardado y un nombre propio en --cargar (%s): dos receptores', async (_name, options, key) => {
    const error = await failureOf(() => resolve(options));

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'cliente' } });
    expect(error.error).toContain(`"${key}"`);
    expect(error.error).toContain('dos receptores');
  });

  it.each([
    ['receptorDomicilio', { receptorDomicilio: 'Otra 1' }, { clientAddress: 'Otra 1' }],
    ['domicilioCliente', { domicilioCliente: 'Otra 1' }, { clientAddress: 'Otra 1' }],
    ['idImpositivo', { idImpositivo: 'X-1' }, { clientTaxId: 'X-1' }],
  ])('un guardado con %s en --cargar: el archivo pisa el dato del guardado', async (_key, file, expected) => {
    for (const options of [{ file: { ...file, cliente: 'acme-us' } }, { file, flags: { cliente: 'acme-us' } }]) {
      expect((await resolve(options)).input).toMatchObject({ ...expected, clientName: 'Acme Inc.' });
    }
  });

  it('un guardado con --receptor-domicilio por flag sí: lo escrito gana', async () => {
    expect((await resolve({ flags: { cliente: 'acme-us', receptorDomicilio: 'Otra 1' } })).input.clientAddress).toBe(
      'Otra 1',
    );
  });
});

describe('revisión: un nombre nuevo descarta el domicilio y el ID impositivo del archivo', () => {
  const FILE_BY_CLIENT = { cliente: 'ACME LLC', domicilioCliente: 'X', idImpositivo: 'Y', paisDestino: 212 };
  const FILE_BY_NAME = { idImpositivo: 'Y', paisDestino: 212, receptorDomicilio: 'X', receptorNombre: 'ACME LLC' };

  it.each([
    ['cliente en el archivo y --receptor-nombre', FILE_BY_CLIENT, { receptorNombre: 'Otra' }],
    ['receptorNombre en el archivo y --cliente como nombre', FILE_BY_NAME, { cliente: 'Otra' }],
    ['cliente y --cliente', FILE_BY_CLIENT, { cliente: 'Otra' }],
    ['receptorNombre y --receptor-nombre', FILE_BY_NAME, { receptorNombre: 'Otra' }],
  ])('%s', async (_name, file, flags) => {
    const plan = await resolve({ file, flags });

    expect(plan.input.clientName).toBe('Otra');
    expect(plan.input.clientAddress).toBeUndefined();
    expect(plan.input.clientTaxId).toBeUndefined();
  });

  it('el mismo nombre por la otra clave no descarta nada', async () => {
    const plan = await resolve({ file: FILE_BY_CLIENT, flags: { receptorNombre: 'acme llc' } });

    expect(plan.input).toMatchObject({ clientAddress: 'X', clientTaxId: 'Y' });
  });
});

describe('una nota E con un cliente guardado (decidido el 4/12)', () => {
  // Decidido el 4/12 tras la revisión: sin asociado, como A, B y C.
  it('sin asociado (bienes): acepta el cliente guardado', async () => {
    const plan = await resolve({
      flags: { cliente: 'acme-us', tipoExpo: 1 },
      voucherKind: EXPORT_CREDIT_NOTE_KIND,
    });

    expect(plan.input).toMatchObject({ clientName: 'Acme Inc.', savedClient: { alias: 'acme-us' } });
  });

  it('error: el receptor sale del asociado', async () => {
    const error = await failureOf(() =>
      resolve({
        flags: { cliente: 'acme-us', comprobanteAsociado: { numero: 1 } },
        voucherKind: EXPORT_CREDIT_NOTE_KIND,
      }),
    );

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', detalles: { campo: 'cliente' } });
    expect(error.error).toMatch(/asociado/);
  });
});

describe('la transición del nombre', () => {
  it('--cliente que no es un guardado: el nombre, con aviso que nombra --receptor-nombre "x"', async () => {
    const plan = await resolve({ flags: { cliente: 'ACME LLC' } });

    expect(plan.input).toMatchObject({ clientName: 'ACME LLC' });
    expect(plan.input.savedClient).toBeUndefined();
    expect(plan.warnings.join('\n')).toMatch(DEPRECATED);
    expect(plan.warnings.join('\n')).toContain('--receptor-nombre "ACME LLC"');
  });

  it('--domicilio-cliente y domicilioCliente siguen andando, con aviso', async () => {
    const flag = await resolve({ flags: { domicilioCliente: '123 Main St', receptorNombre: 'ACME LLC' } });
    const file = await resolve({ file: { cliente: 'ACME LLC', domicilioCliente: '123 Main St' } });

    expect(flag.input.clientAddress).toBe('123 Main St');
    expect(flag.warnings.join('\n')).toContain('--receptor-domicilio');
    expect(file.input).toMatchObject({ clientAddress: '123 Main St', clientName: 'ACME LLC' });
    expect(file.warnings.join('\n')).toContain('receptorNombre');
    expect(file.warnings.join('\n')).toContain('receptorDomicilio');
  });

  it('las claves nuevas, sin avisos', async () => {
    const plan = await resolve({ file: { receptorDomicilio: '123 Main St', receptorNombre: 'ACME LLC' } });

    expect(plan.input).toMatchObject({ clientAddress: '123 Main St', clientName: 'ACME LLC' });
    expect(plan.warnings).toEqual([]);
  });

  it.each([
    ['flags', { flags: { cliente: 'ACME LLC', receptorNombre: 'Otra LLC' } }, '`--receptor-nombre`'],
    ['--cargar', { file: { cliente: 'ACME LLC', receptorNombre: 'Otra LLC' } }, '"receptorNombre"'],
  ])('un nombre en cliente y otro en receptorNombre (%s): dos nombres, error', async (_name, options, key) => {
    const error = await failureOf(() => resolve(options));

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(error.error).toContain(key);
  });

  it('--receptor-nombre en la línea gana al nombre de la clave cliente del archivo', async () => {
    expect(
      (await resolve({ file: { cliente: 'ACME LLC' }, flags: { receptorNombre: 'Otra LLC' } })).input.clientName,
    ).toBe('Otra LLC');
  });

  it.each([
    ['LocalDataError', new LocalDataError('damaged', 'base falsa')],
    [
      'el LOCAL_DATA_ERROR que arma quien llama',
      new AppError('La base está dañada.', {
        code: 'LOCAL_DATA_ERROR',
        suggestion: 'Usá `arcli datos restaurar ultima --clientes`.',
      }),
    ],
  ])('base de clientes ilegible (%s): el nombre, con el aviso de la base', async (_name, fault) => {
    const plan = await resolve({ flags: { cliente: 'acme-us' } }, async () => Promise.reject(fault));

    expect(plan.input).toMatchObject({ clientName: 'acme-us', savedClient: undefined });
    expect(plan.warnings.join('\n')).toMatch(/base de clientes/);
  });

  it('un error que no es de la base sí corta', async () => {
    await expect(
      resolve({ flags: { cliente: 'acme-us' } }, async () => Promise.reject(new TypeError('bug'))),
    ).rejects.toThrow('bug');
  });

  it('sin cliente no se busca nada', async () => {
    const find = vi.fn();

    expect(await lookupExportSavedClient({ file: { receptorNombre: 'ACME' }, find })).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
  });

  // Revisión: un AppError que no es de la base (otro código) sale como vino; no se toma como base ilegible.
  it('un AppError que no es LOCAL_DATA_ERROR sí corta', async () => {
    const fault = new AppError('Otra cosa.', { code: 'UNEXPECTED_ERROR' });

    await expect(resolve({ flags: { cliente: 'acme-us' } }, async () => Promise.reject(fault))).rejects.toBe(fault);
  });

  // Revisión: dos domicilios en el mismo nivel, como los dos nombres.
  it.each([
    [
      'flags',
      { flags: { domicilioCliente: '1 A St', receptorDomicilio: '2 B St', receptorNombre: 'X' } },
      '`--receptor-domicilio`',
    ],
    [
      '--cargar',
      { file: { domicilioCliente: '1 A St', receptorDomicilio: '2 B St', receptorNombre: 'X' } },
      '"receptorDomicilio"',
    ],
  ])('dos domicilios (%s): error', async (_name, options, key) => {
    const error = await failureOf(() => resolve(options));

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(error.error).toContain(key);
  });

  it('sin buscar (quien llama no tiene la base): cliente es el nombre, con el aviso', () => {
    const plan = resolveExportInput({ file: { cliente: 'ACME LLC' }, now: NOW });

    expect(plan.input.clientName).toBe('ACME LLC');
    expect(plan.warnings.join('\n')).toMatch(DEPRECATED);
  });
});
