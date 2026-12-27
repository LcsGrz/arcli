import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { askInWindow } from '../../../services/process/ask-in-window';
import { installedArcli } from '../../../services/process/installed-arcli';
import { openTaskSystem } from '../../../services/process/task-system';
import { readTag } from '../../../testing/arca-soap';
import { createFakeTaskSystem } from '../../../testing/fake-task-system';
import { MCP_TOOLS } from '../../mcp/mcp-tools';

import { arcaHas, base, csvFile, invoiceC } from './comprobantes.importar.fixture';
import { ask, connect, ERAS, ranCommands, rawCall, shownForms, tools, useMcpClient, YES } from './mcp.fixture';
import { location, MINUTE, rows, run, writeConfig } from './pendientes.fixture';
import {
  authorized,
  doubtful,
  emissions,
  FC,
  NEXT,
  TOO_OLD,
  unconfirmed,
  useRetryCommand,
} from './pendientes.reintentar.fixture';
import { addOtherIssuer, OTHER_CUIT, programada } from './programadas.fixture';

/**
 * Las tres formas de confirmar lo que hace `arcli mcp` (`mcp.confirmacion`): el diálogo, el chat y el comando. Con un cliente
 * de MCP de verdad en memoria, el programa entero y el ARCA falso. Lo que no puede pasar: que se emita o se guarde algo sin
 * que antes se hayan contestado sus datos, o dos veces. El diálogo de siempre está en los otros mcp.*.test.ts. Datos ficticios.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: vi.fn() }));
vi.mock('../../../services/process/ask-in-window', () => ({ askInWindow: vi.fn() }));
vi.mock('../../../services/process/task-system', () => ({ openTaskSystem: vi.fn() }));

useRetryCommand();
useMcpClient();

beforeEach(() => {
  vi.mocked(openTaskSystem).mockReturnValue(createFakeTaskSystem());
  vi.mocked(installedArcli).mockReturnValue({ cliPath: '/opt/arcli/dist/cli/index.js', nodePath: '/opt/node' });
  vi.mocked(askInWindow).mockReset().mockResolvedValue('si');
});

type Data = Record<string, unknown>;

const SALE = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };
const EMIT = { comprobante: SALE, entorno: 'testing', tipo: 'fc' };
const CLIENT = { cuit: '30709965812', entorno: 'testing', nombre: 'Acme SA' };
const CBU = '0110599520000012345678';

const confirmBy = (confirmacion: string) => writeConfig({ mcp: { confirmacion } });
const savedConfig = () => JSON.parse(readFileSync(join(location().dataDirectory, 'config.json'), 'utf8')) as Data;
const jsonList = async (name: 'clientes' | 'items') =>
  (JSON.parse((await run(name, '--json')).stdout) as Record<string, Data[]>)[name]!;
const addSavedItem = () => run('items', 'agregar', 'Remera lisa', '--precio', '15000', '--alias', 'remera');
const items = async () => (await jsonList('items')).map(({ descripcion, precio }) => [descripcion, precio]);
const clients = async () => (await jsonList('clientes')).map(({ nombre, telefono }) => [nombre, telefono]);
const totals = () => emissions().map(({ body }) => readTag(body, 'ImpTotal'));
const queued = () => rows().map(({ estado }) => estado);

/** Los comandos del servidor que emiten o guardan. */
const writing = () =>
  ranCommands().filter((args) =>
    /--emitir|--confirmar|__guardar-precios|^config establecer|^(clientes|items) (agregar|editar)/.test(args.join(' ')),
  );

interface Case {
  /** Lo que hay que ver o tocar para saber si se hizo. */
  readonly effect: () => unknown;
  readonly expected: unknown;
  readonly input: () => object | Promise<object>;
  readonly name: string;
  readonly what: string;
  /** Lo que se le suma al comando para que no pregunte. */
  readonly yes?: string;
}

