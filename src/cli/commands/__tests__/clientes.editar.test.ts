import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CLIENT_CUIT,
  CLIENT_DNI,
  companyClient,
  OTHER_CLIENT_CUIT,
  personClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import { confirm } from '../../interactive/prompts';

import {
  asTerminal,
  type Cliente,
  failure,
  ISO,
  json,
  plain,
  run,
  savedCount,
  seedClients,
  storeOfTest,
  useClientsCommandFixture,
} from './clientes.fixture';

/**
 * Tests primero de CLIENTES-1 PR 2 (docs/backlog/diseno-clientes-1-2.md, `clientes editar` y `clientes eliminar`), por
 * el programa entero con clientes.db de verdad. Lo que eligieron estos tests y el diseño no fija está en
 * clientes.fixture.ts.
 */

vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

/** `armed`: el próximo `update` encuentra el cliente cambiado por otro ARCLI entre que se leyó y se guardó. */
const race = vi.hoisted(() => ({ armed: false }));

/** Otro ARCLI que guarda una nota justo antes del `update` del comando, con su propio reloj. */
const OTHER_ARCLI_NOTE = 'Cambiado por otro ARCLI';

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteClientStore: (options: Parameters<typeof actual.openSqliteClientStore>[0]) => {
      const store = actual.openSqliteClientStore(options);

      return new Proxy(store, {
        get(target, property, receiver) {
          const value = Reflect.get(target, property, receiver) as unknown;

          if (property !== 'update' || typeof value !== 'function') {
            return value;
          }

          return async (...args: Parameters<typeof store.update>) => {
            if (race.armed) {
              race.armed = false;

              const other = actual.openSqliteClientStore({
                ...options,
                clock: { now: () => new Date('2030-01-01T12:00:00.000Z') },
              });
              const current = await other.findById(args[0]);

              await other.update(args[0], { notas: OTHER_ARCLI_NOTE }, { expectedUpdatedAt: current?.updatedAt ?? '' });
            }

            return (value as typeof store.update).apply(target, args);
          };
        },
      });
    },
  };
});

useClientsCommandFixture();

beforeEach(() => {
  race.armed = false;
});

afterEach(() => {
  vi.mocked(confirm).mockReset();
});

