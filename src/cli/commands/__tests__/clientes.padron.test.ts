import { beforeEach, describe, expect, it, vi } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { CLIENT_CUIT, CLIENT_DNI, companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { stripAnsi } from '../../../ui';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import * as clients from '../../__tests__/clients-seed.fixture';
import { sdk, useClockFixture } from '../../__tests__/clock.fixture';
import { reportCliError, shouldPrintErrorAsJson } from '../../error-output';
import { createProgram } from '../../program';

/**
 * Tests primero de CLIENTES-1 PR 2 (docs/backlog/diseno-clientes-1-2.md, `clientes agregar` y `editar --padron`): el
 * padrón completa los datos de un cliente con CUIT. Entra por el CLI entero con la config en una carpeta temporal,
 * certificados autofirmados de prueba y el SDK de ARCA falso: se mira qué le llega al padrón (`getTaxpayerDetails`) y
 * qué queda guardado. Sin red.
 *
 * - En producción, con `consultarPadron` prendido (el default), completa razón social, condición y domicilio que falten:
 *   lo escrito gana. Si falla, guarda igual y lo dice en `avisos`.
 * - En testing no consulta (la base es la misma para los dos entornos) y lo dice en `avisos`.
 * - `--sin-padron` o `consultarPadron no` lo saltean; `editar --padron` vuelve a completar, pisando lo que traiga.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const profile = useClockFixture();

/** Lo que contesta el padrón falso: un responsable inscripto ficticio. */
const PADRON_NAME = 'CLIENTE DE PRUEBA SA';
const PADRON_STREET = 'AV SIEMPRE VIVA 742';

interface Cliente {
  readonly avisos: readonly string[];
  readonly condicionIva: string | null;
  readonly domicilio: string | null;
  readonly id: string;
  readonly nombre: string | null;
  readonly padronConsultadoEl: string | null;
}

interface Run {
  readonly code: number;
  readonly error?: unknown;
  readonly stderr: string;
  readonly stdout: string;
}

/** El comando entero, como `index.ts`, con lo que escribió esta corrida. */
async function run(...args: readonly string[]): Promise<Run> {
  const argv = ['node', 'arcli', ...args];
  const [outStart, errStart] = [profile.stdout.length, profile.stderr.length];
  let error: unknown;

  process.exitCode = undefined;

  try {
    await createProgram().parseAsync(argv);
  } catch (caught) {
    error = caught;
    process.exitCode = reportCliError(caught, shouldPrintErrorAsJson(argv));
  }

  return {
    code: Number(process.exitCode ?? 0),
    error,
    stderr: profile.stderr.slice(errStart),
    stdout: profile.stdout.slice(outStart),
  };
}

function json<T>({ code, error, stderr, stdout }: Run): T {
  expect(code, `salió con ${code}: ${error instanceof Error ? error.message : stderr}`).toBe(0);

  return JSON.parse(stdout) as T;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Config completa con los certificados de prueba; `extra` cambia el entorno o el padrón. */
const configure = (extra: Record<string, unknown> = {}) =>
  profile.writeConfig(profile.configWith(profile.healthy, { entornoPorDefecto: 'produccion', ...extra }));

const storeOfTest = () => clients.clientStore(profile.configDirectory, PROFILE_CUIT);

beforeEach(() => {
  process.stdin.isTTY = false as never;
  process.stdout.isTTY = false as never;
  sdk.padron.getTaxpayerDetails.mockResolvedValue({
    datosGenerales: {
      domicilioFiscal: {
        codPostal: '1425',
        descripcionProvincia: 'CIUDAD AUTONOMA BUENOS AIRES',
        direccion: PADRON_STREET,
      },
      estadoClave: 'ACTIVO',
      razonSocial: PADRON_NAME,
      tipoPersona: 'JURIDICA',
    },
    datosRegimenGeneral: { impuesto: [{ descripcionImpuesto: 'IVA', estadoImpuesto: 'AC', idImpuesto: 30 }] },
  });
});

describe('la config y el padrón falso (guarda de los tests de abajo)', () => {
  // Vale hoy: la config de producción con los certificados de prueba llega al padrón falso, sin red.
  it('arcli padron contesta con el padrón falso', async () => {
    configure();

    expect(json(await run('padron', CLIENT_CUIT, '--json'))).toMatchObject({
      entorno: 'produccion',
      nombre: PADRON_NAME,
    });
    expect(sdk.padron.getTaxpayerDetails.mock.calls).toEqual([[Number(CLIENT_CUIT)]]);
  });
});

describe('clientes agregar con el padrón (CLIENTES-1 PR 2)', () => {
  it('en producción completa razón social, condición y domicilio desde el padrón', async () => {
    configure();

    const saved = json<Cliente>(await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--json'));

    expect(sdk.padron.getTaxpayerDetails.mock.calls).toEqual([[Number(CLIENT_CUIT)]]);
    expect(saved).toMatchObject({
      avisos: [],
      condicionIva: 'responsable-inscripto',
      domicilio: expect.stringContaining(PADRON_STREET),
      nombre: PADRON_NAME,
      padronConsultadoEl: expect.stringMatching(ISO),
    });
    expect(await storeOfTest().findById(saved.id)).toMatchObject({ condicionIva: 1, nombre: PADRON_NAME });
  });

  it('lo escrito gana: completa solo lo que falta', async () => {
    configure();

    const saved = json<Cliente>(
      await run(
        'clientes',
        'agregar',
        '--cuit',
        CLIENT_CUIT,
        '--nombre',
        'Distribuidora Ñandú SRL',
        '--ir-rm',
        '--json',
      ),
    );

    expect(saved).toMatchObject({
      condicionIva: 'responsable-monotributo',
      domicilio: expect.stringContaining(PADRON_STREET),
      nombre: 'Distribuidora Ñandú SRL',
    });
  });

  it.each([
    ['no contesta', () => sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('connect ETIMEDOUT'))],
    [
      'no autoriza el servicio',
      () => sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('ns1:cms.cert.notAuthorized')),
    ],
  ])('si el padrón %s: guarda igual, con lo escrito, y lo avisa', async (_name, arrange) => {
    configure();
    arrange();

    const saved = json<Cliente>(
      await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'Distribuidora Ñandú SRL', '--json'),
    );

    expect(sdk.padron.getTaxpayerDetails).toHaveBeenCalledTimes(1);
    expect(saved).toMatchObject({ domicilio: null, nombre: 'Distribuidora Ñandú SRL', padronConsultadoEl: null });
    expect(saved.avisos.join('\n')).toMatch(/padrón/i);
    expect(await storeOfTest().findById(saved.id)).toBeDefined();
  });

  it('si el padrón falla en texto: el aviso sale en stderr y la ficha en stdout', async () => {
    configure();
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('connect ETIMEDOUT'));

    const { code, stderr, stdout } = await run(
      'clientes',
      'agregar',
      '--cuit',
      CLIENT_CUIT,
      '--nombre',
      'Distribuidora Ñandú SRL',
    );

    expect(code, stderr).toBe(0);
    expect(stdout.toUpperCase()).toContain('DISTRIBUIDORA ÑANDÚ SRL');
    expect(stderr).toMatch(/padrón/i);
    // Revisión de #362: en un panel de atención, alineado a la izquierda (no centrado como `noticePanel`): cada línea
    // del aviso arranca pegada al borde, con el margen del panel y nada más.
    const inside = stripAnsi(stderr)
      .split('\n')
      .filter((line) => /\p{L}/u.test(line) && !/^[╭╰┌└+]/.test(line));

    expect(inside.length).toBeGreaterThan(0);
    expect(
      inside.every((line) => /^\S {2}\S/.test(line)),
      inside.join('\n'),
    ).toBe(true);
  });

  it('en testing no consulta, y lo dice', async () => {
    configure({ entornoPorDefecto: 'testing' });

    const saved = json<Cliente>(
      await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'Distribuidora Ñandú SRL', '--json'),
    );

    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
    expect(saved.padronConsultadoEl).toBeNull();
    expect(saved.avisos.join('\n')).toMatch(/testing/i);
  });

  it('--testing en el comando también evita la consulta', async () => {
    configure();

    const saved = json<Cliente>(
      await run(
        'clientes',
        'agregar',
        '--cuit',
        CLIENT_CUIT,
        '--nombre',
        'Distribuidora Ñandú SRL',
        '--testing',
        '--json',
      ),
    );

    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
    expect(saved.avisos.join('\n')).toMatch(/testing/i);
  });

  it.each([
    ['--sin-padron', {}, ['--sin-padron']],
    ['consultarPadron no', { consultarPadron: false }, []],
  ])('con %s no consulta y guarda sin avisos', async (_name, config, flags) => {
    configure(config);

    const saved = json<Cliente>(
      await run(
        'clientes',
        'agregar',
        '--cuit',
        CLIENT_CUIT,
        '--nombre',
        'Distribuidora Ñandú SRL',
        ...flags,
        '--json',
      ),
    );

    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
    expect(saved).toMatchObject({ avisos: [], domicilio: null, padronConsultadoEl: null });
  });

  it('con DNI no hay padrón que consultar', async () => {
    configure();

    const saved = json<Cliente>(
      await run('clientes', 'agregar', '--dni', CLIENT_DNI, '--nombre', 'Juan Pérez', '--json'),
    );

    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
    expect(saved.avisos).toEqual([]);
  });
});

