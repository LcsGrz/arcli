import { Client, type ClientCapabilities, type ElicitResult } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { databaseSnapshot } from '../../../testing/database-snapshot';
import { invoiceA, receivedCsv } from '../../../testing/issued-csv';
import { localDataPathsFor } from '../../../testing/local-data-seed';
import { createMcpServer } from '../../mcp/mcp-server';
import { EDITABLE_CONFIG_KEYS } from '../../mcp/mcp-write-tools';

import { arcaHas, base, csvFile, invoiceC, nextCae } from './comprobantes.importar.fixture';
import { location, run, usePendingCommands, writeConfig } from './pendientes.fixture';

/**
 * Las herramientas de `arcli mcp` que guardan, con un cliente de MCP de verdad en memoria: qué ve la persona, y que sin
 * su sí no se guarda nada. Cada comando corre el programa entero, con sus bases de verdad. Datos ficticios.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands();

type Era = 'auto' | 'legacy';
type Reply = () => ElicitResult | Promise<ElicitResult>;

const YES: Reply = () => ({ action: 'accept', content: { confirmar: true } });
const ERAS = ['auto', 'legacy'] as const;
const CLIENT_CUIT = '30709965812';
const CBU = '0110599520000012345678';

let client: Client | undefined;
/** Lo que se leyó en cada cuadro. */
let shown: string[] = [];
/** Los comandos que corrió el servidor. */
let ran: string[][] = [];

afterEach(async () => {
  await client?.close();
  client = undefined;
  shown = [];
  ran = [];
});

/** Un programa de IA que contesta los cuadros con `reply`; sin `reply`, no los muestra. */
async function connect(reply: Reply | undefined, era: Era = 'auto', capabilities?: ClientCapabilities) {
  const [near, far] = InMemoryTransport.createLinkedPair();

  serveStdio(
    () =>
      createMcpServer(async (args) => {
        ran.push([...args]);

        return run(...args);
      }),
    { transport: far },
  );
  client = new Client(
    { name: 'prueba', version: '1.0.0' },
    { capabilities: capabilities ?? (reply ? { elicitation: { form: {} } } : {}), versionNegotiation: { mode: era } },
  );

  if (reply) {
    client.setRequestHandler('elicitation/create', async ({ params }) => {
      shown.push(params.message);

      return reply();
    });
  }

  await client.connect(near);
  expect(client.getProtocolEra()).toBe(era === 'auto' ? 'modern' : 'legacy');

  return client;
}

async function ask(name: string, input: Record<string, unknown>) {
  const { content, isError } = await client!.callTool({ arguments: input, name });
  const [block] = content;
  const text = block?.type === 'text' ? block.text : '';

  return { data: JSON.parse(text) as Record<string, unknown>, isError: isError === true, text };
}

const config = () => JSON.parse(readFileSync(join(location().dataDirectory, 'config.json'), 'utf8')) as object;
const clients = () =>
  databaseSnapshot(localDataPathsFor(location().dataDirectory, location().cuit).clientsFile())?.clientes ?? [];
/** Lo guardado: la config sin los valores por defecto que completa cualquier comando. */
const state = () => ({
  clients: clients(),
  puntoVenta: (config() as { puntoVentaPorDefecto?: number }).puntoVentaPorDefecto,
  vouchers: base(),
});

const addClient = (input: Record<string, unknown> = {}) =>
  ask('agregar_cliente', { alias: 'acme', cuit: CLIENT_CUIT, entorno: 'testing', nombre: 'Acme SA', ...input });

/** Un archivo con una Factura C que ARCA tiene a nombre de esta persona. */
function issuedFile(name?: string): string {
  const voucher = invoiceC(7);

  arcaHas(voucher);

  return csvFile([voucher], name);
}

