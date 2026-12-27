import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCertificate } from '../../../testing/arca-server';
import { nameTokensByCertificate, receivedVouchers } from '../../../testing/arca-tokens';
import { databaseSnapshot } from '../../../testing/database-snapshot';
import { invoiceA, receivedCsv } from '../../../testing/issued-csv';
import { createClientsAt, localDataPathsFor, saveVouchersAt } from '../../../testing/local-data-seed';
import { readPendingRows } from '../../../testing/pending-database';

import { arca, arcliCommand, file, location, startArcli, useArcliProcesses } from './arcli-process.fixture';

/**
 * `arcli mcp` compilado, con un cliente de MCP de verdad y el ARCA falso: lo que ve un programa de IA. Cada herramienta
 * lanza otro `arcli`, así que también se prueba que nada quede corriendo.
 */
useArcliProcesses();

const CBU = '0110599520000012345678';
const CLIENT = { documento: '30709965812', nombre: 'Ñandú Norte SA' };
/** Nada de esto puede salir en ninguna respuesta. */
const SECRETS = [CBU, 'mi.alias.mp', 'cert.pem', 'key.pem', 'BEGIN', 'tickets'];

const vouchers = () => localDataPathsFor(location().dataDirectory, location().cuit).vouchersFile();
const clients = () => localDataPathsFor(location().dataDirectory, location().cuit).clientsFile();

let client: Client | undefined;
let temporary = '';

afterEach(async () => {
  await client?.close();
  client = undefined;
});

/** Lanza `arcli mcp` y se conecta. `legacy`: como los programas de antes de la revisión 2026-07-28 del protocolo. */
async function connect(mode: 'auto' | 'legacy' = 'auto', confirms = false, flags: readonly string[] = []) {
  const { args, command, env } = arcliCommand('mcp', ...flags);

  temporary = file('temporal');
  mkdirSync(temporary, { recursive: true });

  const transport = new StdioClientTransport({
    args,
    command,
    env: { ...(env as Record<string, string>), TEMP: temporary, TMP: temporary, TMPDIR: temporary },
    stderr: 'pipe',
  });
  const errors: string[] = [];

  transport.stderr?.on('data', (chunk: Buffer) => errors.push(chunk.toString()));
  client = new Client(
    { name: 'prueba', version: '1.0.0' },
    { capabilities: confirms ? { elicitation: { form: {} } } : {}, versionNegotiation: { mode } },
  );

  if (confirms) {
    client.setRequestHandler('elicitation/create', () => ({ action: 'accept', content: { confirmar: true } }));
  }

  client.onerror = (error) => errors.push(String(error));
  await client.connect(transport);

  return { client, errors, transport };
}

interface Answer {
  readonly data: Record<string, unknown>;
  readonly isError: boolean;
  readonly text: string;
}

const WITHOUT_ENVIRONMENT = [
  'importar_comprobantes',
  'cambiar_configuracion',
  'agregar_item',
  'editar_item',
  'cambiar_precios',
];

