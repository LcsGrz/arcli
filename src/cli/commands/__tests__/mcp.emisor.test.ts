import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { createCertificate } from '../../../testing/arca-server';
import { nameTokensByCertificate, receivedVouchers } from '../../../testing/arca-tokens';
import { withOwnIssuer } from '../../config-service';

import {
  ask,
  connect,
  ERAS,
  onRun,
  ranCommands,
  rawCall,
  shownHeads,
  shownMessages,
  tools,
  useMcpClient,
  YES,
} from './mcp.fixture';
import { arca, location, run } from './pendientes.fixture';
import { errorOf } from './pending-unsent.fixture';
import { cutSale, useRepeatedSales } from './repeated-sale.fixture';

/**
 * Elegir con qué CUIT trabaja cada pedido de `arcli mcp`, sin cambiar el que está en uso. Cada CUIT tiene su certificado y su
 * punto de venta, y se mira lo que recibió ARCA (falso). Todos los datos son ficticios.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

const ANA = '20111111112';
const ESTUDIO = '20333333334';
const LABEL = 'estudio (20-33333333-4)';
const SALE = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };

useRepeatedSales();
useMcpClient();

const rootConfig = () => readFileSync(join(location().dataDirectory, 'config.json'), 'utf8');

/** `estudio`, con otro certificado y el punto de venta 7. Sigue en uso `ana`, con el 3. */
async function twoIssuers(): Promise<void> {
  const { cert, key } = createCertificate();
  const file = (name: string) => join(location().dataDirectory, name);

  await run('emisores', 'agregar', ESTUDIO, '--alias', 'estudio');
  await run('emisores', 'alias', ANA, 'ana');
  writeFileSync(file('estudio.pem'), cert);
  writeFileSync(file('estudio.key.pem'), key);
  writeFileSync(
    join(location().dataDirectory, 'datos', ESTUDIO, 'config.json'),
    JSON.stringify({
      cert: { testing: file('estudio.pem') },
      consultarPadron: false,
      cuit: ESTUDIO,
      key: { testing: file('estudio.key.pem') },
      puntoVentaPorDefecto: 7,
    }),
  );

  nameTokensByCertificate(arca(), { ana: arca().cert, estudio: cert });
}

/** Lo que recibió ARCA de cada comprobante. */
const received = () => receivedVouchers(arca());

const FROM_ANA = { certificate: 'ana', cuit: ANA, pointOfSale: '3' };
const FROM_ESTUDIO = { certificate: 'estudio', cuit: ESTUDIO, pointOfSale: '7' };

const emit = (montoTotal: number, emisor?: string) =>
  ask('emitir_comprobante', {
    comprobante: { ...SALE, montoTotal },
    entorno: 'testing',
    tipo: 'fc',
    ...(emisor === undefined ? {} : { emisor }),
  });

const isAbout = (message: string | undefined, total: string) => message?.includes(`Importe total: $ ${total}`);

/** Contesta que sí al cuadro de `total` recién cuando se llama a `release`; a los demás, enseguida. */
function heldAt(total: string) {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));

  return {
    release: () => release(),
    reply: async () => {
      if (isAbout(shownMessages().at(-1), total)) {
        await released;
      }

      return YES();
    },
    // Con la máquina cargada, el primer cuadro tarda más que el segundo que se espera por defecto.
    shown: () =>
      vi.waitFor(() => expect(shownMessages().some((message) => isAbout(message, total))).toBe(true), {
        timeout: 15_000,
      }),
  };
}