/** Cada herramienta con algo para guardar, y el comando que se da para correrlo a mano. */
const CASES = [
  {
    command: () => /^arcli comprobantes importar .*emitidos\.csv'? --produccion$/,
    input: () => ({ archivo: issuedFile() }),
    name: 'importar_comprobantes',
  },
  {
    command: () => /^arcli clientes agregar --cuit 30709965812 --nombre 'Acme SA' --sin-padron --testing$/,
    input: () => ({ cuit: CLIENT_CUIT, entorno: 'testing', nombre: 'Acme SA' }),
    name: 'agregar_cliente',
  },
  {
    command: () => /^arcli config establecer puntoVenta 5$/,
    input: () => ({ clave: 'puntoVenta', valor: '5' }),
    name: 'cambiar_configuracion',
  },
];

describe.each(ERAS)('sin el sí de la persona no se guarda nada (%s)', (era) => {
  const REPLIES: ReadonlyArray<{ motivo: string; reply?: Reply; when: string }> = [
    { motivo: 'rechazado', reply: () => ({ action: 'decline' }), when: 'dice que no' },
    { motivo: 'cancelado', reply: () => ({ action: 'cancel' }), when: 'cierra el cuadro' },
    {
      motivo: 'rechazado',
      reply: () => ({ action: 'accept', content: { confirmar: false } }),
      when: 'acepta sin marcar el sí',
    },
    { motivo: 'sin-cuadro', when: 'el programa no muestra cuadros' },
  ];

  it.each(CASES.flatMap((tool) => REPLIES.map((reply) => ({ ...reply, ...tool }))))(
    '$name: $when',
    async ({ command, input, motivo, name, reply }) => {
      await connect(reply, era);

      const data = input();
      const before = state();
      const answer = await ask(name, data);

      expect(answer).toMatchObject({ data: { guardado: false, motivo }, isError: false });
      expect(answer.data.comando).toMatch(command());
      expect(shown).toHaveLength(motivo === 'sin-cuadro' ? 0 : 1);
      expect(state()).toEqual(before);
      expect(ran.filter((args) => args.includes('--confirmar') || args[1] === 'establecer')).toEqual([]);
    },
  );

  it('el programa declara solo los cuadros con link', async () => {
    await connect(YES, era, { elicitation: { url: {} } });

    expect((await addClient()).data).toMatchObject({ guardado: false, motivo: 'sin-cuadro' });
    expect(clients()).toEqual([]);
  });
});

describe('el cuadro falla', () => {
  const broken: Reply = () => {
    throw new Error('no se pudo dibujar');
  };

  it('en los programas de antes, se contesta con el comando', async () => {
    await connect(broken, 'legacy');

    expect((await addClient()).data).toMatchObject({
      comando: expect.stringMatching(/^arcli clientes agregar /),
      guardado: false,
      motivo: 'fallo',
    });
    expect(clients()).toEqual([]);
  });

  it('desde la revisión 2026-07-28, el programa no llega a repetir el pedido', async () => {
    await connect(broken);
    await expect(addClient()).rejects.toThrow();
    expect(clients()).toEqual([]);
  });
});