describe('arcli clientes editar (CLIENTES-1 PR 2)', () => {
  /** El Cliente guardado del fixture de empresa, por el comando. */
  const before = async () => json<Cliente>(await run('clientes', 'ver', 'loro', '--json'));

  it('cambia solo lo que se pasa, y actualizadoEl', async () => {
    await seedClients([companyClient()]);

    const { actualizadoEl, ...previous } = await before();
    const edited = json<Cliente>(await run('clientes', 'editar', 'loro', '--telefono', '11 4444-5555', '--json'));

    expect(edited).toEqual({
      ...previous,
      actualizadoEl: expect.stringMatching(ISO),
      avisos: [],
      telefono: '11 4444-5555',
      // Los comprobantes van solo en `ver` (`toEqual` toma undefined como que no está).
      ultimosComprobantes: undefined,
    });
    expect(edited.actualizadoEl).not.toBe(actualizadoEl);
    expect((await before()).telefono).toBe('11 4444-5555');
  });

  it('en texto muestra la ficha con el pie GUARDADO, como agregar', async () => {
    await seedClients([companyClient()]);

    const { stdout } = await run('clientes', 'editar', 'loro', '--telefono', '11 4444-5555');
    const shown = plain(stdout);

    expect(shown).toContain('11 4444-5555');
    expect(shown).toMatch(/GUARDADO/);
    expect(plain((await run('clientes', 'ver', 'loro')).stdout)).not.toMatch(/GUARDADO/);
  });

  it('--padron en testing no guarda nada: la ficha sale sin el pie GUARDADO', async () => {
    await seedClients([companyClient()]);

    const { actualizadoEl } = await before();
    const { code, stdout } = await run('clientes', 'editar', 'loro', '--padron', '--testing');

    expect(code).toBe(0);
    expect(plain(stdout)).toContain('Pájaro Azul');
    expect(plain(stdout)).not.toMatch(/GUARDADO/);
    expect((await before()).actualizadoEl).toBe(actualizadoEl);
  });

  it('--email reemplaza la lista entera', async () => {
    await seedClients([companyClient({ emails: ['compras@example.com', 'pagos@example.com'] })]);

    const edited = json<Cliente>(await run('clientes', 'editar', 'loro', '--email', 'nuevo@example.com', '--json'));

    expect(edited.emails).toEqual(['nuevo@example.com']);
  });

  it.each([
    ['--sin-email', 'emails', []],
    ['--sin-telefono', 'telefono', null],
    ['--sin-domicilio', 'domicilio', null],
    ['--sin-notas', 'notas', null],
  ] as const)('%s vacía el dato', async (flag, key, empty) => {
    await seedClients([companyClient({ notas: 'Factura a 30 días', telefono: '11 4444-5555' })]);

    expect(json<Cliente>(await run('clientes', 'editar', 'loro', flag, '--json'))[key]).toEqual(empty);
    expect((await before())[key]).toEqual(empty);
  });

  it('--sin-alias lo saca: después se lo encuentra por el documento, no por el alias', async () => {
    const [company] = await seedClients([companyClient()]);

    expect(json<Cliente>(await run('clientes', 'editar', 'loro', '--sin-alias', '--json')).alias).toBeNull();
    expect(failure(await run('clientes', 'ver', 'loro', '--json'))).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
    expect(json<Cliente>(await run('clientes', 'ver', CLIENT_CUIT, '--json')).id).toBe(company!.id);
  });

  it('un alias que ya tiene otro: CLIENT_ALREADY_EXISTS y no cambia nada', async () => {
    await seedClients([companyClient(), personClient({ alias: 'juan' })]);

    const result = await run('clientes', 'editar', 'juan', '--alias', 'loro', '--json');

    expect(failure(result)).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo: 'alias' } });
    expect(json<Cliente>(await run('clientes', 'ver', 'juan', '--json')).alias).toBe('juan');
  });

  it('si otro ARCLI lo cambió en el medio: CLIENT_CHANGED y queda lo del otro', async () => {
    await seedClients([companyClient()]);
    race.armed = true;

    const result = await run('clientes', 'editar', 'loro', '--telefono', '11 4444-5555', '--json');
    const now = json<Cliente>(await run('clientes', 'ver', 'loro', '--json'));

    expect(failure(result)).toMatchObject({ codigo: 'CLIENT_CHANGED' });
    expect(now.notas).toBe(OTHER_ARCLI_NOTE);
    expect(now.telefono).toBeNull();
  });

  it('uno que no está: CLIENT_NOT_FOUND', async () => {
    await seedClients([companyClient()]);

    expect(failure(await run('clientes', 'editar', 'globex', '--notas', 'x', '--json'))).toMatchObject({
      codigo: 'CLIENT_NOT_FOUND',
    });
  });

  it('--cuit y --dni juntos: INPUT_VALIDATION_ERROR y no cambia nada', async () => {
    await seedClients([companyClient()]);

    const result = await run('clientes', 'editar', 'loro', '--cuit', OTHER_CLIENT_CUIT, '--dni', CLIENT_DNI, '--json');

    expect(failure(result)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect((await before()).documento).toEqual({ numero: CLIENT_CUIT, tipo: 'cuit' });
  });

  it('valores habituales: cambia uno, vacía otro con --sin-<flag> y los muestra en --json', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { codigoMoneda: 'DOL', concepto: 'servicios' } } })]);

    const edited = json<Cliente>(
      await run('clientes', 'editar', 'loro', '--alicuota', '10,5', '--sin-moneda', '--json'),
    );

    expect(edited.valoresHabituales).toEqual({ abc: { alicuotaIva: '10.5', concepto: 'servicios' }, e: null });
    expect(json<Cliente>(await run('clientes', 'ver', 'loro', '--json')).valoresHabituales).toEqual(
      edited.valoresHabituales,
    );
  });

  it('un valor habitual de la E a un cliente de acá: INPUT_VALIDATION_ERROR con su campo', async () => {
    await seedClients([companyClient()]);

    expect(failure(await run('clientes', 'editar', 'loro', '--incoterm', 'FOB', '--json'))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'incoterm' },
    });
  });
});