describe.each(ERAS)('dos pedidos a la vez con distinto CUIT (%s)', (era) => {
  it.each([
    { first: 'estudio', second: 'ana' },
    { first: undefined, second: 'estudio' },
    { first: 'estudio', second: undefined },
  ])('uno en el cuadro ($first) no traba ni cambia al otro ($second)', async ({ first, second }) => {
    await twoIssuers();

    const held = heldAt('1.000');
    const who = (emisor: string | undefined) => (emisor === 'estudio' ? FROM_ESTUDIO : FROM_ANA);

    await connect(held.reply, era);

    const waiting = emit(1000, first);

    await held.shown();
    expect((await emit(2000, second)).data).toMatchObject({ emisor: { cuit: who(second).cuit }, emitido: 'si' });
    expect(received()).toEqual([{ ...who(second), total: '2000' }]);
    held.release();
    expect((await waiting).data).toMatchObject({ emisor: { cuit: who(first).cuit }, emitido: 'si' });
    expect(received()).toEqual([
      { ...who(second), total: '2000' },
      { ...who(first), total: '1000' },
    ]);
  });

  it('muchos juntos, cada uno con el suyo: el cuadro, ARCA y la respuesta', async () => {
    await twoIssuers();
    await connect(YES, era);

    const asked = [1000, 2000, 3000, 4000, 5000, 6000].map((total, index) => ({
      emisor: [undefined, 'estudio', '20-33333333-4', 'ana'][index % 4],
      total,
    }));
    const expected = asked.map(({ emisor, total }) => ({
      ...(emisor === undefined || emisor === 'ana' ? FROM_ANA : FROM_ESTUDIO),
      total: String(total),
    }));
    const answers = await Promise.all(asked.map(({ emisor, total }) => emit(total, emisor)));

    expect(answers.map(({ data }) => data)).toMatchObject(
      expected.map(({ cuit, total }) => ({
        emisor: { cuit },
        emitido: 'si',
        solicitud: { ImpTotal: Number(total) },
      })),
    );
    expect(received().toSorted((one, other) => Number(one.total) - Number(other.total))).toEqual(expected);

    for (const [index, { cuit }] of expected.entries()) {
      const message = shownMessages().find((each) => isAbout(each, `${index + 1}.000`));

      const label = cuit === ESTUDIO ? LABEL : 'ana (20-11111111-2)';

      expect(message).toContain(`Emisor: ${label}`);
      // En la pregunta, que es lo que siempre se ve.
      expect(message?.startsWith(`¿Emitimos en testing con ${label} la factura C por $ `)).toBe(true);
    }
  });
});

it('sin `emisor`, no hereda el de otro pedido', async () => {
  await twoIssuers();
  await connect(YES);

  const { data } = await withOwnIssuer(ESTUDIO, () => emit(1000));

  expect(data).toMatchObject({ emisor: { cuit: ANA }, emitido: 'si' });
  expect(await withOwnIssuer(ESTUDIO, () => ask('emisores', { entorno: 'testing' }))).toMatchObject({
    data: {
      emisores: [
        { cuit: ANA, enUso: true },
        { cuit: ESTUDIO, enUso: false },
      ],
    },
  });
});