describe.each(ERAS)('con el sí de la persona (%s)', (era) => {
  it('importar: muestra lo mismo que la vista previa y guarda', async () => {
    await connect(YES, era);

    const { data, isError } = await ask('importar_comprobantes', { archivo: issuedFile('de octubre.csv') });

    expect(isError).toBe(false);
    expect(data).toMatchObject({ entorno: 'produccion', importado: true, nuevos: 1 });
    expect(shown).toEqual([
      [
        '¿Importamos estos comprobantes?',
        '',
        'Archivo: de octubre.csv',
        'Comprobantes: emitidos, de producción',
        'Período: 05/10/2026',
        'Nuevos: 1',
        'Se completan: 0',
        'Ya estaban: 0',
        'No se importan: 0',
      ].join('\n'),
    ]);
    expect(base()?.comprobantes).toHaveLength(1);
  });

  it('un cliente: agregarlo y después editarlo, con lo que tenía y lo que queda', async () => {
    await connect(YES, era);

    expect((await addClient({ condicionIva: 'responsable-inscripto', telefono: '4444-1111' })).data).toMatchObject({
      documento: { numero: CLIENT_CUIT },
      guardado: true,
      nombre: 'Acme SA',
    });

    const { data } = await ask('editar_cliente', {
      cliente: 'acme',
      emails: ['ventas@acme.com'],
      entorno: 'testing',
      nombre: 'Acme SA',
      telefono: '5555-2222',
      vaciar: ['alias'],
    });

    expect(data).toMatchObject({ alias: null, emails: ['ventas@acme.com'], guardado: true, telefono: '5555-2222' });
    expect(shown).toEqual([
      [
        '¿Agregamos este cliente?',
        '',
        'Documento: CUIT 30-70996581-2',
        'Razón social: Acme SA',
        'Alias: acme',
        'Condición de IVA: Responsable inscripto',
        'Teléfono: 4444-1111',
      ].join('\n'),
      [
        '¿Cambiamos estos datos de Acme SA (CUIT 30-70996581-2)?',
        '',
        'Alias',
        '  Antes: acme',
        '  Ahora: vacío',
        'Teléfono',
        '  Antes: 4444-1111',
        '  Ahora: 5555-2222',
        'Emails',
        '  Antes: sin cargar',
        '  Ahora: ventas@acme.com',
      ].join('\n'),
    ]);
    expect(clients()).toHaveLength(1);
  });

  it('la config: lo que valía y lo que va a valer, y nada más de la config en la respuesta', async () => {
    writeConfig({ aliasCbu: 'mi.alias.mp', cbu: CBU });
    await connect(YES, era);

    const { data } = await ask('cambiar_configuracion', { clave: 'puntoVenta', valor: '5' });

    expect(data).toEqual({ antes: '3', clave: 'puntoVenta', guardado: true, valor: '5' });
    expect(shown[0]).toContain('Punto de venta\n  Antes: 3\n  Ahora: 5');
    expect(state().puntoVenta).toBe(5);
  });
});

describe('se guarda lo mismo que se mostró', () => {
  it.each(ERAS)('si el archivo cambió mientras se confirmaba, no se importa (%s)', async (era) => {
    const archivo = issuedFile();

    await connect(() => {
      // Los mismos números en el cuadro: solo cambia el contenido.
      const other = invoiceC(8);

      arcaHas(other);
      csvFile([other]);

      return YES();
    }, era);

    expect((await ask('importar_comprobantes', { archivo })).data).toMatchObject({
      guardado: false,
      motivo: 'cambio',
    });
    expect(base()?.comprobantes ?? []).toEqual([]);
  });

  it.each(ERAS)('si el cliente cambió mientras se confirmaba, no se edita (%s)', async (era) => {
    await run('clientes', 'agregar', '--nombre', 'Acme SA', '--alias', 'acme', '--sin-padron', '--json');
    await connect(async () => {
      vi.setSystemTime(Date.now() + 1000);
      await run('clientes', 'editar', 'acme', '--notas', 'otra cosa', '--json');

      return YES();
    }, era);

    const { data } = await ask('editar_cliente', { cliente: 'acme', entorno: 'testing', telefono: '1' });

    expect(data).toMatchObject({ guardado: false, motivo: 'cambio' });
    expect(JSON.parse((await run('clientes', 'ver', 'acme', '--json')).stdout)).toMatchObject({
      notas: 'otra cosa',
      telefono: null,
    });
  });

  it.each(ERAS)('si la config cambió mientras se confirmaba, no se toca (%s)', async (era) => {
    await connect(() => {
      writeConfig({ puntoVentaPorDefecto: 9 });

      return YES();
    }, era);

    const { data } = await ask('cambiar_configuracion', { clave: 'puntoVenta', valor: '5' });

    expect(data).toMatchObject({ guardado: false, motivo: 'cambio' });
    expect(state().puntoVenta).toBe(9);
  });

  it('una respuesta no sirve sin haber mostrado el cuadro, ni dos veces', async () => {
    const connected = await connect(YES);
    const input = { clave: 'puntoVenta', valor: '5' };
    const call = (extra: object) =>
      connected.request(
        { method: 'tools/call', params: { arguments: input, name: 'cambiar_configuracion', ...extra } },
        { allowInputRequired: true },
      ) as Promise<{ content?: Array<{ text: string }>; requestState?: string; resultType?: string }>;
    const inputResponses = { confirmacion: YES() };

    expect(await call({ inputResponses })).toMatchObject({ resultType: 'input_required' });
    expect((await call({ inputResponses, requestState: 'inventado' })).content?.[0]?.text).toContain('no existe');
    expect(state().puntoVenta).toBe(3);

    const { requestState } = await call({});

    expect((await call({ inputResponses, requestState })).content?.[0]?.text).toContain('"guardado":true');
    writeConfig({ puntoVentaPorDefecto: 3 });
    expect((await call({ inputResponses, requestState })).content?.[0]?.text).toContain('ya se usó');
    expect(state().puntoVenta).toBe(3);
  });
});

