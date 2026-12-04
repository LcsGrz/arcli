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

describe('una nota E con un cliente guardado (decidido el 4/12)', () => {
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

  it('sin buscar (quien llama no tiene la base): cliente es el nombre, con el aviso', () => {
    const plan = resolveExportInput({ file: { cliente: 'ACME LLC' }, now: NOW });

    expect(plan.input.clientName).toBe('ACME LLC');
    expect(plan.warnings.join('\n')).toMatch(DEPRECATED);
  });
});
