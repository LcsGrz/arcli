import { describe, expect, it, vi } from 'vitest';

import { foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';

import {
  failure,
  failureText,
  json,
  savedVoucherRows,
  sdk,
  useSavedClientFixture,
  warningsOf,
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
  it.each([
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

  it('criterio 3: en la E, sin --emitir no guarda nada', async () => {
    const result = json(await run('fe', ...AMOUNT, ...RECEIVER, '--guardar-cliente', 'xltd', '--json'));

    expect(result).not.toHaveProperty('clienteGuardado');
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
    expect(await fixture.store().list()).toEqual([]);
  });

  it('criterio 5: una nota E sobre un asociado: INPUT_VALIDATION_ERROR antes de ARCA', async () => {
    const result = await run(
      ...['nce', ...AMOUNT, '--ac', 'fe', '--apv', '3', '--ar', '7'],
      ...[...EMIT, '--guardar-cliente'],
    );

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(/asociad/i);
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  it('criterio 5: en la E, junto con --cliente', async () => {
    await fixture.seed(foreignClient());

    const result = await run('fe', ...AMOUNT, '--cliente', 'acme-us', '--guardar-cliente', 'otro', ...EMIT);

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('--guardar-cliente');
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  it('H3: con un --cliente que no está (sería un nombre, deprecado), el conflicto antes de buscarlo', async () => {
    const result = await run('fe', ...AMOUNT, '--cliente', 'noexiste', ...EMIT, '--guardar-cliente');

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toContain('--guardar-cliente');
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });
});

describe('fe --guardar-cliente con el ID impositivo en uno solo de los dos (decidido el 20/12)', () => {
  it('el guardado sin ID impositivo, mismo país y nombre: es el mismo, se le suma el ID y el aviso lo dice', async () => {
    await fixture.seed({ alias: 'xltd', domicilio: '1 High St, London', nombre: 'X Ltd', pais: 212 });

    const emitted = await run('fe', ...AMOUNT, ...RECEIVER, '--guardar-cliente', ...EMIT);
    const clients = await fixture.store().list();

    expect(clients).toEqual([expect.objectContaining({ alias: 'xltd', idImpositivo: 'GB-000-TEST' })]);
    expect(json(emitted).clienteGuardado).toMatchObject({ alias: 'xltd', nuevo: false });
    expect(warningsOf(emitted).replace(/[\s│╏]+/g, ' ')).toContain('se le sumaron el CUIT del país y el ID impositivo');
  });

  it('con otro ID impositivo guardado y el mismo nombre: son dos clientes', async () => {
    await fixture.seed({ alias: 'xltd', idImpositivo: 'GB-999', nombre: 'X Ltd', pais: 212 });

    json(await run('fe', ...AMOUNT, ...RECEIVER, '--guardar-cliente', 'xltd2', ...EMIT));

    expect(await fixture.store().list()).toHaveLength(2);
  });
});

describe('reconocer un cliente del exterior ya guardado (decisión A de la revisión, 5/12)', () => {
  it('el país por nombre que no es el del guardado: su alias es de otro cliente, INPUT_VALIDATION_ERROR antes de ARCA', async () => {
    await fixture.seed({
      alias: 'acme',
      domicilio: 'Av. Paulista 1000',
      extras: { 'arcli.pais': { codigo: 203, nombre: 'BRASIL' } },
      nombre: 'ACME',
      pais: 203,
    });

    const result = await run(
      ...['fe', ...AMOUNT, '--pais-destino', 'Estados Unidos', '--receptor-nombre', 'ACME'],
      ...['--receptor-domicilio', '1 Main St', '--guardar-cliente', 'acme', ...EMIT],
    );

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(failureText(result)).toMatch(/alias "acme"[\s\S]*otro cliente/);
    expect(sdk.wsfex.authorize).not.toHaveBeenCalled();
  });

  it('dos fe --guardar-cliente al mismo receptor dejan un solo cliente: el segundo es P1', async () => {
    const first = json(await run('fe', ...AMOUNT, ...RECEIVER, ...EMIT, '--guardar-cliente'));
    const second = await run('fe', ...AMOUNT, ...RECEIVER, ...EMIT, '--guardar-cliente');
    const clients = await fixture.store().list();

    expect(clients).toHaveLength(1);
    expect(first.clienteGuardado).toMatchObject({ id: clients[0]?.id, nuevo: true });
    expect(json(second).clienteGuardado).toMatchObject({ id: clients[0]?.id, nuevo: false });
    expect(warningsOf(second)).toMatch(/Ya es tu cliente X Ltd: no se guardó de nuevo/);
  });

  it('--guardar-cliente xltd dos veces funciona: el alias es del mismo cliente', async () => {
    json(await run('fe', ...AMOUNT, ...RECEIVER, '--guardar-cliente', 'xltd', ...EMIT));

    const again = json(await run('fe', ...AMOUNT, ...RECEIVER, '--guardar-cliente', 'xltd', ...EMIT));

    expect(again.clienteGuardado).toMatchObject({ alias: 'xltd', nuevo: false });
    expect(await fixture.store().list()).toHaveLength(1);
  });

  it('otro ID impositivo en el mismo país es otro cliente', async () => {
    json(await run('fe', ...AMOUNT, ...RECEIVER, ...EMIT, '--guardar-cliente'));

    const other = [...RECEIVER.slice(0, -1), 'GB-999-OTRO'];

    expect(json(await run('fe', ...AMOUNT, ...other, ...EMIT, '--guardar-cliente')).clienteGuardado).toMatchObject({
      nuevo: true,
    });
    expect(await fixture.store().list()).toHaveLength(2);
  });
});