/** Cada herramienta que confirma, con algo para hacer. */
const CASES: readonly Case[] = [
  {
    effect: totals,
    expected: ['1000'],
    input: () => EMIT,
    name: 'emitir_comprobante',
    what: 'emitir',
    yes: '--emitir',
  },
  {
    effect: queued,
    expected: ['programado'],
    input: () => ({ ...EMIT, programar: '20/11/2026' }),
    name: 'emitir_comprobante',
    what: 'programar',
    yes: '--emitir',
  },
  {
    effect: authorized,
    expected: [NEXT],
    input: async () => ({ entorno: 'testing', id: (await unconfirmed(FC)).id }),
    name: 'reintentar_pendiente',
    what: 'un pendiente',
    yes: '--emitir',
  },
  {
    effect: authorized,
    expected: [NEXT],
    input: async () => ({ entorno: 'testing', id: (await unconfirmed(FC, { ago: TOO_OLD })).id }),
    name: 'reintentar_pendiente',
    what: 'un pendiente con la fecha vencida',
    yes: '--emitir',
  },
  {
    effect: queued,
    expected: ['descartado'],
    input: async () => {
      await programada(FC);

      return { entorno: 'testing', id: rows()[0]!.id };
    },
    name: 'cancelar_programada',
    what: 'cancelar',
    yes: '--confirmar',
  },
  {
    effect: () => rows().map(({ contexto }) => contexto?.programada?.para),
    expected: ['2026-11-25'],
    input: async () => {
      await programada(FC);

      return { entorno: 'testing', id: rows()[0]!.id, programar: '25/11/2026' };
    },
    name: 'editar_programada',
    what: 'editar una programada',
    yes: '--emitir',
  },
  {
    effect: () => base()?.comprobantes?.length ?? 0,
    expected: 1,
    input: () => {
      const voucher = invoiceC(7);

      arcaHas(voucher);

      return { archivo: csvFile([voucher]) };
    },
    name: 'importar_comprobantes',
    what: 'importar',
    yes: '--confirmar',
  },
  {
    effect: clients,
    expected: [['Acme SA', null]],
    input: () => CLIENT,
    name: 'agregar_cliente',
    what: 'agregar un cliente',
  },
  {
    effect: clients,
    expected: [['Acme SA', '4444-1111']],
    input: async () => {
      await run('clientes', 'agregar', '--nombre', 'Acme SA', '--alias', 'acme', '--sin-padron');

      return { cliente: 'acme', entorno: 'testing', telefono: '4444-1111' };
    },
    name: 'editar_cliente',
    what: 'editar un cliente',
  },
  {
    effect: () => savedConfig().puntoVentaPorDefecto,
    expected: 5,
    input: () => ({ clave: 'puntoVenta', valor: '5' }),
    name: 'cambiar_configuracion',
    what: 'la config',
  },
  {
    effect: items,
    expected: [['Gorra', 9000]],
    input: () => ({ descripcion: 'Gorra', precio: 9000 }),
    name: 'agregar_item',
    what: 'agregar un ítem',
  },
  {
    effect: items,
    expected: [['Remera lisa', 16_000]],
    input: async () => {
      await addSavedItem();

      return { item: 'remera', precio: 16_000 };
    },
    name: 'editar_item',
    what: 'editar un ítem',
  },
  {
    effect: items,
    expected: [['Remera lisa', 16_500]],
    input: async () => {
      await addSavedItem();

      return { porcentaje: 10, sentido: 'aumentar' };
    },
    name: 'cambiar_precios',
    what: 'los precios',
    yes: '--confirmar',
  },
];

/** Los argumentos de un comando, sin `arcli` ni comillas: en Windows, un importe con coma va entre dobles. */
const argsOf = (command: unknown) =>
  [...String(command).matchAll(/(?:'[^']*'|"[^"]*"|[^\s'"])+/g)].slice(1).map(([word]) => word.replace(/['"]/g, ''));

const withCode = (input: object, codigoConfirmacion: unknown) => ({ ...input, codigoConfirmacion });

/** El primer pedido por chat: no hace nada y trae los datos con su código. */
async function askByChat(name: string, input: object): Promise<Data & { codigoConfirmacion: string }> {
  const { data, isError } = await ask(name, { ...input });

  expect(isError, JSON.stringify(data)).toBe(false);
  expect(data).toMatchObject({ codigoConfirmacion: expect.any(String), motivo: 'espera-confirmacion' });

  return data as Data & { codigoConfirmacion: string };
}