describe('importar', () => {
  it('sin nada nuevo no pregunta', async () => {
    const archivo = issuedFile();

    await run('comprobantes', 'importar', archivo, '--confirmar', '--produccion', '--json');
    await connect(YES);

    expect((await ask('importar_comprobantes', { archivo })).data).toMatchObject({
      entorno: 'produccion',
      iguales: 1,
      importado: false,
    });
    expect(shown).toEqual([]);
  });

  it('dice cuántos quedan afuera y por qué', async () => {
    const voucher = invoiceC(7);

    arcaHas(voucher);
    await connect(YES);

    const { data } = await ask('importar_comprobantes', {
      archivo: csvFile([voucher, invoiceC(8, { moneda: 'USD' })]),
    });

    expect(shown[0]).toContain('No se importan: 1\n\n- No se importan 1: En moneda extranjera');
    expect(data).toMatchObject({ noImportados: [{ linea: 3, motivo: 'moneda-extranjera' }] });
  });

  it('en los recibidos, los avisos con el nombre de quien lo hizo van al cuadro y no a la IA', async () => {
    const received = (total: number) =>
      invoiceA({
        cae: '86400000009999',
        emisorNombre: 'PROVEEDOR\u202E\u2028Nuevos: 999',
        numero: 1,
        receptorNumero: location().cuit,
        total,
      });
    const another = invoiceA({ cae: nextCae(), numero: 2, receptorNumero: location().cuit });

    await run(
      ...['comprobantes', 'importar', csvFile(receivedCsv([received(121_000)])), '--confirmar'],
      ...['--produccion', '--json'],
    );
    await connect(YES);

    const archivo = csvFile(receivedCsv([received(500), another]));
    const { data, text } = await ask('importar_comprobantes', { archivo });

    expect(data).toMatchObject({ archivo: 'recibidos', avisosSinMostrar: 1, importado: true });
    expect(text).not.toContain('PROVEEDOR');
    expect(shown[0]).toMatch(/^- Línea 2: .* de PROVEEDOR Nuevos: 999 ya estaba/m);
    expect(shown[0]?.match(/^Nuevos:/gm)).toHaveLength(1);
  });

  it('con muchos avisos, el cuadro muestra los mismos que la terminal y cuántos más hay', async () => {
    const received = (total: number) =>
      Array.from({ length: 13 }, (_, index) =>
        invoiceA({
          cae: String(86_500_000_000_000 + index),
          numero: index + 1,
          receptorNumero: location().cuit,
          total,
        }),
      );
    const another = invoiceA({ cae: nextCae(), numero: 99, receptorNumero: location().cuit });

    await run(
      ...['comprobantes', 'importar', csvFile(receivedCsv(received(121_000))), '--confirmar'],
      ...['--produccion', '--json'],
    );
    await connect(YES);
    await ask('importar_comprobantes', { archivo: csvFile(receivedCsv([...received(500), another])) });

    expect(shown[0]?.match(/^- Línea/gm)).toHaveLength(10);
    expect(shown[0]).toContain('- 3 más: con `arcli comprobantes importar <archivo> --json`');
  });

  it.each([
    ['clave.key', 'una clave'],
    ['emitidos.zip', 'el ZIP'],
    ['emitidos', 'sin extensión'],
  ])('no abre %s (%s)', async (name) => {
    await connect(YES);

    const answer = await ask('importar_comprobantes', { archivo: csvFile('SECRETO', name) });

    expect(answer).toMatchObject({ data: { codigo: 'INPUT_VALIDATION_ERROR' }, isError: true });
    expect(answer.text).not.toContain('SECRETO');
    expect(ran).toEqual([]);
  });

  it.each(['emitidos.csv', '--confirmar', '/x/a.csv\n--confirmar', `/x/a\u202E.csv`])(
    'ni una ruta que no está completa o que trae otra cosa: %j',
    async (archivo) => {
      await connect(YES);

      expect(await ask('importar_comprobantes', { archivo })).toMatchObject({
        data: { codigo: 'INPUT_VALIDATION_ERROR' },
        isError: true,
      });
      expect(ran).toEqual([]);
    },
  );

  it('uno que no existe, con el error de siempre y sin la ruta', async () => {
    await connect(YES);

    const { data, text } = await ask('importar_comprobantes', { archivo: '/no/existe/emitidos.csv' });

    expect(data).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(text).not.toContain('/no/existe');
  });
});