describe('un sí vale para el CUIT del cuadro', () => {
  it.each(ERAS)('si mientras tanto cambia el que está en uso, sale con el que se vio (%s)', async (era) => {
    await twoIssuers();
    await connect(async () => {
      await run('emisores', 'usar', 'estudio');

      return YES();
    }, era);

    expect((await emit(1000)).data).toMatchObject({ emisor: { cuit: ANA }, emitido: 'si' });
    expect(received()).toEqual([{ ...FROM_ANA, total: '1000' }]);
  });

  const input = (emisor?: string) => ({ comprobante: SALE, emisor, entorno: 'testing', tipo: 'fc' });
  const yes = { inputResponses: { confirmacion: { action: 'accept', content: { confirmar: true } } } };

  const change = (emisor?: string) => ({ clave: 'puntoVenta', emisor, valor: '5' });

  it.each(
    [
      { data: input, name: 'emitir_comprobante', undone: { emitido: 'no' } },
      { data: change, name: 'cambiar_configuracion', undone: { guardado: false } },
    ].flatMap((tool) => [
      { ...tool, repeated: 'ana', shown: 'estudio' },
      { ...tool, repeated: undefined, shown: 'estudio' },
      { ...tool, repeated: 'estudio', shown: undefined },
    ]),
  )('$name: contestado para $shown no vale para $repeated', async ({ data, name, repeated, shown, undone }) => {
    await twoIssuers();
    // El mismo punto de venta: lo único distinto es el CUIT.
    await run('config', 'establecer', 'puntoVenta', '3', '--emisor', 'estudio');
    await connect(YES);

    const { requestState } = await rawCall(name, data(shown));
    const { text } = await rawCall(name, data(repeated), { ...yes, requestState });

    expect(JSON.parse(text)).toMatchObject({ ...undone, motivo: 'cambio' });
    expect(received()).toEqual([]);
    expect(ranCommands().filter((args) => args[1] === 'establecer')).toEqual([]);
  });

  it('si dice que no en un pedido con otro, el comando es el del cuadro', async () => {
    await twoIssuers();
    await connect(YES);

    const { requestState } = await rawCall('emitir_comprobante', input('estudio'));
    const { text } = await rawCall('emitir_comprobante', input('ana'), {
      inputResponses: { confirmacion: { action: 'decline' } },
      requestState,
    });

    expect(JSON.parse(text)).toMatchObject({
      comando: expect.stringMatching(new RegExp(`^arcli fc --emisor ${ESTUDIO} `)) as string,
      motivo: 'rechazado',
    });
  });

  it('con uno solo, si justo antes de emitir se agrega y se usa otro, sale con el confirmado', async () => {
    await connect(YES);
    onRun(async (args) => {
      if (args.includes('--emitir')) {
        await twoIssuers();
        await run('emisores', 'usar', 'estudio');
      }
    });

    expect((await emit(1000)).data).toMatchObject({ emitido: 'si' });
    expect(received()).toMatchObject([{ cuit: ANA, pointOfSale: '3', total: '1000' }]);
  });

  it('con uno solo, si se cambia en la última consulta antes de emitir, no emite', async () => {
    await connect(YES);
    onRun(() => {
      // La última consulta de la segunda mirada.
      if (ranCommands().filter(([name]) => name === 'comprobantes').length === 2) {
        const path = join(location().dataDirectory, 'config.json');

        writeFileSync(path, JSON.stringify({ ...(JSON.parse(rootConfig()) as object), cuit: ESTUDIO }));
      }
    });

    expect((await emit(1000)).data).toMatchObject({ emitido: 'no' });
    expect(received()).toEqual([]);
  });

  it('si el alias pasó a ser de otro CUIT, tampoco', async () => {
    await twoIssuers();
    await run('config', 'establecer', 'puntoVenta', '3', '--emisor', 'estudio');
    await connect(YES);

    const { requestState } = await rawCall('emitir_comprobante', input('estudio'));

    await run('emisores', 'alias', ESTUDIO, 'otro');
    await run('emisores', 'alias', ANA, 'estudio');

    const { text } = await rawCall('emitir_comprobante', input('estudio'), { ...yes, requestState });

    expect(JSON.parse(text)).toMatchObject({ emitido: 'no', motivo: 'cambio' });
    expect(received()).toEqual([]);
  });
});

describe('cada herramienta trabaja con el CUIT pedido', () => {
  it('clientes e ítems', async () => {
    await twoIssuers();
    await connect(YES);

    const item = { descripcion: 'Remera', precio: 100 };
    const client = { alias: 'acme', cuit: '30709965812', entorno: 'testing', nombre: 'Acme SA' };

    expect((await ask('agregar_item', { ...item, emisor: 'estudio' })).data).toMatchObject({ guardado: true });
    expect((await ask('agregar_cliente', { ...client, emisor: ESTUDIO })).data).toMatchObject({ guardado: true });
    expect(shownMessages()).toHaveLength(2);
    shownMessages().forEach((message) => expect(message).toContain(`Emisor: ${LABEL}`));
    // Claude Code no llega a esa fila: también está en el segundo renglón.
    expect(shownHeads().map(([, second]) => second?.startsWith(`Con ${LABEL} · `))).toEqual([true, true]);

    const items = async (emisor?: string) => (await ask('items', { emisor, entorno: 'testing' })).data.items;
    const edit = (emisor?: string) =>
      ask('editar_cliente', { cliente: 'acme', emisor, entorno: 'testing', telefono: '1144445555' });

    expect(await items('estudio')).toMatchObject([item]);
    expect(await items('ana')).toEqual([]);
    expect(await items()).toEqual([]);
    expect((await edit()).data).toMatchObject({ codigo: 'CLIENT_NOT_FOUND' });
    expect((await edit('estudio')).data).toMatchObject({ guardado: true });
  });

  it('comprobantes y pendientes', async () => {
    await twoIssuers();
    await cutSale(['fc', '-m', '1000', '--cs', '--cfinal'], { arrives: false });
    await connect(YES);
    await emit(2000, 'estudio');

    const list = async (name: string, emisor?: string) => (await ask(name, { emisor, entorno: 'testing' })).data;

    expect(await list('comprobantes', 'estudio')).toMatchObject({
      comprobantes: [{ total: 2000 }],
      cuit: Number(ESTUDIO),
    });
    expect(await list('comprobantes')).toMatchObject({ comprobantes: [], cuit: Number(ANA) });
    expect(await list('pendientes', 'estudio')).toMatchObject({ pendientes: [] });

    const { pendientes } = (await list('pendientes', 'ana')) as { pendientes: Array<{ id: string }> };
    const [pending] = pendientes;

    expect(pendientes).toHaveLength(1);

    const retry = (emisor?: string) => ask('reintentar_pendiente', { emisor, entorno: 'testing', id: pending?.id });

    // El de un CUIT no se sigue con otro.
    expect((await retry('estudio')).data).not.toMatchObject({ emitido: 'si' });
    expect((await retry('ana')).data).toMatchObject({ emisor: { cuit: ANA }, emitido: 'si' });
  });

  it('el comando para la terminal lleva su --emisor', async () => {
    await twoIssuers();
    await connect(undefined);

    expect((await emit(1000, 'estudio')).data.comando).toMatch(new RegExp(`^arcli fc --emisor ${ESTUDIO} `));
    expect((await emit(1000)).data.comando).toMatch(new RegExp(`^arcli fc --emisor ${ANA} `));

    const { data } = await ask('previsualizar_comprobante', {
      comprobante: { ...SALE, montoTotal: 1000 },
      emisor: 'estudio',
      entorno: 'testing',
      tipo: 'fc',
    });

    expect(data).toMatchObject({
      comando: expect.stringMatching(new RegExp(`^arcli fc --emisor ${ESTUDIO} `)),
      datos: expect.arrayContaining([{ dato: 'Importe total', valor: '$ 1.000' }]),
      emisor: { cuit: ESTUDIO },
    });
  });
});