const emitByChat = async (input: object = EMIT) => (await askByChat('emitir_comprobante', input)).codigoConfirmacion;
const emitWith = (code: unknown, input: object = EMIT) => ask('emitir_comprobante', withCode(input, code));
const REFUSED = { data: { codigo: 'INPUT_VALIDATION_ERROR' }, isError: true };

function expectNothingShown(): void {
  expect(shownForms()).toEqual([]);
  expect(askInWindow).not.toHaveBeenCalled();
}

it('los casos son todas las herramientas que confirman, y solo ellas reciben el código', async () => {
  const confirmed = MCP_TOOLS.filter(({ level }) => level !== 'directo').map(({ name }) => name);

  await connect(YES);

  expect([...new Set(CASES.map(({ name }) => name))].sort()).toEqual([...confirmed].sort());
  expect(
    (await tools())
      .filter(({ fields }) => fields.includes('codigoConfirmacion'))
      .map(({ name }) => name)
      .sort(),
  ).toEqual([...confirmed].sort());
});

describe.each(ERAS)('por chat (%s)', (era) => {
  it.each(CASES.flatMap((each) => [YES, undefined].map((reply) => ({ ...each, dialogs: Boolean(reply), reply }))))(
    '$what (muestra cuadros: $dialogs): primero los datos, y con el código se hace una vez',
    async ({ effect, expected, input: prepare, name, reply }) => {
      const input = await prepare();

      confirmBy('chat');

      const before = await effect();

      await connect(reply, era);

      const shown = await askByChat(name, input);

      expect(shown.pregunta).toMatch(/^¿|^Ya hay/);
      expect(shown.datos).not.toEqual([]);
      expect(shown.comando).toMatch(/^arcli /);
      expect(shown).toMatchObject({ avisos: expect.any(Array), notas: expect.any(Array), resumen: expect.any(Array) });
      expect(writing()).toEqual([]);
      expect(await effect()).toEqual(before);

      const { data, isError } = await ask(name, withCode(input, shown.codigoConfirmacion));

      expect(isError, JSON.stringify(data)).toBe(false);
      expect(await effect()).toEqual(expected);
      expect(writing()).toHaveLength(1);

      expect(await ask(name, withCode(input, shown.codigoConfirmacion))).toMatchObject(REFUSED);
      expect(await effect()).toEqual(expected);
      expect(writing()).toHaveLength(1);
      expectNothingShown();
    },
  );

  it('trae lo mismo que el cuadro', async () => {
    confirmBy('chat');
    await connect(YES, era);

    const shown = await askByChat('emitir_comprobante', EMIT);

    confirmBy('dialogo');
    await ask('emitir_comprobante', EMIT);

    const lines = [
      shown.pregunta,
      ...(shown.resumen as string[]),
      '',
      ...(shown.datos as Data[]).map(({ dato, valor }) => `${String(dato)}: ${String(valor)}`),
    ];

    expect(shownForms()).toMatchObject([{ message: lines.join('\n') }]);
    expect(shown).toMatchObject({
      comando: 'arcli fc --consumidor-final --concepto servicios --monto 1000 --testing',
      emitido: 'no',
      entorno: 'testing',
    });
  });

  it('el mismo código dos veces a la vez: emite uno', async () => {
    confirmBy('chat');
    await connect(undefined, era);

    const code = await emitByChat();
    const answers = await Promise.all([emitWith(code), emitWith(code)]);

    expect(answers.filter(({ isError }) => isError)).toMatchObject([REFUSED]);
    expect(answers.filter(({ data }) => data.emitido === 'si')).toHaveLength(1);
    expect(authorized()).toEqual([NEXT]);
  });

  it('dos códigos de la misma venta: con el segundo no emite, y hay que decir si es otra', async () => {
    confirmBy('chat');
    await connect(undefined, era);

    const [first, second] = [await emitByChat(), await emitByChat()];

    expect(first).not.toBe(second);
    expect((await Promise.all([emitWith(first), emitWith(second)])).map(({ data }) => data.emitido).sort()).toEqual([
      'no',
      'si',
    ]);
    expect(authorized()).toEqual([NEXT]);

    const again = await askByChat('emitir_comprobante', EMIT);

    expect(again.pregunta).toMatch(/^¿Es otra venta\?/);
    expect(again.mensaje).toContain('«¿Es otra venta?»');
  });

  it('un código inventado no hace nada, y el que vale sigue sirviendo', async () => {
    confirmBy('chat');
    await connect(undefined, era);

    const code = await emitByChat();

    expect(await emitWith('00000000-0000-4000-8000-000000000000')).toMatchObject(REFUSED);
    expect(await emitWith('sí')).toMatchObject(REFUSED);
    expect(authorized()).toEqual([]);
    expect((await emitWith(code)).data).toMatchObject({ emitido: 'si' });
  });

  it('vence a los 10 minutos', async () => {
    confirmBy('chat');
    await connect(undefined, era);

    const onTime = await emitByChat();

    vi.setSystemTime(Date.now() + 9 * MINUTE);

    const late = await emitByChat({ ...EMIT, comprobante: { ...SALE, montoTotal: 2000 } });

    expect((await emitWith(onTime)).data).toMatchObject({ emitido: 'si' });
    vi.setSystemTime(Date.now() + 10 * MINUTE + 1);
    expect(await emitWith(late, { ...EMIT, comprobante: { ...SALE, montoTotal: 2000 } })).toMatchObject(REFUSED);
    expect(totals()).toEqual(['1000']);
  });

  it.each([
    ['con otro importe', 'emitir_comprobante', { ...EMIT, comprobante: { ...SALE, montoTotal: 9000 } }],
    ['en producción', 'emitir_comprobante', { ...EMIT, entorno: 'produccion' }],
    ['para programarla', 'emitir_comprobante', { ...EMIT, programar: '20/11/2026' }],
    ['en otra herramienta', 'agregar_cliente', CLIENT],
  ])('%s, el código no vale y queda usado', async (_what, name, input) => {
    confirmBy('chat');
    await connect(undefined, era);

    const code = await emitByChat();
    const { data } = await ask(name, withCode(input, code));

    expect(data).toMatchObject({ motivo: 'cambio' });
    expect(data).not.toHaveProperty('codigoConfirmacion');
    expect(await emitWith(code)).toMatchObject(REFUSED);
    expect(writing()).toEqual([]);
  });

  it('con otro CUIT tampoco', async () => {
    // Sin un punto de venta distinto: lo único que cambia es quién factura.
    await addOtherIssuer();
    writeFileSync(
      join(location().dataDirectory, 'config.json'),
      JSON.stringify({ ...savedConfig(), mcp: { confirmacion: 'chat' } }),
    );
    await connect(undefined, era);

    const shown = await askByChat('emitir_comprobante', EMIT);

    expect((shown.datos as Data[])[0]).toMatchObject({ dato: 'Emisor' });
    expect((await emitWith(shown.codigoConfirmacion, { ...EMIT, emisor: OTHER_CUIT })).data).toMatchObject({
      emitido: 'no',
      motivo: 'cambio',
    });
    expect(writing()).toEqual([]);
  });

  it('si algo cambió después de mostrarlo, no se hace y se empieza de nuevo', async () => {
    confirmBy('chat');
    await connect(undefined, era);

    const code = await emitByChat();

    writeConfig({ puntoVentaPorDefecto: 9 });

    const { data } = await emitWith(code);

    expect(data).toMatchObject({ emitido: 'no', motivo: 'cambio' });
    expect(data).not.toHaveProperty('comando');
    expect(authorized()).toEqual([]);
    expect((await emitWith(await emitByChat())).data).toMatchObject({ emitido: 'si', puntoVenta: 9 });
  });

  it.each(['dialogo', 'comando'])('si se pasa a `%s` antes del sí, el código no vale', async (mode) => {
    confirmBy('chat');
    await connect(YES, era);

    const code = await emitByChat();

    confirmBy(mode);
    expect(await emitWith(code)).toMatchObject(REFUSED);
    expect(authorized()).toEqual([]);
    expectNothingShown();
  });

  it('al abrir `arcli mcp` de nuevo no vale ninguno', async () => {
    confirmBy('chat');

    const first = await connect(undefined, era);
    const code = await emitByChat();

    await first.close();
    await connect(undefined, era);

    expect(await emitWith(code)).toMatchObject(REFUSED);
    expect(authorized()).toEqual([]);
  });
});