describe('clientes editar --padron (CLIENTES-1 PR 2)', () => {
  beforeEach(async () => {
    await clients.seedClientList(profile.configDirectory, PROFILE_CUIT, [
      companyClient({ condicionIva: 6, domicilio: 'Calle Vieja 1', nombre: 'Nombre Viejo SA' }),
    ]);
  });

  it('vuelve a completar desde el padrón, pisando lo que trae', async () => {
    configure();

    const edited = json<Cliente>(await run('clientes', 'editar', 'loro', '--padron', '--json'));

    expect(sdk.padron.getTaxpayerDetails.mock.calls).toEqual([[Number(CLIENT_CUIT)]]);
    expect(edited).toMatchObject({
      avisos: [],
      condicionIva: 'responsable-inscripto',
      domicilio: expect.stringContaining(PADRON_STREET),
      nombre: PADRON_NAME,
      padronConsultadoEl: expect.stringMatching(ISO),
    });
  });

  it('sin --padron, editar no consulta', async () => {
    configure();

    const edited = json<Cliente>(await run('clientes', 'editar', 'loro', '--notas', 'Factura a 30 días', '--json'));

    expect(sdk.padron.getTaxpayerDetails).not.toHaveBeenCalled();
    expect(edited.nombre).toBe('Nombre Viejo SA');
  });

  it('si el padrón falla, no cambia nada y lo avisa', async () => {
    configure();
    sdk.padron.getTaxpayerDetails.mockRejectedValue(new Error('connect ETIMEDOUT'));

    const result = await run('clientes', 'editar', 'loro', '--padron', '--json');
    const stored = await storeOfTest().findByAlias('loro');

    expect(sdk.padron.getTaxpayerDetails).toHaveBeenCalledTimes(1);
    expect(stored).toMatchObject({ domicilio: 'Calle Vieja 1', nombre: 'Nombre Viejo SA' });
    // Guarde lo demás o corte, el padrón que falló se dice.
    expect(JSON.stringify(result.code === 0 ? JSON.parse(result.stdout) : serializeError(result.error))).toMatch(
      /padrón/i,
    );
  });
});