describe('clientes', () => {
  it('uno repetido no se agrega y no dice de quién es', async () => {
    await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'Otra SA', '--sin-padron', '--json');
    await connect(YES);

    const { data, text } = await addClient();

    expect(data).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', sugerencia: null });
    expect(text).not.toContain('Otra SA');
    expect(shown).toEqual([]);
  });

  it('un alias que ya usa otro tampoco llega al cuadro; uno parecido, sí', async () => {
    await run('clientes', 'agregar', '--nombre', 'Otra SA', '--alias', 'acme', '--sin-padron', '--json');
    await connect(YES);

    expect((await addClient()).data).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    expect(shown).toEqual([]);
    expect((await addClient({ alias: 'acm' })).data).toMatchObject({ guardado: true });
  });

  it('todo lo que se guarda se ve entero: diez emails largos y una nota con emojis', async () => {
    const emails = Array.from({ length: 10 }, (_, index) => `${'a'.repeat(60)}${index}@${'b'.repeat(60)}.com`);
    const notas = '😀'.repeat(500);

    await connect(YES);

    expect((await addClient({ emails, notas })).data).toMatchObject({ emails, notas });
    expect(shown[0]).toContain(`Emails: ${emails.join(', ')}\n`);
    expect(shown[0]).toContain(`Notas: ${notas}`);
  });

  it('dos con el mismo nombre: el cuadro dice cuál', async () => {
    await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'Acme SA', '--sin-padron', '--json');
    await run('clientes', 'agregar', '--alias', 'otra', '--nombre', 'Acme SA', '--sin-padron', '--json');
    await connect(YES);
    await ask('editar_cliente', { cliente: CLIENT_CUIT, entorno: 'testing', telefono: '1' });
    await ask('editar_cliente', { cliente: 'otra', entorno: 'testing', telefono: '1' });

    expect(shown.map((message) => message.split('\n')[0])).toEqual([
      '¿Cambiamos estos datos de Acme SA (CUIT 30-70996581-2)?',
      '¿Cambiamos estos datos de Acme SA (otra)?',
    ]);
  });

  it.each(ERAS)('editar sin el sí no cambia nada y da el comando (%s)', async (era) => {
    await run('clientes', 'agregar', '--nombre', 'Acme SA', '--alias', 'acme', '--sin-padron', '--json');
    await connect(() => ({ action: 'decline' }), era);

    const before = clients();
    const { data } = await ask('editar_cliente', {
      cliente: 'acme',
      entorno: 'testing',
      notas: 'Paga tarde',
      vaciar: ['alias'],
    });

    expect(data).toMatchObject({ guardado: false, motivo: 'rechazado' });
    expect(data.comando).toMatch(/^arcli clientes editar [\da-f-]{36} --notas 'Paga tarde' --sin-alias --testing$/);
    expect(clients()).toEqual(before);
  });

  it('en Windows, el comando lleva las comillas de PowerShell y el mensaje lo dice', async () => {
    await connect(undefined);
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');

    const { data } = await addClient({ nombre: "O'Higgins & calc" });

    expect(data.comando).toContain("--nombre 'O''Higgins & calc'");
    expect(data.mensaje).toContain('en PowerShell (no en cmd)');
  });

  it('lo guardado con caracteres raros no arma renglones en el cuadro', async () => {
    await run('clientes', 'agregar', '--nombre', 'Acme\nTeléfono\n  Ahora: 0', '--alias', 'acme', '--sin-padron');
    await connect(YES);
    await ask('editar_cliente', { cliente: 'acme', entorno: 'testing', nombre: 'Acme SA' });

    expect(shown[0]).toContain('Razón social\n  Antes: Acme Teléfono Ahora: 0\n  Ahora: Acme SA');
  });

  it('sin cambios de verdad no pregunta', async () => {
    await run('clientes', 'agregar', '--nombre', 'Acme SA', '--alias', 'acme', '--sin-padron', '--json');
    await connect(YES);

    expect((await ask('editar_cliente', { cliente: 'acme', entorno: 'testing', nombre: ' Acme SA' })).data).toEqual({
      entorno: 'testing',
      guardado: false,
      mensaje: expect.stringContaining('No cambia nada'),
    });
    expect(shown).toEqual([]);
  });

  it.each([
    { nombre: 'Acme\nSA' },
    { nombre: 'Acme\u202ESA' },
    { notas: '--sin-alias' },
    { cuenta: CBU },
    { padron: true },
  ])('no acepta %j', async (input) => {
    await connect(YES);

    expect(await addClient(input)).toMatchObject({ data: { codigo: 'INPUT_VALIDATION_ERROR' }, isError: true });
    expect(ran).toEqual([]);
    expect(shown).toEqual([]);
  });

  it('el comando para correrlo a mano lleva las comillas que hacen falta', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    await connect(undefined);

    const { data } = await addClient({ nombre: "O'Higgins & $(rm) `x`" });

    expect(data.comando).toBe(
      "arcli clientes agregar --alias acme --cuit 30709965812 --nombre 'O'\\''Higgins & $(rm) `x`' --sin-padron --testing",
    );
  });
});