it('el código del chat no sirve como respuesta de un cuadro', async () => {
  confirmBy('chat');
  await connect(YES);

  const code = await emitByChat();

  for (const mode of ['chat', 'dialogo']) {
    confirmBy(mode);
    expect(
      (await rawCall('emitir_comprobante', EMIT, { inputResponses: { confirmacion: YES() }, requestState: code })).text,
    ).toContain('no existe');
  }

  expect(authorized()).toEqual([]);
});

describe.each(ERAS)('con el comando (%s)', (era) => {
  it.each(CASES)('$what: no hace nada, y el comando hace lo que se mostró', async (each) => {
    const input = await each.input();

    confirmBy('comando');

    const before = await each.effect();

    await connect(YES, era);

    const { data, isError } = await ask(each.name, { ...input });

    expect(isError, JSON.stringify(data)).toBe(false);
    expect(data).toMatchObject({ motivo: 'por-comando', pregunta: expect.any(String) });
    expect(data.datos).not.toEqual([]);
    expect(data).not.toHaveProperty('codigoConfirmacion');
    // Ni repitiéndolo, ni con un código.
    await ask(each.name, { ...input });
    expect(await ask(each.name, withCode(input, 'x'))).toMatchObject(REFUSED);
    expect(writing()).toEqual([]);
    expect(await each.effect()).toEqual(before);
    expectNothingShown();

    await run(...argsOf(data.comando), ...(each.yes ? [each.yes] : []), '--json');
    expect(await each.effect()).toEqual(each.expected);
  });
});