/**
 * `--pais-destino` por nombre (decidido el 3/12): con un nombre, la tabla de países de ARCA (WSFEX, como `arcli fe`);
 * con un código, sin consultar. El SDK falso contesta Estados Unidos (212).
 */
describe('clientes agregar y editar con --pais-destino por nombre (CLIENTES-1 PR 2)', () => {
  interface Exterior {
    readonly exterior: { readonly pais: number } | null;
  }

  it('con el nombre, consulta la tabla de ARCA y guarda el código', async () => {
    configure();

    const saved = json<Exterior>(
      await run('clientes', 'agregar', '--nombre', 'Acme Inc.', '--pais-destino', 'estados unidos', '--json'),
    );

    expect(sdk.wsfex.getParamDstPais).toHaveBeenCalledTimes(1);
    expect(saved.exterior).toMatchObject({ pais: 212 });
  });

  it('con el código, no consulta', async () => {
    configure();

    const saved = json<Exterior>(
      await run('clientes', 'agregar', '--nombre', 'Acme Inc.', '--pais-destino', '212', '--json'),
    );

    expect(sdk.wsfex.getParamDstPais).not.toHaveBeenCalled();
    expect(saved.exterior).toMatchObject({ pais: 212 });
  });

  it('un nombre que no está en la tabla: INPUT_VALIDATION_ERROR con el campo, y no guarda', async () => {
    configure();

    const result = await run('clientes', 'agregar', '--nombre', 'Acme Inc.', '--pais-destino', 'Atlántida', '--json');

    expect(result.code).toBe(1);
    expect(serializeError(result.error)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'paisDestino' },
    });
    expect(await storeOfTest().list()).toEqual([]);
  });

  it('editar también acepta el nombre', async () => {
    configure();
    await clients.seedClientList(profile.configDirectory, PROFILE_CUIT, [{ alias: 'acme-us', nombre: 'Acme Inc.' }]);

    const edited = json<Exterior>(
      await run('clientes', 'editar', 'acme-us', '--pais-destino', 'Estados Unidos', '--json'),
    );

    expect(sdk.wsfex.getParamDstPais).toHaveBeenCalledTimes(1);
    expect(edited.exterior).toMatchObject({ pais: 212 });
  });
});