describe('arcli clientes eliminar (CLIENTES-1 PR 2)', () => {
  beforeEach(async () => {
    await seedClients([companyClient(), personClient()]);
  });

  const companyStillThere = async () => (await storeOfTest().findByAlias('loro')) !== undefined;

  it('--confirmar --json: lo elimina y dice quién era', async () => {
    const company = await storeOfTest().findByAlias('loro');

    expect(json(await run('clientes', 'eliminar', 'loro', '--confirmar', '--json'))).toEqual({
      // Siempre, como en agregar y editar: la copia diaria que no se hizo.
      avisos: [],
      eliminado: { alias: 'loro', id: company!.id, nombre: 'Distribuidora Ñandú SRL' },
    });
    expect(await companyStillThere()).toBe(false);
    expect(await savedCount()).toBe(1);
    expect(failure(await run('clientes', 'ver', company!.id, '--json'))).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
    expect(json<{ clientes: Cliente[] }>(await run('clientes', '--json')).clientes.map(({ nombre }) => nombre)).toEqual(
      ['Juan Pérez'],
    );
  });

  it('sin terminal y sin --confirmar: CLIENT_DELETE_CONFIRMATION, sin preguntar ni tocar nada', async () => {
    const result = await run('clientes', 'eliminar', 'loro');

    expect(result.code).toBe(1);
    expect(failure(result)).toMatchObject({
      codigo: 'CLIENT_DELETE_CONFIRMATION',
      sugerencia: expect.stringContaining('--confirmar'),
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(await companyStillThere()).toBe(true);
  });

  it('con --json no pregunta aunque haya terminal: el error sale en JSON por stderr', async () => {
    asTerminal();

    const { code, stderr } = await run('clientes', 'eliminar', 'loro', '--json');

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'CLIENT_DELETE_CONFIRMATION' });
    expect(confirm).not.toHaveBeenCalled();
    expect(await companyStillThere()).toBe(true);
  });

  it('en una terminal muestra quién es, pregunta y, con "Sí, eliminar", lo elimina', async () => {
    asTerminal();
    vi.mocked(confirm).mockResolvedValueOnce(true);

    const { code, stderr, stdout } = await run('clientes', 'eliminar', 'loro');
    const shown = plain(stdout + stderr);

    expect(code, stderr).toBe(0);
    // Arranca en "No" (un Enter de más no elimina) y pegada al panel (tanda de UI de la 2.7).
    expect(confirm).toHaveBeenCalledWith('¿Lo eliminamos?', 'Sí, eliminar', 'No, dejarlo', undefined, {
      compactTop: true,
      defaultAnswer: false,
    });
    expect(shown).toContain('Distribuidora Ñandú SRL');
    expect(shown).toMatch(/CUIT 30-71111111-1/);
    // Lo emitido no cambia y las copias lo guardan hasta 7 días.
    expect(shown).toMatch(/7 días/);
    expect(await companyStillThere()).toBe(false);
  });

  it.each([
    ['"No, dejarlo"', () => vi.mocked(confirm).mockResolvedValueOnce(false)],
    [
      'Ctrl+C',
      () => vi.mocked(confirm).mockRejectedValueOnce(Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' })),
    ],
  ])('en una terminal, %s lo deja', async (_name, answer) => {
    asTerminal();
    answer();

    const result = await run('clientes', 'eliminar', 'loro');

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(failure(result)).toMatchObject({ codigo: 'CLIENT_DELETE_CONFIRMATION' });
    expect(await companyStillThere()).toBe(true);
    expect(await savedCount()).toBe(2);
  });

  it('uno que no está: CLIENT_NOT_FOUND antes de preguntar', async () => {
    asTerminal();

    const result = await run('clientes', 'eliminar', 'globex', '--confirmar');

    expect(failure(result)).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
    expect(confirm).not.toHaveBeenCalled();
    expect(await savedCount()).toBe(2);
  });
});