describe.each(ERAS)('con el diálogo (%s)', (era) => {
  it.each(CASES)('$what: pregunta en el cuadro, y un código no lo saltea', async (each) => {
    const input = await each.input();

    confirmBy('dialogo');

    const before = await each.effect();

    await connect(YES, era);
    expect(await ask(each.name, withCode(input, 'x'))).toMatchObject(REFUSED);
    expectNothingShown();
    expect(await each.effect()).toEqual(before);

    await ask(each.name, { ...input });
    expect(shownForms()).toHaveLength(1);
    expect(await each.effect()).toEqual(each.expected);
  });

  it.each([undefined, {}, { confirmacion: 'CHAT!' }, { confirmacion: null }, { confirmacion: ['chat'] }])(
    'es lo que va si la config dice %j',
    async (mcp) => {
      writeConfig({ mcp });
      await connect(YES, era);

      expect((await ask('emitir_comprobante', EMIT)).data).toMatchObject({ emitido: 'si' });
      expect(shownForms()).toHaveLength(1);
    },
  );
});

it('con el config.json roto va el diálogo, aunque diga `chat`', async () => {
  writeFileSync(join(location().dataDirectory, 'config.json'), '{ "mcp": { "confirmacion": "chat" }, ');
  await connect(YES);

  // Sin el código del chat: lo que sigue falla por la config, no por la forma de confirmar.
  expect((await ask('emitir_comprobante', withCode(EMIT, 'x'))).data.error).toMatch(/no confirma por chat/);
  expect((await ask('emitir_comprobante', EMIT)).data).not.toHaveProperty('codigoConfirmacion');
  expect(emissions()).toEqual([]);
});

describe('la IA no puede cambiar cómo se confirma', () => {
  it.each(['dialogo', 'chat', 'comando'])('con `%s`', async (mode) => {
    confirmBy(mode);
    await connect(YES);

    const before = savedConfig();

    for (const clave of ['mcp.confirmacion', 'mcp']) {
      for (const valor of ['dialogo', 'chat', 'comando']) {
        expect(await ask('cambiar_configuracion', { clave, valor })).toMatchObject(REFUSED);
        expect(await ask('cambiar_configuracion', { clave, codigoConfirmacion: 'x', valor })).toMatchObject(REFUSED);
      }
    }

    expect(ranCommands()).toEqual([]);
    expect(savedConfig()).toEqual(before);
  });
});