it.each(
  ERAS.flatMap((era) => [
    { emisor: 'estudio', era, left: ANA },
    { emisor: undefined, era, left: ESTUDIO },
  ]),
)(
  'si la lista de CUIT desaparece con el cuadro abierto, no emite con el que quedó (emisor $emisor, $era)',
  async ({ emisor, era, left }) => {
    await twoIssuers();

    // Como al volver a una copia de antes de separar la config, con todo para emitir.
    const file = join(location().dataDirectory, 'datos', left, 'config.json');

    await connect(() => {
      writeFileSync(join(location().dataDirectory, 'config.json'), readFileSync(file));

      return YES();
    }, era);

    const { data, isError } = await emit(1000, emisor);

    expect(shownMessages()).toHaveLength(1);
    expect(isError, JSON.stringify(data)).toBe(true);
    expect(data).not.toHaveProperty('cae');
    expect(received()).toEqual([]);
    expect(ranCommands().filter((args) => args.includes('--emitir'))).toEqual([]);
  },
);

it('si no se sabe si salió, dice con cuál seguirlo, y la lista de pendientes también', async () => {
  await twoIssuers();
  await connect(YES);

  const cut = () =>
    arca().respond((operation) =>
      ['FECAESolicitar', 'FECompConsultar'].includes(operation) ? { corta: () => undefined } : undefined,
    );

  cut();

  const { data } = await emit(1000, 'estudio');

  expect(data).toMatchObject({
    emisor: { alias: 'estudio', cuit: ESTUDIO },
    emitido: 'no-se-sabe',
    mensaje: expect.stringContaining(`En ese pedido, \`emisor\` es ${ESTUDIO}.`) as string,
    pendiente: expect.any(String) as string,
  });
  expect((await ask('pendientes', { emisor: 'estudio', entorno: 'testing' })).data).toMatchObject({
    emisor: { cuit: ESTUDIO },
    pendientes: [{ id: data.pendiente }],
  });
  expect(
    (await ask('reintentar_pendiente', { emisor: 'estudio', entorno: 'testing', id: data.pendiente })).data,
  ).toMatchObject({
    emisor: { cuit: ESTUDIO },
    emitido: 'no-se-sabe',
    mensaje: expect.stringContaining(`\`emisor\` es ${ESTUDIO}.`) as string,
  });
});

it('lo que vale para todos los CUIT no nombra uno en el cuadro', async () => {
  await twoIssuers();
  await connect(YES);

  const change = (clave: string, valor: string) => ask('cambiar_configuracion', { clave, emisor: 'estudio', valor });

  expect((await change('filasPorLista', '20')).data).toMatchObject({ guardado: true });
  expect((await change('asistente.comandoEquivalente', 'false')).data).toMatchObject({ guardado: true });
  expect((await change('puntoVenta', '8')).data).toMatchObject({ guardado: true });
  expect(shownMessages().map((message) => message.includes('Emisor:'))).toEqual([false, false, true]);
  expect(shownHeads().map(([, second]) => second?.startsWith('Con '))).toEqual([false, false, true]);
});