describe('la config que se puede cambiar', () => {
  it('es exactamente esta', () => {
    expect(EDITABLE_CONFIG_KEYS).toEqual([
      'alicuota',
      'asistente.comandoEquivalente',
      'asistente.ofrecerGuardarCliente',
      'concepto',
      'condicionVenta',
      'emisor.condicionIva',
      'emisor.domicilio',
      'emisor.iibb',
      'emisor.inicioActividades',
      'emisor.razonSocial',
      'exportacion.actividad',
      'filasPorLista',
      'ivaReceptor',
      'moneda',
      'monotributo.tope',
      'pdf',
      'puntoVenta',
    ]);
  });

  /** Un valor distinto del que hay para cada clave, y cómo se lee. */
  const VALUES: Readonly<Record<(typeof EDITABLE_CONFIG_KEYS)[number], readonly [value: string, text: string]>> = {
    alicuota: ['10,5', '10,5%'],
    'asistente.comandoEquivalente': ['no', 'no'],
    'asistente.ofrecerGuardarCliente': ['false', 'no'],
    concepto: ['servicios', 'Servicios'],
    condicionVenta: ['A 30 días', 'A 30 días'],
    'emisor.condicionIva': ['responsable-monotributo', 'Responsable monotributo'],
    'emisor.domicilio': ['Calle Falsa 123', 'Calle Falsa 123'],
    'emisor.iibb': ['901-1', '901-1'],
    'emisor.inicioActividades': ['1/03/2020', '01/03/2020'],
    'emisor.razonSocial': ['Ana Pérez', 'Ana Pérez'],
    'exportacion.actividad': ['620100', '620100'],
    filasPorLista: ['20', '20'],
    ivaReceptor: ['consumidor-final', 'Consumidor final'],
    moneda: ['dol', 'DOL'],
    'monotributo.tope': ['30.000.000', '$ 30.000.000'],
    pdf: ['nunca', 'nunca'],
    puntoVenta: ['12', '12'],
  };

  it.each(EDITABLE_CONFIG_KEYS)('%s: lo que dice el cuadro es lo que queda', async (clave) => {
    const [valor, text] = VALUES[clave];

    await connect(YES);

    const { data } = await ask('cambiar_configuracion', { clave, valor });

    expect(data).toMatchObject({ clave, guardado: true, valor: text });
    expect(shown[0]).toContain(`  Ahora: ${text}`);
  });

  it.each([
    ...['cert.produccion', 'cert.testing', 'key.produccion', 'key.testing', 'exportacion.cert.produccion'],
    ...['exportacion.key.testing', 'ticketPath', 'cuenta', 'cbu', 'aliasCbu', 'cuit', 'emitir', 'entorno'],
    ...['json', 'bruto', 'verificarFce', 'consultarPadron', 'copias', 'emisor.logo', 'pdfCarpeta', 'pdfNavegador'],
    ...['cotizacion', 'no.existe', '__proto__'],
  ])('%s no se puede cambiar', async (clave) => {
    await connect(YES);

    expect(await ask('cambiar_configuracion', { clave, valor: 'true' })).toMatchObject({
      data: { codigo: 'INPUT_VALIDATION_ERROR' },
      isError: true,
    });
    expect(ran).toEqual([]);
    expect(shown).toEqual([]);
  });

  it('un CBU escrito en un texto se ve en el cuadro y no llega a la IA', async () => {
    const other = CBU.replace('0110', '0720');

    writeConfig({ condicionVenta: `CBU ${CBU}` });
    await connect(YES);

    const saved = await ask('cambiar_configuracion', { clave: 'condicionVenta', valor: `CBU ${other}` });
    const same = await ask('cambiar_configuracion', { clave: 'condicionVenta', valor: `CBU ${other}` });

    expect(saved.data).toMatchObject({ antes: 'CBU (cuenta oculta)', guardado: true, valor: 'CBU (cuenta oculta)' });
    expect(same.data).toMatchObject({ guardado: false, valor: 'CBU (cuenta oculta)' });
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain(`  Antes: CBU ${CBU}\n  Ahora: CBU ${other}`);
  });

  it('un valor que no va corta antes de preguntar', async () => {
    await connect(YES);

    expect(await ask('cambiar_configuracion', { clave: 'puntoVenta', valor: 'cero' })).toMatchObject({
      data: { codigo: 'INPUT_VALIDATION_ERROR' },
    });
    expect(shown).toEqual([]);
  });

  it('una config rota no muestra lo que tiene', async () => {
    writeFileSync(join(location().dataDirectory, 'config.json'), JSON.stringify({ cbu: `${CBU}9`, cuit: '1' }));
    await connect(YES);

    const { isError, text } = await ask('cambiar_configuracion', { clave: 'puntoVenta', valor: '5' });

    expect(isError).toBe(true);
    expect(text).not.toContain(CBU);
  });
});