describe('una venta que puede ser la misma que otra', () => {
  it('por chat, pide que conteste si es otra', async () => {
    await run(...FC, '--emitir', '--json');
    confirmBy('chat');
    await connect(undefined);

    const shown = await askByChat('emitir_comprobante', EMIT);

    expect(shown.pregunta).toMatch(/^¿Es otra venta\?/);
    expect(shown.mensaje).toMatch(/«¿Es otra venta\?».*un sí a secas no alcanza/);
    expect((await emitWith(shown.codigoConfirmacion)).data).toMatchObject({ emitido: 'si', numero: NEXT + 1 });
  });

  it('una igual programada, lo mismo', async () => {
    await programada(FC);
    confirmBy('chat');
    await connect(undefined);

    expect((await askByChat('emitir_comprobante', { ...EMIT, programar: '20/11/2026' })).mensaje).toContain(
      '«¿Es otra venta?»',
    );
  });

  it('una común no lo pregunta', async () => {
    confirmBy('chat');
    await connect(undefined);

    expect((await askByChat('emitir_comprobante', EMIT)).mensaje).not.toContain('otra venta');
  });

  it.each(['chat', 'comando'])('un pendiente en duda, con `%s`: el comando de cada respuesta', async (mode) => {
    const { id } = await doubtful(FC);
    const short = id.slice(0, 8);

    confirmBy(mode);
    await connect(undefined);

    const { data } = await ask('reintentar_pendiente', { entorno: 'testing', id });

    expect(data).toMatchObject({
      comando: `arcli pendientes reintentar ${short} --es-otra-venta --testing`,
      emitido: 'no-se-sabe',
    });
    expect(data.mensaje).toContain(`\`arcli pendientes descartar ${short} --testing\``);
    expect(data.mensaje).toContain('«¿Es otra venta?»');
    expect(authorized()).toEqual([]);
  });
});

describe('lo que le llega a la IA', () => {
  it.each(['chat', 'comando'])('con `%s`, un número de cuenta va tapado', async (mode) => {
    writeConfig({ condicionVenta: `CBU ${CBU}` });
    confirmBy(mode);
    await connect(undefined);

    const { data, text } = await ask('cambiar_configuracion', { clave: 'condicionVenta', valor: 'contado' });

    expect(text).not.toContain(CBU);
    expect(data.datos).toEqual([expect.objectContaining({ antes: 'CBU (cuenta oculta)', valor: 'Contado' })]);
  });

  it('una barra en un ítem no se toma por una ruta', async () => {
    confirmBy('chat');
    await connect(undefined);

    const comprobante = {
      concepto: 'productos',
      items: [{ cantidad: 1, descripcion: 'Remera / algodón', precioUnitario: 1000 }],
      tipoDocumento: 'consumidor-final',
    };

    expect(JSON.stringify(await askByChat('emitir_comprobante', { ...EMIT, comprobante }))).toContain(
      'Remera / algodón',
    );
  });

  it.each(['chat', 'comando'])('con `%s`, un ítem que se llama "Aviso" no se toma por un aviso', async (mode) => {
    await run('items', 'agregar', 'Aviso', '--precio', '1000');
    confirmBy(mode);
    await connect(undefined);

    const { data } = await ask('cambiar_precios', { porcentaje: 10, sentido: 'aumentar' });

    expect(data).toMatchObject({ avisos: [], datos: [{ antes: '$ 1.000', dato: 'Aviso', valor: '$ 1.100' }] });
  });

  it('los avisos van aparte', async () => {
    confirmBy('chat');
    await connect(undefined);

    const comprobante = {
      ...SALE,
      descripcion: 'No va',
      items: [{ cantidad: 1, descripcion: 'Remera', precioUnitario: 1000 }],
      montoTotal: undefined,
    };
    const shown = await askByChat('emitir_comprobante', { ...EMIT, comprobante });

    expect(shown.avisos).not.toEqual([]);
    expect((shown.datos as Data[]).map(({ dato }) => dato)).not.toContain('Aviso');
  });
});
