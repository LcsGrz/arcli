import { describe, expect, it, vi } from 'vitest';

import { foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';

import {
  failure,
  failureText,
  json,
  savedVoucherRows,
  sdk,
  useSavedClientFixture,
  wsfexSent,
} from './saved-client.fixture';

/**
 * Tests primero de CLIENTES-1 PR 5 en la E (docs/backlog/diseno-clientes-1-5.md §2): `fe --guardar-cliente [alias]`
 * guarda al receptor del exterior con nombre, domicilio, país, CUIT del país e ID impositivo, después del CAE. En una
 * nota E sobre un asociado no va, como `--cliente`. El número de criterio es el del plan de la tarea.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const fixture = useSavedClientFixture();
const { run } = fixture;

const AMOUNT = ['-m', '1500', '--item', '001|Servicios|1|1500|unidad'];
const EMIT = ['--emitir', '--json'];
const RECEIVER = [
  ...['--receptor-nombre', 'X Ltd', '--receptor-domicilio', '1 High St, London'],
  ...['--pais-destino', '212', '--cuit-pais', '55000002126', '--id-impositivo', 'GB-000-TEST'],
];

describe('guarda: la E con el receptor escrito emite y no guarda clientes (vale hoy)', () => {
  it('fe con nombre, domicilio, país, CUIT del país e ID impositivo', async () => {
    json(await run('fe', ...AMOUNT, ...RECEIVER, ...EMIT));

    expect(wsfexSent()).toEqual([expect.objectContaining({ Cliente: 'X Ltd', Id_impositivo: 'GB-000-TEST' })]);
    expect(await fixture.store().list()).toEqual([]);
  });
});

describe('fe --guardar-cliente (CLIENTES-1 PR 5)', () => {
  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails.each([
    ['fe', ['fe']],
    ['factura e', ['factura', 'e']],
  ])(
    'criterio 8: %s guarda nombre, domicilio, país, CUIT del país e ID impositivo, y vincula el comprobante',
    async (_name, command) => {
      const result = json(await run(...command, ...AMOUNT, ...RECEIVER, '--guardar-cliente', 'xltd', ...EMIT));
      const [saved] = await fixture.store().list();

      expect(saved).toMatchObject({
        alias: 'xltd',
        cuitPais: '55000002126',
        domicilio: '1 High St, London',
        idImpositivo: 'GB-000-TEST',
        nombre: 'X Ltd',
        pais: 212,
      });
      expect(saved?.numeroDocumento).toBeUndefined();
      expect(result.clienteGuardado).toEqual({ alias: 'xltd', id: saved?.id, nuevo: true });
      expect(savedVoucherRows(fixture.vouchersFile())).toEqual([expect.objectContaining({ cliente_id: saved?.id })]);
    },
  );

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 3: en la E, sin --emitir no guarda nada', async () => {
    const result = json(await run('fe', ...AMOUNT, ...RECEIVER, '--guardar-cliente', 'xltd', '--json'));

    expect(result).not.toHaveProperty('clienteGuardado');
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
    expect(await fixture.store().list()).toEqual([]);
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 5: una nota E sobre un asociado: INPUT_VALIDATION_ERROR antes de ARCA', async () => {
    const result = await run(
      ...['nce', ...AMOUNT, '--ac', 'fe', '--apv', '3', '--ar', '7'],
      ...[...EMIT, '--guardar-cliente'],
    );

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(/asociad/i);
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  // Tests primero (CLIENTES-1 PR 5): pasa a it() al implementarlo.
  it.fails('criterio 5: en la E, junto con --cliente', async () => {
    await fixture.seed(foreignClient());

    const result = await run('fe', ...AMOUNT, '--cliente', 'acme-us', '--guardar-cliente', 'otro', ...EMIT);

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('--guardar-cliente');
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });
});