async function ask(name: string, input: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Answer> {
  const current = client ?? (await connect()).client;
  const { content, isError } = await current.callTool(
    { arguments: { ...(WITHOUT_ENVIRONMENT.includes(name) ? {} : { entorno: 'testing' }), ...input }, name },
    signal ? { signal } : undefined,
  );
  const [block] = content;
  const text = block?.type === 'text' ? block.text : '';

  for (const secret of [...SECRETS, location().dataDirectory]) {
    expect(text).not.toContain(secret);
  }

  return { data: JSON.parse(text) as Record<string, unknown>, isError: isError === true, text };
}

async function seedVouchers() {
  await saveVouchersAt(location(), 'testing', [
    {
      at: '2026-11-03T15:00:00.000Z',
      value: {
        cae: '86000000000001',
        cotizacion: '1.000000',
        fecha: '2026-11-03',
        fuente: 'arcli',
        moneda: 'PES',
        numero: 1,
        puntoVenta: 3,
        receptorNombre: CLIENT.nombre,
        receptorNumeroDocumento: CLIENT.documento,
        receptorTipoDocumento: 80,
        servicio: 'wsfe',
        tipo: 11,
        totalCentavos: 1_210_050,
      },
    },
  ]);
}

/** Los `arcli` lanzados desde `recordProcesses`: cada uno anota su pid y su comando al arrancar. */
const started = () =>
  readFileSync(file('procesos.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.split(' '))
    .map(([pid, command]) => ({ command, pid: Number(pid) }));

/** Los comandos que siguen vivos. */
const running = () =>
  started()
    .filter(({ pid }) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    })
    .map(({ command }) => command);

function recordProcesses(): void {
  const record = `require('node:fs').appendFileSync(${JSON.stringify(file('procesos.txt'))}, [process.pid, process.argv[2]].join(' ') + '\\n');`;

  writeFileSync(file('anotar.cjs'), record);
  vi.stubEnv('NODE_OPTIONS', `--require=${JSON.stringify(file('anotar.cjs'))}`);
}

afterEach(() => vi.unstubAllEnvs());

describe.each(['auto', 'legacy'] as const)('un cliente de MCP (%s)', (mode) => {
  it('se conecta, ve las herramientas y pregunta', async () => {
    const { client: connected, errors } = await connect(mode);
    const { tools } = await connected.listTools();

    expect(connected.getProtocolEra()).toBe(mode === 'auto' ? 'modern' : 'legacy');
    expect(tools.map(({ name }) => name)).toEqual([
      'resumen',
      'comprobantes',
      'consultar_comprobante',
      'consultar_cuit',
      'categorias_monotributo',
      'estado_arca',
      'items',
      'pendientes',
      'programadas',
      'previsualizar_comprobante',
      'emitir_comprobante',
      'reintentar_pendiente',
      'editar_programada',
      'cancelar_programada',
      'importar_comprobantes',
      'agregar_cliente',
      'editar_cliente',
      'cambiar_configuracion',
      'agregar_item',
      'editar_item',
      'cambiar_precios',
    ]);
    // Importar es siempre en producción, y la config y los ítems valen para los dos.
    expect(
      tools.filter(({ inputSchema }) => !inputSchema.required?.includes('entorno')).map(({ name }) => name),
    ).toEqual(WITHOUT_ENVIRONMENT);
    expect((await ask('estado_arca')).data).toMatchObject({ entorno: 'testing', listo: true });
    expect(errors).toEqual([]);
  });
});

describe('cada herramienta contesta lo mismo que su comando', () => {
  // `toMatchObject`: lo que sale tiene que estar igual en el comando, que además trae lo que no se muestra.
  it.each([
    ['resumen', { anterior: true }, ['resumen', '--anterior']],
    ['comprobantes', { conDatosDeClientes: true, periodo: '2026' }, ['comprobantes', '--periodo', '2026']],
    ['consultar_cuit', { cuit: CLIENT.documento }, ['padron', CLIENT.documento]],
  ])('%s con %j', async (name, input, command) => {
    await seedVouchers();

    const { data } = await ask(name, input);
    const { stdout } = await startArcli(...command, '--testing', '--json').closed;

    expect(data).not.toHaveProperty('codigo');
    // `comoConfirmar` lo suma la herramienta.
    expect({ ...JSON.parse(stdout), comoConfirmar: data.comoConfirmar }).toMatchObject(data);
  });

  it('resumen, sin poder afirmar que está todo importado', async () => {
    await seedVouchers();

    const { data } = await ask('resumen');

    expect(data).toMatchObject({ completo: false, entorno: 'testing', sinTope: 'incompleto', tope: null });
    expect(await ask('resumen', { todoImportado: true })).toMatchObject({
      data: {
        codigo: 'INPUT_VALIDATION_ERROR',
        error: 'En los datos de `resumen`: La clave "todoImportado" no existe.',
      },
      isError: true,
    });
  });

  it('comprobantes, sin de quién son salvo que se pida', async () => {
    await seedVouchers();

    const plain = await ask('comprobantes', { periodo: '11/2026' });

    expect(plain.data).toMatchObject({
      comprobantes: [{ atajo: 'fc', numero: 1, puntoVenta: 3, total: 12_100.5 }],
      totales: [{ cantidad: 1, moneda: 'PES', total: 12_100.5 }],
    });
    expect(plain.text).not.toContain(CLIENT.nombre);
    expect(plain.text).not.toContain(CLIENT.documento);
    expect((await ask('comprobantes', { conDatosDeClientes: true, periodo: '11/2026' })).data).toMatchObject({
      comprobantes: [{ numeroDocumento: Number(CLIENT.documento), receptor: CLIENT.nombre }],
    });

    const totals = await ask('comprobantes', { cliente: CLIENT.documento, periodo: '11/2026', soloTotales: true });

    expect(totals.data).toMatchObject({ totales: [{ cantidad: 1, total: 12_100.5 }] });
    expect(totals.data).not.toHaveProperty('comprobantes');
    expect(totals.text).not.toContain(CLIENT.documento);
  });

  it('un comprobante, que queda guardado como con `arcli consultar`; de una FCE no sale el CBU', async () => {
    arca().useLedger();
    await startArcli(
      ...['fcea', '-m', '5000000', '--cs', '--cuit', CLIENT.documento, '--ir-ri'],
      ...['--cbu', CBU, '--alias', 'mi.alias.mp', '--emitir', '--json'],
    ).closed;

    rmSync(vouchers());

    const { data } = await ask('consultar_comprobante', { numero: 42, tipo: 'fcea' });

    expect(data).toMatchObject({ atajo: 'fcea', entorno: 'testing', importes: { total: 5_000_000 }, numero: 42 });
    expect(data).not.toHaveProperty('opcionales');
    expect(databaseSnapshot(vouchers())?.comprobantes).toHaveLength(1);

    // La segunda vez ya está guardado en esta computadora.
    const command = await startArcli('consultar', 'fcea', '42', '--json').closed;

    expect({ ...JSON.parse(command.stdout), origen: data.origen }).toMatchObject(data);
    expect(command.stdout).toContain(CBU);
  });

  it('un CUIT', async () => {
    expect((await ask('consultar_cuit', { cuit: '30-70996581-2' })).data).toMatchObject({
      cuit: Number(CLIENT.documento),
      entorno: 'testing',
      nombre: expect.any(String),
    });
  });

  it('las categorías del monotributo', async () => {
    const { data } = await ask('categorias_monotributo');

    expect(data).toMatchObject({ entorno: 'testing' });
    expect(data.categorias).toHaveLength(11);
  });

  it.each([
    ['fc', { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' }],
    [
      'ncb',
      {
        comprobanteAsociado: { atajo: 'fb', numero: 42, puntoVenta: 3 },
        concepto: 'productos',
        montoTotal: 1210,
        tipoDocumento: 'consumidor-final',
      },
    ],
  ])('la vista previa de %s no emite, aunque la config emita sin preguntar', async (tipo, comprobante) => {
    arca().useLedger();
    await startArcli('fb', '-m', '5000', '--cp', '--cfinal', '--emitir', '--json').closed;

    const emitted = arca().count('FECAESolicitar');

    await startArcli('config', 'establecer', 'emitir', 'true').closed;

    const answer = await ask('previsualizar_comprobante', { comprobante, tipo });

    expect(answer).toMatchObject({
      data: {
        atajo: tipo,
        entorno: 'testing',
        previsualizacion: true,
        solicitud: { ImpTotal: comprobante.montoTotal },
      },
      isError: false,
    });
    expect(arca().count('FECAESolicitar')).toBe(emitted);
    expect(readdirSync(temporary)).toEqual([]);
  });
});

// Los casos, con el programa en memoria, en commands/__tests__/mcp.programadas.test.ts.
it('programa uno que se repite, lo muestra, lo cambia y lo cancela, sin mandar nada a ARCA', async () => {
  await connect('auto', true);

  const comprobante = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };
  const scheduled = await ask('emitir_comprobante', { comprobante, programar: '+5', repetir: 'mensual', tipo: 'fc' });
  const { id } = scheduled.data;

  expect(scheduled.data).toMatchObject({ emitido: 'no', programada: 'si', repetir: 'mensual', salenSolas: false });
  expect((await ask('programadas')).data).toMatchObject({ programadas: [{ estado: 'programado', id }] });
  expect((await ask('editar_programada', { comprobante: { montoTotal: 2000 }, id })).data).toMatchObject({
    cambiada: 'si',
    emitido: 'no',
    total: 2000,
  });
  expect((await ask('cancelar_programada', { id })).data).toMatchObject({ cancelada: 'si', emitido: 'no', id });
  expect((await ask('programadas')).data).toMatchObject({ programadas: [] });
  expect(arca().count('FECAESolicitar')).toBe(0);
  expect(readdirSync(temporary)).toEqual([]);
});

// Los casos, con el programa en memoria, en commands/__tests__/mcp.confirmacion.test.ts: acá, con procesos de verdad.
describe.each(['auto', 'legacy'] as const)('lo que guarda, con el sí de la persona (%s)', (mode) => {
  it('importa, agrega un cliente, lo edita y cambia la config', async () => {
    await connect(mode, true);
    writeFileSync(
      file('mis comprobantes.csv'),
      receivedCsv([invoiceA({ cae: '86400000000001', numero: 1, receptorNumero: '20123456786' })]),
    );

    const answers = [
      await ask('importar_comprobantes', { archivo: file('mis comprobantes.csv') }),
      await ask('agregar_cliente', { alias: 'nandu', cuit: CLIENT.documento, nombre: CLIENT.nombre }),
      await ask('editar_cliente', { cliente: 'nandu', notas: 'Paga a 30 días' }),
      await ask('cambiar_configuracion', { clave: 'puntoVenta', valor: '5' }),
      await ask('agregar_item', { alias: 'yerba', descripcion: 'Yerba suelta', precio: 4500.5, unidad: 'kg' }),
      await ask('cambiar_precios', { items: ['yerba'], porcentaje: 8.3, sentido: 'aumentar' }),
    ];

    expect(answers.map(({ data }) => data)).toMatchObject([
      { archivo: 'recibidos', importado: true, nuevos: 1 },
      { guardado: true, nombre: CLIENT.nombre },
      { alias: 'nandu', guardado: true, notas: 'Paga a 30 días' },
      { antes: '3', guardado: true, valor: '5' },
      { descripcion: 'Yerba suelta', guardado: true, precio: 4500.5 },
      { guardado: true, items: [{ precio: 4874.04, precioAnterior: 4500.5 }] },
    ]);
    expect(JSON.parse((await startArcli('config', '--json').closed).stdout)).toMatchObject({ puntoVenta: 5 });
    expect(readdirSync(temporary)).toEqual([]);
  });
});

// Los casos, con el programa en memoria, en commands/__tests__/mcp.emitir.test.ts: acá, con procesos de verdad.
describe('emitir, con el sí de la persona', () => {
  const SALE = {
    comprobante: { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' },
    tipo: 'fc',
  };
  const saved = () => databaseSnapshot(vouchers())?.comprobantes ?? [];

  it.each(['auto', 'legacy'] as const)('emite uno y queda guardado (%s)', async (mode) => {
    arca().useLedger();
    await connect(mode, true);

    expect((await ask('emitir_comprobante', SALE)).data).toMatchObject({ emitido: 'si', numero: 42 });
    expect(arca().count('FECAESolicitar')).toBe(1);
    expect(saved()).toHaveLength(1);
    expect(readdirSync(temporary)).toEqual([]);
  });

  /** ARCA recibió la solicitud y todavía no contesta. */
  async function waitingForArca(mode: 'auto' | 'legacy') {
    let answer = (): void => undefined;
    const demora = new Promise<void>((resolve) => (answer = resolve));

    arca().useLedger();
    arca().respond((operation) => (operation === 'FECAESolicitar' ? { demora } : undefined));
    recordProcesses();

    const { transport } = await connect(mode, true);
    const cancel = new AbortController();
    const asked = ask('emitir_comprobante', SALE, cancel.signal).catch((error: unknown) => error);

    await vi.waitFor(() => expect(arca().count('FECAESolicitar')).toBe(1), { timeout: 30_000 });

    return { answer, asked, cancel, server: transport.pid ?? 0 };
  }

  const CUTS = {
    'cancela el pedido': ({ cancel }) => cancel.abort(),
    'cierra el programa': () => void client?.close(),
    'el programa se cae': ({ server }) => process.kill(server, 'SIGKILL'),
    'el programa termina': ({ server }) => process.kill(server, 'SIGTERM'),
  } satisfies Record<string, (waiting: Awaited<ReturnType<typeof waitingForArca>>) => void>;

  // En Windows cortar mata el proceso sin avisar: queda en la cola, como en el test de abajo.
  it
    .skipIf(process.platform === 'win32')
    .each(
      (['auto', 'legacy'] as const).flatMap((mode) =>
        (Object.keys(CUTS) as Array<keyof typeof CUTS>).map((how) => ({ how, mode })),
      ),
    )('$how mientras ARCA contesta: el comprobante queda guardado ($mode)', async ({ how, mode }) => {
    const waiting = await waitingForArca(mode);

    CUTS[how](waiting);
    await waiting.asked;
    waiting.answer();
    await vi.waitFor(() => expect(running().filter((command) => command !== 'mcp')).toEqual([]), { timeout: 20_000 });

    expect(saved()).toHaveLength(1);
    expect(readPendingRows(location())).toMatchObject([{ estado: 'emitido', numero: 42 }]);
    expect(arca().count('FECAESolicitar')).toBe(1);
  });

  it('si se corta todo, queda en los pendientes', async () => {
    const waiting = await waitingForArca('auto');

    for (const { pid } of started()) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Ya había terminado.
      }
    }

    await waiting.asked;
    waiting.answer();

    expect(readPendingRows(location())).toMatchObject([{ cae: null, estado: 'enviando', numero: 42 }]);
  });
});

// Los casos, con el programa en memoria, en commands/__tests__/mcp.emisor.test.ts: acá, con procesos de verdad.
it.each(['auto', 'legacy'] as const)(
  'con dos CUIT, pedidos a la vez: cada uno sale con el suyo, aunque cambie el que está en uso (%s)',
  async (mode) => {
    const [own, other] = [location().cuit, '20333333334'];
    const { cert, key } = createCertificate();

    arca().useLedger();
    nameTokensByCertificate(arca(), { otro: cert, propio: arca().cert });
    await startArcli('emisores', 'agregar', other, '--alias', 'estudio').closed;
    writeFileSync(file('otro.pem'), cert);
    writeFileSync(file('otro-key.pem'), key);
    writeFileSync(
      join(location().dataDirectory, 'datos', other, 'config.json'),
      JSON.stringify({
        cert: { testing: file('otro.pem') },
        consultarPadron: false,
        cuit: other,
        key: { testing: file('otro-key.pem') },
        pdf: 'nunca',
        puntoVentaPorDefecto: 7,
      }),
    );
    await connect(mode, true);
    // Con una respuesta ya eligió el suyo: el cliente se da por conectado antes de que arranque.
    await ask('emisores');
    await startArcli('emisores', 'usar', 'estudio').closed;

    const emit = (montoTotal: number, emisor?: string) =>
      ask('emitir_comprobante', {
        comprobante: { concepto: 'servicios', montoTotal, tipoDocumento: 'consumidor-final' },
        tipo: 'fc',
        ...(emisor === undefined ? {} : { emisor }),
      });
    const answers = await Promise.all([emit(1000, 'estudio'), emit(2000), emit(3000, other), emit(4000, own)]);

    expect(answers.map(({ data }) => data)).toMatchObject(
      [other, own, other, own].map((cuit) => ({ emisor: { cuit }, emitido: 'si' })),
    );

    const fromOwn = { certificate: 'propio', cuit: own, pointOfSale: '3' };
    const fromOther = { certificate: 'otro', cuit: other, pointOfSale: '7' };

    expect(receivedVouchers(arca()).toSorted((one, next) => Number(one.total) - Number(next.total))).toEqual([
      { ...fromOther, total: '1000' },
      { ...fromOwn, total: '2000' },
      { ...fromOther, total: '3000' },
      { ...fromOwn, total: '4000' },
    ]);
    expect((await ask('emisores')).data.emisores).toMatchObject([
      { cuit: own, enUso: true },
      { alias: 'estudio', cuit: other, enUso: false },
    ]);
  },
);

describe('nada cambia', () => {
  it('al consultar: ni la config, ni los clientes, ni los comprobantes, ni los pendientes', async () => {
    await seedVouchers();
    await createClientsAt(location(), [
      {
        at: '2026-11-03T15:00:00.000Z',
        value: { condicionIva: 5, nombre: CLIENT.nombre, numeroDocumento: CLIENT.documento, tipoDocumento: 80 },
      },
    ]);

    const state = () => ({
      clients: databaseSnapshot(clients()),
      config: readFileSync(file('config.json'), 'utf8'),
      vouchers: databaseSnapshot(vouchers()),
    });

    // La primera corrida completa los valores por defecto de la config, como con cualquier comando.
    await startArcli('config', '--json').closed;

    const before = state();

    for (const [name, input] of [
      ['resumen', {}],
      ['comprobantes', { conDatosDeClientes: true, periodo: '11/2026' }],
      ['consultar_cuit', { cuit: CLIENT.documento }],
      ['categorias_monotributo', {}],
      ['estado_arca', {}],
      [
        'previsualizar_comprobante',
        { comprobante: { cliente: CLIENT.documento, concepto: 'servicios', montoTotal: 1000 }, tipo: 'fc' },
      ],
    ] as const) {
      const { isError, text } = await ask(name, input);

      expect(isError, text).toBe(false);
    }

    expect(state()).toEqual(before);
    expect(arca().count('FECAESolicitar')).toBe(0);
    expect(existsSync(join(dirname(vouchers()), 'pendientes.db'))).toBe(false);
  });
});

describe('errores', () => {
  it('salen con su código y sin rutas', async () => {
    writeFileSync(
      file('config.json'),
      JSON.stringify({
        cert: { testing: file('cert.pem') },
        cuit: '20123456786',
        key: { testing: file('no-esta.key') },
      }),
    );

    const { data, isError, text } = await ask('estado_arca');

    expect(isError).toBe(true);
    expect(data).toMatchObject({ codigo: 'CONFIGURATION_ERROR', entorno: 'testing' });
    expect(text).not.toContain('no-esta.key');
  });

  it('un cliente que no está no nombra a los parecidos', async () => {
    await createClientsAt(location(), [
      {
        at: '2026-11-03T15:00:00.000Z',
        value: { alias: 'nandu', nombre: CLIENT.nombre, numeroDocumento: CLIENT.documento, tipoDocumento: 80 },
      },
    ]);

    const { data, text } = await ask('comprobantes', { cliente: 'Ñand' });

    expect(data).toMatchObject({ codigo: 'CLIENT_NOT_FOUND', sugerencia: null });
    expect(text).not.toContain(CLIENT.nombre);
  });

  it('una cuenta mal guardada en la config no sale', async () => {
    writeFileSync(
      file('config.json'),
      JSON.stringify({ aliasCbu: 'mi.alias.mp', cbu: `${CBU}9`, cuit: '20123456786' }),
    );

    expect(await ask('estado_arca')).toMatchObject({ isError: true });
  });

  it.each([
    ['comprobantes', { periodo: '--emitir' }],
    ['comprobantes', { desde: '-m' }],
    ['comprobantes', { cliente: 'acme\n--exportar=/tmp/x.csv' }],
    ['comprobantes', { tipo: '--recibidos' }],
    ['consultar_comprobante', { numero: '1 --arca', tipo: 'fc' }],
    ['consultar_cuit', { cuit: '--ayuda' }],
    ['resumen', { entorno: 'produccion --todo-importado' }],
    ['previsualizar_comprobante', { comprobante: { emitir: true, montoTotal: 1 }, tipo: 'fc' }],
  ])('%s con %j no corre ningún comando', async (name, input) => {
    recordProcesses();
    expect(await ask(name, input)).toMatchObject({ data: { codigo: 'INPUT_VALIDATION_ERROR' }, isError: true });
    expect(started().filter(({ command }) => command !== 'mcp')).toEqual([]);
  });
});

describe('no queda nada corriendo', () => {
  const hung = async () => {
    arca().respond((operation) => (operation === 'getPersona_v2' ? 'cuelga' : undefined));
    recordProcesses();

    const { transport } = await connect();

    return transport;
  };
  const arrived = () => vi.waitFor(() => expect(arca().count('getPersona_v2')).toBe(1), { timeout: 30_000 });

  it('al cancelar un pedido, y el servidor sigue atendiendo', async () => {
    await hung();

    const cancel = new AbortController();
    const asked = ask('consultar_cuit', { cuit: CLIENT.documento }, cancel.signal).catch((error: unknown) => error);

    await arrived();
    expect(running()).toEqual(['mcp', 'padron']);
    cancel.abort();
    expect(await asked).toBeInstanceOf(Error);
    await vi.waitFor(() => expect(running()).toEqual(['mcp']), { timeout: 10_000 });
    expect((await ask('estado_arca')).isError).toBe(false);
  });

  it.each(['cerrar la conexión', 'SIGTERM'])('al cortar con un pedido en curso: %s', async (how) => {
    const transport = await hung();
    const asked = ask('consultar_cuit', { cuit: CLIENT.documento }).catch((error: unknown) => error);

    await arrived();

    if (how === 'SIGTERM') {
      process.kill(transport.pid ?? 0, 'SIGTERM');
    } else {
      void client?.close();
    }

    expect(await asked).toBeInstanceOf(Error);
    await vi.waitFor(() => expect(running()).toEqual([]), { timeout: 10_000 });
  });
});

it('con --debug, lo que hacen los comandos va por stderr y las respuestas no cambian', async () => {
  arca().respond((operation) => (operation === 'getPersona_v2' ? { estado: 503 } : undefined));

  const plain = await ask('consultar_cuit', { cuit: CLIENT.documento });

  await client?.close();

  const { errors } = await connect('auto', false, ['--debug']);

  expect(await ask('consultar_cuit', { cuit: CLIENT.documento })).toEqual(plain);
  expect(plain.isError).toBe(true);

  const lines = errors.join('').trim().split('\n');

  expect(lines.filter((line) => !line.startsWith('[debug] '))).toEqual([]);
  expect(lines.join('\n')).toMatch(/operacion=getPersona_v2 ms=\d+ resultado=error .*http=503/);
  expect(lines.join('\n')).not.toContain(CLIENT.documento);
});