describe('la lista de CUIT', () => {
  const issuers = async () => (await ask('emisores', { entorno: 'testing' })).data.emisores;

  it('dice el alias, el CUIT, la razón social y con cuál se trabaja; nada más', async () => {
    await twoIssuers();
    await run('config', 'establecer', 'emisor.razonSocial', 'ESTUDIO SRL', '--emisor', 'estudio');
    await connect(YES);

    const { text } = await ask('emisores', { entorno: 'testing' });

    expect(JSON.parse(text)).toEqual({
      emisores: expect.arrayContaining([
        { alias: 'ana', cuit: ANA, enUso: true, razonSocial: null },
        { alias: 'estudio', cuit: ESTUDIO, enUso: false, razonSocial: 'ESTUDIO SRL' },
      ]) as unknown,
      entorno: 'testing',
    });
    expect(text).not.toMatch(/pem|key|config\.json/);

    // Lo abierto sigue con el suyo: `enUso` es el que se usa sin indicar `emisor`.
    await run('emisores', 'usar', 'estudio');
    expect(await issuers()).toMatchObject(
      expect.arrayContaining([expect.objectContaining({ cuit: ANA, enUso: true })]) as object,
    );
  });
});

describe('el campo `emisor`', () => {
  it.each(['30709965812', 'nadie', '', '--emisor', null, 20333333334])(
    '%j no es uno de los configurados: es un error y no corre nada',
    async (emisor) => {
      await twoIssuers();
      await connect(YES);

      const { data, isError } = await ask('emitir_comprobante', {
        comprobante: SALE,
        emisor,
        entorno: 'testing',
        tipo: 'fc',
      });

      expect(isError).toBe(true);
      expect(data).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
      expect(ranCommands()).toEqual([]);
    },
  );

  it('el error dice cuáles hay', async () => {
    await twoIssuers();
    await connect(YES);

    expect((await emit(1000, '30709965812')).data).toMatchObject({
      error: 'No tenés configurado el emisor "30709965812".',
      sugerencia: expect.stringMatching(
        /^Revisá `emisor`: es quien factura, no el cliente\. Los configurados son .*estudio \(20-33333333-4\)/,
      ) as string,
    });
  });

  it('está en todas las herramientas salvo la lista, y ninguna cambia los CUIT', async () => {
    await twoIssuers();

    const before = rootConfig();

    await connect(YES);

    const listed = await tools();

    expect(listed.filter(({ fields }) => !fields.includes('emisor')).map(({ name }) => name)).toEqual(['emisores']);
    expect(listed.find(({ name }) => name === 'emisores')?.readOnly).toBe(true);
    await emit(1000, 'estudio');
    expect(rootConfig()).toBe(before);
    expect((await ask('cambiar_configuracion', { clave: 'emisorEnUso', valor: ESTUDIO })).isError).toBe(true);
    expect(rootConfig()).toBe(before);
    expect(ranCommands().filter(([name]) => name === 'emisores')).toEqual([]);
  });

  it('con un solo CUIT no está, ni la lista', async () => {
    await connect(YES);

    const listed = await tools();

    expect(listed.map(({ name }) => name)).not.toContain('emisores');
    expect(listed.flatMap(({ fields }) => fields)).not.toContain('emisor');
    expect((await emit(1000)).data).not.toHaveProperty('emisor');
    expect((await emit(2000, ANA)).data).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(shownMessages()).toHaveLength(1);
    expect(shownMessages()[0]).not.toContain('Emisor:');
  });
});

it('un comando que falla dice el error de su CUIT', async () => {
  await twoIssuers();
  await run('config', 'establecer', 'puntoVenta', '9', '--emisor', 'estudio');

  const { codigo } = errorOf(await run('consultar', 'fc', '99', '--emisor', 'estudio', '--testing', '--json'));

  await connect(YES);
  expect(
    (await ask('consultar_comprobante', { emisor: 'estudio', entorno: 'testing', numero: 99, tipo: 'fc' })).data,
  ).toMatchObject({
    codigo,
  });
});
