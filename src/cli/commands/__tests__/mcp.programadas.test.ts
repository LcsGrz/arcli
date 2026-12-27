import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { askInWindow } from '../../../services/process/ask-in-window';
import { installedArcli } from '../../../services/process/installed-arcli';
import { openTaskSystem } from '../../../services/process/task-system';
import { readTag } from '../../../testing/arca-soap';
import { createFakeTaskSystem, type FakeTaskSystem } from '../../../testing/fake-task-system';
import { type PendingRow, readPendingRows } from '../../../testing/pending-database';
import type { ConfirmedTool } from '../../mcp/mcp-tool';
import { MCP_TOOLS } from '../../mcp/mcp-tools';

import {
  ACCEPT,
  ask,
  CLAUDE_CODE,
  connect,
  ERAS,
  onRun,
  ranCommands,
  rawCall,
  type Reply,
  shownForms,
  shownHeads,
  shownMessages,
  useMcpClient,
  YES,
} from './mcp.fixture';
import { location, queue, rows, run, writeConfig } from './pendientes.fixture';
import { arcaLedger, emissions, unconfirmed, useRetryCommand } from './pendientes.reintentar.fixture';
import { addOtherIssuer, correr, FE, lista, on, OTHER_CUIT, programada } from './programadas.fixture';

/**
 * Programar desde un programa de IA, con un cliente de MCP de verdad en memoria, una base de verdad y el ARCA falso. Lo que
 * no puede pasar: que se mande algo, que se guarde sin el sí de la persona, o que la respuesta parezca de una emitida. Hoy es
 * el miércoles 18/11/2026. La tarea del sistema está en memoria: no se instala nada. Datos ficticios.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: vi.fn() }));
vi.mock('../../../services/process/ask-in-window', () => ({ askInWindow: vi.fn() }));
vi.mock('../../../services/process/task-system', () => ({ openTaskSystem: vi.fn() }));

const ARCLI = { cliPath: '/opt/arcli/dist/cli/index.js', nodePath: '/opt/node' };

useRetryCommand();
useMcpClient();

let system: FakeTaskSystem;

beforeEach(() => {
  system = createFakeTaskSystem();
  Object.values(ARCLI).forEach((path) => system.programs.add(path));
  vi.mocked(openTaskSystem).mockReturnValue(system);
  vi.mocked(installedArcli).mockReturnValue(ARCLI);
  vi.mocked(askInWindow).mockReset().mockResolvedValue('sin-ventana');
});

const NO: Reply = () => ({ action: 'decline' });
const SALE = { concepto: 'servicios', montoTotal: 1000, tipoDocumento: 'consumidor-final' };
/** La misma, con el comando. */
const SALE_ARGS = ['fc', '-m', '1000', '--cs', '--cfinal'];
const PERIOD = { servicioDesde: '01/01/2027', servicioHasta: '31/01/2027', vencimientoPago: '10/02/2027' };

const schedule = (input: object = {}, comprobante: object = SALE) =>
  ask('emitir_comprobante', { comprobante, entorno: 'testing', programar: '20/11/2026', tipo: 'fc', ...input });
const monthly = (input: object = {}, comprobante: object = { ...SALE, ...PERIOD }) =>
  schedule({ programar: '31/01/2027', repetir: 'mensual', ...input }, comprobante);
const list = (input: object = {}) => ask('programadas', { entorno: 'testing', ...input });
const cancel = (id: string, input: object = {}) => ask('cancelar_programada', { entorno: 'testing', id, ...input });
/** Los comandos que guardan, emiten o tocan la tarea. */
const writing = () => ranCommands().filter((args) => /--emitir|--confirmar|correr|activar/.test(args.join(' ')));

/** Una fila sin lo que es distinto en cada una: su id, el de la serie y cuándo se creó. */
function comparable({ contexto, ...row }: PendingRow) {
  const programada = contexto?.programada;
  const serie = programada?.serie && { ...programada.serie, id: '' };

  return { ...row, contexto: { ...contexto, programada: { ...programada, serie } }, creado_el: '', id: '' };
}

/** Que se guardó igual que con el comando y los mismos datos. */
async function expectSameAsCommand(comprobante: object, date: string, ...more: readonly string[]) {
  const file = join(location().dataDirectory, 'comprobante.json');

  writeFileSync(file, JSON.stringify(comprobante));
  await programada(['fc', `--cargar=${file}`], date, ...more);

  const [byTool, byCommand, ...others] = rows();

  expect(others).toEqual([]);
  expect(comparable(byTool!)).toEqual(comparable(byCommand!));
}

describe.each(ERAS)('programar desde la IA (%s)', (era) => {
  it('una: el cuadro dice que no se emite ahora, y la respuesta también', async () => {
    await connect(YES, era);

    const { data, isError } = await schedule();
    const [row] = rows();

    expect(isError).toBe(false);
    expect(emissions()).toEqual([]);
    expect(shownForms()).toEqual([
      {
        accept: 'Sí, programarla',
        message: [
          '¿Programamos en testing la factura C por $ 1.000 para el 20/11/2026?',
          'Para Consumidor final · no sale solo: hay que activarlo · punto de venta 3 · Servicios',
          'Fecha 20/11/2026 · período 20/11/2026 al 20/11/2026 · vence 20/11/2026',
          '',
          'Ahora: no se emite nada',
          'Sale el: 20/11/2026',
          'Entorno: testing. Es de prueba, sin validez fiscal',
          'Comprobante: Factura C',
          'Concepto: Servicios',
          'Punto de venta: 3',
          'Fecha del comprobante: 20/11/2026',
          'Receptor: Consumidor final',
          'Moneda: Pesos argentinos (ARS)',
          'Importe neto: $ 1.000',
          'Importe total: $ 1.000',
          'Servicio desde: 20/11/2026',
          'Servicio hasta: 20/11/2026',
          'Vencimiento del pago: 20/11/2026',
          '',
          '- Ese día no se te vuelve a preguntar.',
          '- No sale solo: corré `arcli programadas correr` ese día o, a más tardar, el 23/11/2026. Para que salga solo: `arcli programadas activar`.',
        ].join('\n'),
      },
    ]);
    expect(data).toMatchObject({
      comando: 'arcli programadas activar',
      emitido: 'no',
      entorno: 'testing',
      id: row!.id,
      programada: 'si',
      programadaPara: '2026-11-20',
      repetir: null,
      salenSolas: false,
      total: 1000,
    });
    expect(data.mensaje).toMatch(/^Quedó programado para el 20\/11\/2026: todavía no está emitido.*No lo emitas/);
    expect(data).not.toHaveProperty('cae');
    await expectSameAsCommand(SALE, '20/11/2026');
  });

  it.each([
    [
      'con nombre',
      { ivaReceptor: 'responsable-inscripto', numeroDocumento: Number(OTHER_CUIT), tipoDocumento: 'cuit' },
      'PRUEBA SA (CUIT 30-70996581-2)',
    ],
    [
      'sin nombre',
      { ivaReceptor: 'consumidor-final', numeroDocumento: 12_345_678, tipoDocumento: 'dni' },
      'DNI 12.345.678',
    ],
  ])('lo más importante va arriba, con un receptor %s', async (_name, receiver, shown) => {
    await connect(YES);
    await schedule({}, { concepto: 'servicios', montoTotal: 1000, ...receiver });

    expect(shownHeads()[0]).toEqual([
      '¿Programamos en testing la factura C por $ 1.000 para el 20/11/2026?',
      `Para ${shown} · no sale solo: hay que activarlo · punto de venta 3 · Servicios`,
      expect.stringMatching(/^Fecha 20\/11\/2026 · /),
    ]);
  });

  it('todos los meses: las fechas, el período y el vencimiento de las que siguen', async () => {
    await connect(YES, era);

    const { data } = await monthly();
    const [{ accept, message } = { accept: '', message: '' }] = shownForms();

    expect(accept).toBe('Sí, programarla todos los meses');
    expect(shownHeads()[0]).toEqual([
      '¿Programamos en testing la factura C por $ 1.000 para todos los meses, desde el 31/01/2027?',
      'Para Consumidor final · no sale solo: hay que activarlo · punto de venta 3 · Servicios',
      'Todos los meses desde el 31/01/2027, hasta que lo canceles · período 01/01/2027 al 31/01/2027 · vence 10/02/2027',
    ]);
    expect(message).toContain(
      [
        'Ahora: no se emite nada',
        'Sale el: 31/01/2027',
        'Se repite: todos los meses, igual salvo las fechas, hasta que lo canceles',
        'Después: 28/02/2027, período 01/02/2027 al 28/02/2027, vence el 10/03/2027',
        'Después: 31/03/2027, período 01/03/2027 al 31/03/2027, vence el 10/04/2027',
        'Después: 30/04/2027, período 01/04/2027 al 30/04/2027, vence el 10/05/2027',
        'Entorno: ',
      ].join('\n'),
    );
    expect(message).toContain('- Ningún mes se te vuelve a preguntar.');
    expect(message).toMatch(/- El mes que salga el último día del mes no tiene margen/);
    expect(data).toMatchObject({
      emitido: 'no',
      programada: 'si',
      programadaPara: '2027-01-31',
      proximas: [
        {
          fecha: '2027-02-28',
          servicioDesde: '2027-02-01',
          servicioHasta: '2027-02-28',
          vencimientoPago: '2027-03-10',
        },
        { fecha: '2027-03-31' },
        { fecha: '2027-04-30' },
      ],
      repetir: 'mensual',
    });
    expect(data.mensaje).toMatch(/se repite todos los meses.*`cancelar_programada`/i);
    expect(emissions()).toEqual([]);
    await expectSameAsCommand({ ...SALE, ...PERIOD }, '31/1/2027', '--repetir', 'mensual');
  });

  it.each<{ motivo: string; reply?: Reply; when: string }>([
    { motivo: 'rechazado', reply: NO, when: 'dice que no' },
    { motivo: 'cancelado', reply: () => ({ action: 'cancel' }), when: 'cierra el cuadro' },
    {
      motivo: 'rechazado',
      reply: () => ({ action: 'accept', content: { confirmar: false } }),
      when: 'acepta sin marcar el sí',
    },
    { motivo: 'sin-cuadro', when: 'el programa no muestra cuadros' },
  ])('si $when no guarda nada, aunque la config emita sin preguntar', async ({ motivo, reply }) => {
    await run('config', 'establecer', 'emitir', 'true');
    await connect(reply, era);

    const { data } = await monthly();

    expect(data).toMatchObject({
      comando:
        'arcli fc --consumidor-final --concepto servicios --monto 1000 --servicio-desde 01/01/2027 --servicio-hasta 31/01/2027 --vencimiento 10/02/2027 --testing --programar 31/01/2027 --repetir mensual',
      emitido: 'no',
      motivo,
      programada: 'no',
    });
    expect(writing()).toEqual([]);
    expect(rows()).toEqual([]);
    expect(emissions()).toEqual([]);
  });

  it('dos pedidos iguales a la vez, los dos confirmados: queda uno', async () => {
    await connect(YES, era);

    const answers = await Promise.all([schedule(), schedule()]);

    expect(answers.map(({ data }) => data.programada).sort()).toEqual(['no', 'si']);
    expect(answers.find(({ data }) => data.programada === 'no')?.data).toMatchObject({
      emitido: 'no',
      motivo: 'cambio',
    });
    expect(rows()).toHaveLength(1);
  });

  it('dos a la vez con distinto CUIT no se mezclan', async () => {
    await addOtherIssuer({ puntoVentaPorDefecto: 7 });
    await connect(YES, era);

    const [own, other] = await Promise.all([
      schedule({}, { ...SALE, montoTotal: 1000 }),
      monthly({ emisor: 'estudio' }, { ...SALE, montoTotal: 2000 }),
    ]);

    expect(own.data).toMatchObject({ emisor: { cuit: location().cuit }, puntoVenta: 3, repetir: null, total: 1000 });
    expect(other.data).toMatchObject({ emisor: { cuit: OTHER_CUIT }, puntoVenta: 7, repetir: 'mensual', total: 2000 });
    expect(shownMessages().find((message) => message.includes('$ 2.000'))).toMatch(
      /^¿Programamos en testing con estudio \(30-70996581-2\) la factura C por \$ 2\.000 para todos los meses, desde el 31\/01\/2027\?\n[^]*\nEmisor: estudio \(30-70996581-2\)\n/,
    );
    expect(rows().map(({ punto_venta: pointOfSale }) => pointOfSale)).toEqual([3]);
    expect(
      readPendingRows({ ...location(), cuit: OTHER_CUIT }).map(({ punto_venta: pointOfSale }) => pointOfSale),
    ).toEqual([7]);
  });
});

describe('se guarda lo que se mostró', () => {
  it.each([
    ['el punto de venta', () => writeConfig({ puntoVentaPorDefecto: 9 })],
    ['que salgan solas', () => run('programadas', 'activar', '--confirmar')],
  ])('si entre el cuadro y el sí cambia %s, no guarda', async (_what, change) => {
    await connect(async () => {
      await change();

      return YES();
    });

    const { data } = await schedule();

    expect(data).toMatchObject({ emitido: 'no', motivo: 'cambio', programada: 'no' });
    expect(data).not.toHaveProperty('comando');
    expect(rows()).toEqual([]);
  });

  it('un recibo: "programarlo"', async () => {
    await connect(NO);
    await schedule({ tipo: 'rc' });

    expect(shownForms()).toMatchObject([
      {
        accept: 'Sí, programarlo',
        message: expect.stringMatching(/^¿Programamos en testing el recibo C por \$ 1\.000 para el 20\/11\/2026\?\n/),
      },
    ]);
  });

  it('si la config cambia cuando ya se está guardando, queda lo confirmado', async () => {
    writeConfig({ conceptoPorDefecto: 'servicios' });
    await connect(YES);
    onRun((args) => {
      if (args.includes('--emitir')) {
        writeConfig({ conceptoPorDefecto: 'productos', puntoVentaPorDefecto: 9 });
      }
    });

    expect((await schedule({}, { montoTotal: 1000, tipoDocumento: 'consumidor-final' })).data).toMatchObject({
      programada: 'si',
      puntoVenta: 3,
    });
    expect(rows()[0]?.entrada).toMatchObject({ concepto: 'servicios', puntoVenta: 3 });
  });

  it('una fecha relativa queda escrita: si pasa el día mientras tanto, no es otra', async () => {
    await connect(() => {
      on(19);

      return YES();
    });

    const { data } = await schedule({ programar: '+5' });

    expect(shownMessages()[0]).toContain('Sale el: 23/11/2026');
    expect(data).toMatchObject({ motivo: 'cambio', programada: 'no' });
    expect(rows()).toEqual([]);
  });

  it('las fechas relativas del servicio se cuentan desde el día en que sale', async () => {
    const relative = { ...SALE, servicioDesde: 'mes-actual', servicioHasta: 'mes-actual', vencimientoPago: '+10' };

    await connect(YES);
    await monthly({}, relative);

    expect(shownMessages()[0]).toContain(
      'Servicio desde: 01/01/2027\nServicio hasta: 31/01/2027\nVencimiento del pago: 10/02/2027',
    );
    await expectSameAsCommand(relative, '31/1/2027', '--repetir', 'mensual');
  });

  it('un ítem guardado va con el precio de ese día, como con el comando, y el cuadro lo dice', async () => {
    await run('items', 'agregar', 'Remera', '--alias', 'remera', '--precio', '150');
    await connect(YES);

    const sale = {
      concepto: 'productos',
      items: [{ cantidad: 2, item: 'remera' }],
      tipoDocumento: 'consumidor-final',
    };
    const { data } = await schedule({}, sale);

    expect(shownMessages()[0]).toContain('Ítem 1: Remera, 2 x $ 150 = $ 300');
    expect(shownMessages()[0]).toMatch(/- El precio de los ítems guardados es el de ese día: el total puede cambiar\./);
    expect(data).toMatchObject({ preciosDelDia: true, programada: 'si', total: 300 });
    await expectSameAsCommand(sale, '20/11/2026');
  });

  it.each([
    [
      'una',
      schedule,
      {},
      '¿Programamos en testing la factura C por $ 300 para el 20/11/2026?',
      'Fecha 20/11/2026 · con el precio de ese día',
    ],
    [
      'todos los meses',
      monthly,
      {},
      '¿Programamos en testing la factura C por $ 300 para todos los meses, desde el 31/01/2027?',
      'Todos los meses desde el 31/01/2027, hasta que lo canceles · con el precio de cada mes',
    ],
    [
      'todos los meses, en dólares',
      monthly,
      { codigoMoneda: 'DOL' },
      '¿Programamos en testing la factura C por 300 USD para todos los meses, desde el 31/01/2027?',
      'Todos los meses desde el 31/01/2027, hasta que lo canceles · con el precio y la cotización oficial de cada mes',
    ],
  ])(
    'con ítems guardados, los tres renglones dicen con qué precio sale: %s',
    async (_name, program, extra, ...lines) => {
      const [question, third] = lines;
      const currency = 'codigoMoneda' in extra ? ['--moneda', 'USD'] : [];

      arcaLedger().quote({ 20261117: 1450, 20261118: 1455 });
      await run('items', 'agregar', 'Remera', '--alias', 'remera', '--precio', '150', ...currency);
      await connect(NO);
      await program(
        {},
        {
          ...extra,
          concepto: 'productos',
          items: [{ cantidad: 2, item: 'remera' }],
          tipoDocumento: 'consumidor-final',
        },
      );

      expect(shownHeads()[0]).toEqual([
        question,
        'Para Consumidor final · no sale solo: hay que activarlo · punto de venta 3 · Productos · 1 ítem',
        third,
      ]);
    },
  );

  it('un sí para programarla una vez no vale para todos los meses, ni para emitirla ahora', async () => {
    await connect(YES);

    const now = { comprobante: SALE, entorno: 'testing', tipo: 'fc' };
    const input = { ...now, programar: '20/11/2026' };
    const inputResponses = { confirmacion: YES() };

    for (const other of [{ ...input, repetir: 'mensual' }, now]) {
      const { requestState } = await rawCall('emitir_comprobante', input);

      expect((await rawCall('emitir_comprobante', other, { inputResponses, requestState })).text).toContain('"cambio"');
    }

    expect(rows()).toEqual([]);
    expect(emissions()).toEqual([]);
  });
});

it('todos los meses en dólares: el cuadro y la respuesta dicen qué total se aprueba y con qué cotización va', async () => {
  arcaLedger().quote({ 20261117: 1450, 20261118: 1455, 20270114: 1500, 20270115: 1510 });

  const comprobante = { ...SALE, codigoMoneda: 'DOL' };
  const eachMonth =
    /El total es en dólares estadounidenses \(USD\): cada mes va la cotización oficial de ARCA de ese momento\./;

  await connect(YES);

  const { data, isError } = await monthly({ programar: '15/01/2027' }, comprobante);
  const [message = ''] = shownMessages();

  expect(isError).toBe(false);
  expect(shownHeads()[0]).toEqual([
    '¿Programamos en testing la factura C por 1.000 USD para todos los meses, desde el 15/01/2027?',
    'Para Consumidor final · no sale solo: hay que activarlo · punto de venta 3 · Servicios',
    'Todos los meses desde el 15/01/2027, hasta que lo canceles · con la cotización oficial de cada mes · período 15/01/2027 al 15/01/2027 · vence 15/01/2027',
  ]);
  expect(message).toMatch(/^Aviso: La cotización de la vista previa/m);
  expect(message).toContain(
    'Se repite: todos los meses, igual salvo las fechas y la cotización, hasta que lo canceles',
  );
  expect(message).toMatch(new RegExp(`^- ${eachMonth.source}`, 'm'));
  expect(message).not.toContain('--cotizacion-moneda');
  expect(data).toMatchObject({ emitido: 'no', moneda: 'DOL', programada: 'si', repetir: 'mensual', total: 1000 });
  expect(data.mensaje).toMatch(eachMonth);
  expect(rows()[0]?.entrada).not.toHaveProperty('cotizacionMoneda');
  await expectSameAsCommand(comprobante, '15/01/2027', '--repetir', 'mensual');

  vi.setSystemTime(new Date(Date.UTC(2027, 0, 15, 15)));
  await correr();
  expect(new Set(emissions().map(({ body }) => Number(readTag(body, 'MonCotiz'))))).toEqual(new Set([1500]));
});

it('una sola vez cobrada en dólares: el cuadro y la respuesta dicen que va la oficial de ese día', async () => {
  arcaLedger().quote({ 20261117: 1450, 20261119: 1500 });

  const comprobante = { ...SALE, codigoMoneda: 'DOL', mismaMoneda: true };
  const text = /El total es en dólares estadounidenses \(USD\): ese día va la cotización oficial de ARCA\./;

  await connect(YES);

  const { data, isError } = await schedule({}, comprobante);
  const [message = ''] = shownMessages();

  expect(isError).toBe(false);
  expect(shownHeads()[0]![0]).toContain('por 1.000 USD para el 20/11/2026');
  expect(shownHeads()[0]![2]).toContain('Fecha 20/11/2026 · con la cotización oficial de ese día');
  expect(message).toMatch(text);
  expect(data).toMatchObject({ programada: 'si', repetir: null });
  expect(data.mensaje).toMatch(text);
  expect(rows()[0]?.entrada).not.toHaveProperty('cotizacionMoneda');
  await expectSameAsCommand(comprobante, '20/11/2026');
});

describe('que no salga dos veces', () => {
  it('una venta igual que quedó sin confirmar no se esquiva programándola', async () => {
    await unconfirmed(SALE_ARGS);

    const sent = emissions().length;

    await connect(YES);

    const { data } = await schedule();

    expect(data).toMatchObject({ emitido: 'no-se-sabe', programada: 'no' });
    expect(data.mensaje).toMatch(
      /^No se programó: hay una venta igual que quedó sin confirmar.*`reintentar_pendiente`/,
    );
    expect(shownForms()).toEqual([]);
    expect(rows()).toHaveLength(1);
    expect(emissions()).toHaveLength(sent);
  });

  it.each([
    [
      'una',
      schedule,
      'el 20/11/2026',
      'para el 20/11/2026',
      'Fecha 20/11/2026 · período 20/11/2026 al 20/11/2026 · vence 20/11/2026',
    ],
    [
      'todos los meses',
      monthly,
      'el 31/01/2027',
      'para todos los meses, desde el 31/01/2027',
      'Todos los meses desde el 31/01/2027, hasta que lo canceles · período 01/01/2027 al 31/01/2027 · vence 10/02/2027',
    ],
  ])(
    'pedida de nuevo (%s): lo dicen la pregunta y la casilla, y sin otro sí queda una',
    async (_name, program, day, when, dates) => {
      const replies = [YES, NO, YES];

      await connect(() => replies.shift()!());
      await program();

      expect((await program()).data).toMatchObject({ emitido: 'no', programada: 'no' });
      expect(rows()).toHaveLength(1);

      const again = shownForms()[1]!;

      expect(again.accept).toBe('Sí, es otra venta');
      expect(shownHeads()[1]).toEqual([
        `Ya hay una venta igual programada para ${day}. ¿Es otra venta? ¿Programamos en testing la factura C por $ 1.000 ${when}?`,
        `Esta, en testing por $ 1.000 · Para Consumidor final · no sale solo: hay que activarlo · punto de venta 3 · Servicios`,
        dates,
      ]);
      expect(again.message).toContain(`\nAviso: Hay una venta igual programada para ${day} (`);

      // La persona dice que es otra.
      expect((await program()).data).toMatchObject({ programada: 'si' });
      expect(rows()).toHaveLength(2);
    },
  );

  it('una igual ya hecha otro día: que hay un aviso va arriba, y el aviso en el detalle', async () => {
    await run('fc', '-m', '1000', '--cs', '--cuit', OTHER_CUIT, '--ir-ri', '--emitir');
    await connect(YES);
    await schedule(
      {},
      { ...SALE, ivaReceptor: 'responsable-inscripto', numeroDocumento: Number(OTHER_CUIT), tipoDocumento: 'cuit' },
    );

    expect(shownHeads()[0]?.[1]).toMatch(/^Hay 1 aviso · Para PRUEBA SA \(CUIT 30-70996581-2\) · no sale solo/);
    expect(shownMessages()[0]).toMatch(/^Aviso: Ya le hiciste una factura C /m);
  });

  it('el certificado que vence antes de ese día: también se ve arriba que hay un aviso', async () => {
    await connect(YES);
    await schedule({ programar: '03/01/2028' });

    expect(shownHeads()[0]?.[1]).toMatch(/^Hay 1 aviso · Para Consumidor final · no sale solo/);
    expect(shownMessages()[0]).toMatch(/^Aviso: El certificado de .* vence el /m);
  });

  it('con un cliente guardado, el cuadro muestra la descripción y la condición de venta habituales que se guardan', async () => {
    await run(
      'clientes',
      'agregar',
      '--cuit',
      OTHER_CUIT,
      '--nombre',
      'Acme SA',
      '--alias',
      'acme',
      '--ir-ri',
      '--descripcion',
      'Abono de soporte',
      '--condicion-venta',
      'cuenta corriente',
    );
    await connect(YES);
    await schedule({}, { cliente: 'acme', concepto: 'servicios', montoTotal: 1000 });

    const [{ contexto } = { contexto: undefined }] = rows();

    expect(contexto).toMatchObject({ condicionVenta: 'cuenta corriente', descripcion: 'Abono de soporte' });
    expect(shownMessages()[0]).toMatch(/^Descripción: Abono de soporte\nCondición de venta: cuenta corriente$/m);
  });

  it('emitir ahora una que ya está programada: el cuadro lo dice', async () => {
    const replies = [YES, NO];

    await connect(() => replies.shift()!());
    await schedule();
    await ask('emitir_comprobante', { comprobante: SALE, entorno: 'testing', tipo: 'fc' });

    expect(shownForms()[1]).toEqual({
      accept: 'Sí, es otra venta',
      message: expect.stringContaining('\nAviso: Hay una venta igual programada para el 20/11/2026 ('),
    });
    expect(shownHeads()[1]).toEqual([
      'Ya hay una venta igual programada para el 20/11/2026. ¿Es otra venta? ¿Emitimos en testing la factura C por $ 1.000?',
      'Esta, en testing por $ 1.000 · Para Consumidor final · punto de venta 3 · Servicios',
      'Fecha 18/11/2026 · período 18/11/2026 al 18/11/2026 · vence 18/11/2026',
    ]);
    expect(emissions()).toEqual([]);
  });

  it('programar para hoy una que ya se emitió hoy: el resumen empieza por esa', async () => {
    await run(...SALE_ARGS, '--emitir');
    await connect(NO);
    await schedule({ programar: '18/11/2026' });

    expect(shownForms()[0]?.accept).toBe('Sí, es otra venta');
    expect(shownHeads()[0]).toEqual([
      '¿Es otra venta? ¿Programamos en testing la factura C por $ 1.000 para el 18/11/2026?',
      expect.stringMatching(/^Ya emitiste una igual, N° 00003-\d{8}\. Aceptá solo si es otra venta\.$/),
      'Fecha 18/11/2026 · Para Consumidor final · no sale solo: hay que activarlo · período 18/11/2026 al 18/11/2026 · vence 18/11/2026',
    ]);
  });

  it('seguirla como pendiente: no está emitida, y no es para emitirla', async () => {
    await connect(YES);

    const { id } = (await schedule()).data;
    const { data } = await ask('reintentar_pendiente', { entorno: 'testing', id });

    expect(data).toMatchObject({ comando: 'arcli programadas --testing', emitido: 'no', motivo: 'programado' });
    expect(data.mensaje).toMatch(/`cancelar_programada`/);
    expect(emissions()).toEqual([]);
  });

  it('llega su día y sale una sola', async () => {
    await connect(YES);
    await schedule();
    on(20);
    await correr();
    await correr();

    expect(emissions()).toHaveLength(1);
  });
});

it('en dólares todos los meses, con una igual ya programada: a 100 columnas se ven el receptor, el día y que se repite', async () => {
  arcaLedger().quote({ 20261117: 1450, 20261118: 1455 });
  await connect(YES);

  const program = () => monthly({ programar: '29/12/2026' }, { ...SALE, codigoMoneda: 'DOL', montoTotal: 12 });

  await program();
  await program();

  expect(
    shownHeads()[1]
      ?.slice(1)
      .map((line) => line.slice(0, 100)),
  ).toEqual([
    'Esta, en testing por 12 USD · Para Consumidor final · no sale solo: hay que activarlo · punto de ven',
    'Todos los meses desde el 29/12/2026, hasta que lo canceles · con la cotización oficial de cada mes ·',
  ]);
});

it('ya emitida hoy y con otra igual programada: el tercer renglón dice el día y que se repite', async () => {
  await connect(YES);
  await schedule();
  await run(...SALE_ARGS, '--emitir');
  await monthly({ programar: '18/11/2026' }, SALE);

  expect(shownHeads()[1]?.[1]).toMatch(/^Ya emitiste una igual, N° /);
  expect(shownHeads()[1]?.[2]).toMatch(
    /^Esta, en testing por \$ 1\.000 · Todos los meses desde el 18\/11\/2026, hasta que lo canceles · Para Consumidor final · no sale solo/,
  );
});

describe('en Claude Code, que muestra tres renglones: sin casilla', () => {
  it('aceptar programa, y con una igual ya programada lo dice la pregunta', async () => {
    await connect(ACCEPT, 'auto', { name: CLAUDE_CODE });

    expect((await monthly()).data).toMatchObject({ programada: 'si' });
    expect((await monthly()).data).toMatchObject({ programada: 'si' });
    expect(shownForms().map(({ accept }) => accept)).toEqual([undefined, undefined]);
    expect(shownHeads()[1]?.[0]).toMatch(/^Ya hay una venta igual programada para el 31\/01\/2027\. ¿Es otra venta\? /);
    expect(emissions()).toEqual([]);
  });

  it('rechazar no programa, y aceptar cancela', async () => {
    const { id } = await programada(SALE_ARGS);
    const replies = [NO, ACCEPT];

    await connect(() => replies.shift()!(), 'auto', { name: CLAUDE_CODE });

    expect((await monthly()).data).toMatchObject({ programada: 'no' });
    expect(rows()).toHaveLength(1);
    expect((await cancel(String(id))).data).toMatchObject({ cancelada: 'si' });
    expect(shownForms()[1]?.accept).toBeUndefined();
  });
});

describe('en un programa sin cuadros: la ventana de ARCLI', () => {
  const windows = () => vi.mocked(askInWindow).mock.calls.map(([question]) => question);

  it('una serie: el mismo texto y el mismo botón, y con el sí queda sin emitir', async () => {
    vi.mocked(askInWindow).mockResolvedValue('si');
    await connect(undefined);

    expect((await monthly()).data).toMatchObject({ emitido: 'no', programada: 'si' });
    expect(windows()[0]?.accept).toBe('Sí, programarla todos los meses');
    expect(windows()[0]?.text.split('\n').slice(0, 5)).toEqual([
      '¿Programamos en testing la factura C por $ 1.000 para todos los meses, desde el 31/01/2027?',
      'Para Consumidor final · no sale solo: hay que activarlo · punto de venta 3 · Servicios',
      'Todos los meses desde el 31/01/2027, hasta que lo canceles · período 01/01/2027 al 31/01/2027 · vence 10/02/2027',
      '',
      'Ahora: no se emite nada',
    ]);
    expect(rows()).toHaveLength(1);
    expect(emissions()).toEqual([]);

    // Ya hay una igual: el botón pregunta lo mismo que la casilla, y sin el sí queda una.
    vi.mocked(askInWindow).mockResolvedValue('no');
    expect((await monthly()).data).toMatchObject({ emitido: 'no', motivo: 'rechazado', programada: 'no' });
    expect(windows()[1]?.accept).toBe('Sí, es otra venta');
    expect(rows()).toHaveLength(1);
  });

  it('con más de lo que entra, manda al comando, que lo muestra y pregunta', async () => {
    vi.mocked(askInWindow).mockResolvedValue('no');
    await connect(undefined);

    const { data } = await schedule(
      {},
      {
        concepto: 'productos',
        items: Array.from({ length: 60 }, (_, index) => ({
          cantidad: 1,
          descripcion: `Remera ${index + 1}`,
          precioUnitario: 100,
        })),
        tipoDocumento: 'consumidor-final',
      },
    );

    expect(windows()[0]?.text).toMatch(
      /Hay más datos que no entran acá \(\d+\)\. Para verlos, no confirmes y corré en la terminal/,
    );
    expect(data.comando).toMatch(/^arcli fc .* --programar 20\/11\/2026$/);
    expect(rows()).toEqual([]);
  });

  it.each([
    ['si', 'si', 'descartado'],
    ['no', 'no', 'programado'],
  ] as const)('cancelar, con `%s`', async (reply, cancelada, estado) => {
    const { id } = await programada(SALE_ARGS);

    vi.mocked(askInWindow).mockResolvedValue(reply);
    await connect(undefined);

    expect((await cancel(String(id))).data).toMatchObject({ cancelada });
    expect(windows()[0]?.accept).toBe('Sí, cancelarla');
    expect(windows()[0]?.text).toMatch(
      /^¿Cancelamos en testing la factura C por \$ 1\.000 que sale el 20\/11\/2026\?\nPara Consumidor final · punto de venta 3\nNo se va a emitir\./,
    );
    expect(rows().map((row) => row.estado)).toEqual([estado]);
  });
});

describe('que salgan solas lo decide la persona', () => {
  it('si ya lo activó, lo dice y no pide nada', async () => {
    await run('programadas', 'activar', '--confirmar');
    await connect(YES);

    const { data } = await schedule();

    expect(shownHeads()[0]?.[1]).toBe('Para Consumidor final · sale solo · punto de venta 3 · Servicios');
    expect(shownMessages()[0]).toContain('- Sale solo ese día, desde las 8');
    expect(data).toMatchObject({ programada: 'si', salenSolas: true });
    expect(data).not.toHaveProperty('comando');
    expect(data.mensaje).toContain('Sale solo ese día');
    expect((await list()).data).toMatchObject({ salenSolas: true });
    expect((await list()).data).not.toHaveProperty('comoActivar');
  });

  it('si no, ninguna herramienta la activa ni emite los programados', async () => {
    await connect(YES);

    const { data } = await schedule();

    expect(data.mensaje).toMatch(/No sale solo.*la persona.*No lo corras vos/);
    expect((await list()).data.comoActivar).toMatch(/la persona/);
    expect(system.files.size).toBe(0);
    expect(system.loaded).toBe(false);
    expect(
      ranCommands()
        .flat()
        .filter((arg) => /^(?:des)?activar$|^correr$/.test(arg)),
    ).toEqual([]);
    expect(MCP_TOOLS.map(({ name }) => name).filter((name) => /activar|correr/.test(name))).toEqual([]);
  });
});

describe('lo que no se puede programar: el error del comando, sin cuadro', () => {
  it.each([
    ['una fecha que ya pasó', { programar: '01/11/2026' }, SALE, 'El 01/11/2026 ya pasó'],
    ['una fecha que no existe', { programar: '31/02/2027' }, SALE, '31/02/2027'],
    ['repetir sin programar', { programar: undefined, repetir: 'mensual' }, SALE, '`--repetir` va con `--programar`'],
    ['repetir otra cosa', { repetir: 'semanal' }, SALE, 'mensual'],
    ['repetir una nota', { repetir: 'mensual', tipo: 'ncc' }, SALE, 'no va con notas'],
    [
      'repetir con la cotización escrita',
      { repetir: 'mensual' },
      { ...SALE, codigoMoneda: 'USD', cotizacionMoneda: 1450 },
      '`--repetir` no va con `--cotizacion-moneda`: cada mes va la oficial de ARCA de ese momento.',
    ],
    ['dólares sin cotización', {}, { ...SALE, codigoMoneda: 'USD' }, 'hay que escribir la cotización'],
    ['con fecha del comprobante', {}, { ...SALE, fechaComprobante: '20/11/2026' }, 'no va con `--fecha`'],
    ['un flag en la fecha', { programar: '--emitir' }, SALE, 'que no empiece con un guion'],
  ])('%s', async (_what, input, comprobante, text) => {
    await connect(YES);

    const { data, isError } = await schedule(input, comprobante);

    expect(isError).toBe(true);
    expect(data.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(JSON.stringify(data)).toContain(text);
    expect(shownForms()).toEqual([]);
    expect(rows()).toEqual([]);
    expect(emissions()).toEqual([]);
  });
});

it('si no se entiende lo que contestó el comando, no se sabe si quedó, y nunca dice que se emitió', async () => {
  const tool = MCP_TOOLS.find(({ name }) => name === 'emitir_comprobante') as ConfirmedTool;

  await connect(YES);

  const review = await tool.review(
    { comprobante: SALE, entorno: 'testing', programar: '20/11/2026', tipo: 'fc' },
    async ({ args, file, shown }) =>
      shown.parse(
        JSON.parse((await run(...args, ...(file === undefined ? [] : ['-m', '1000', '--cs', '--cfinal']))).stdout),
      ),
  );
  const outcome = (result: object) =>
    JSON.parse(
      ('answerOf' in review && review.answerOf?.({ code: 1, stderr: '', stdout: '', ...result }).content[0]?.text) ||
        '{}',
    ) as object;

  for (const result of [
    { code: null },
    { stderr: '{"codigo":"UNEXPECTED_ERROR","error":"x","sugerencia":null}' },
    { code: 0, stdout: '{"cae":"75","estado":"aprobado"}' },
  ]) {
    expect(outcome(result)).toMatchObject({
      comando: 'arcli programadas --testing',
      emitido: 'no',
      mensaje: expect.stringContaining('`programadas`') as string,
      programada: 'no-se-sabe',
    });
  }

  expect(outcome({ stderr: '{"codigo":"INPUT_VALIDATION_ERROR","error":"x"}' })).toMatchObject({
    emitido: 'no',
    programada: 'no',
  });
});

describe('la lista', () => {
  const TO_CLIENT = ['fc', '-m', '1000', '--cs', '--cuit', OTHER_CUIT, '--ir-ri', '--receptor-nombre', 'Acme SA'];

  it('dice cuáles son, sin de quién, salvo que se pida', async () => {
    const { id } = await programada(TO_CLIENT, '31/1/2027', '--repetir', 'mensual');

    await connect(undefined);

    const { data, text } = await list();

    expect(data).toMatchObject({
      entorno: 'testing',
      programadas: [
        {
          estado: 'programado',
          id: id as string,
          programadaPara: '2027-01-31',
          proximas: [{ fecha: '2027-02-28' }, {}, {}],
          repetir: 'mensual',
          tipoArca: 11,
          total: 1000,
        },
      ],
      salenSolas: false,
    });
    expect(text).not.toMatch(/receptor|30709965812|Acme|huella|"cae"/);
    expect((await list({ conDatosDeClientes: true })).data).toMatchObject({ programadas: [{ receptor: OTHER_CUIT }] });
  });

  it('a qué email se manda, solo si se pide', async () => {
    const claveArchivo = join(location().dataDirectory, 'email.clave');

    writeFileSync(claveArchivo, 'ficticia', { mode: 0o600 });
    writeConfig({
      email: { claveArchivo, servidor: 'smtp.ficticia.test', usuario: 'ana@ficticia.test' },
      emisor: { domicilio: 'Calle 1', inicioActividades: '20200301', razonSocial: 'Ana Ficticia' },
    });
    await programada(TO_CLIENT, undefined, '--email', 'compras@ficticia.test', '--asunto', 'Para Acme');
    await connect(undefined);

    expect((await list()).text).not.toMatch(/compras@|Para Acme/);
    expect((await list({ conDatosDeClientes: true })).data).toMatchObject({
      programadas: [{ email: { asunto: 'Para Acme', para: ['compras@ficticia.test'] } }],
    });
  });

  it('con dos CUIT, solo las del pedido, y del entorno pedido', async () => {
    await addOtherIssuer();
    await programada(SALE_ARGS);
    await programada([...SALE_ARGS, '--pv', '8'], undefined, '--emisor', 'estudio');
    await connect(undefined);

    expect((await list()).data).toMatchObject({
      emisor: { cuit: location().cuit },
      programadas: [{ puntoVenta: 3 }],
    });
    expect((await list({ emisor: 'estudio' })).data).toMatchObject({
      emisor: { cuit: OTHER_CUIT },
      programadas: [{ puntoVenta: 8 }],
    });
    expect((await list({ entorno: 'produccion' })).data).toMatchObject({ programadas: [] });
  });
});

describe.each(ERAS)('cancelar (%s)', (era) => {
  const TO_CLIENT = ['fc', '-m', '1000', '--cs', '--cuit', OTHER_CUIT, '--ir-ri', '--receptor-nombre', 'Acme SA'];

  it('una serie: el cuadro dice cuál es y que no sale ninguna más', async () => {
    const { id } = await programada(TO_CLIENT, '31/1/2027', '--repetir', 'mensual');

    await connect(YES, era);

    const { data } = await cancel(String(id).slice(0, 8));

    expect(shownForms()).toEqual([
      {
        accept: 'Sí, cancelarla',
        message: [
          '¿Cancelamos en testing la factura C por $ 1.000 que sale el 31/01/2027?',
          'Para Acme SA (30-70996581-2) · punto de venta 3',
          'Se repite todos los meses: si lo cancelás, no sale ninguno más. Los que ya salieron no cambian.',
          '',
          'Entorno: testing. Es de prueba, sin validez fiscal',
          'Comprobante: Factura C',
          'Sale el: 31/01/2027',
          'Punto de venta: 3',
          'Receptor: Acme SA (30-70996581-2)',
          'Importe total: $ 1.000',
          '',
          '- Se repite todos los meses: si lo cancelás, no sale ninguno más. Los que ya salieron no cambian.',
          '- No se va a emitir. Si después lo querés, hay que volver a cargarlo.',
        ].join('\n'),
      },
    ]);
    expect(data).toMatchObject({ cancelada: 'si', emitido: 'no', entorno: 'testing', id });
    expect(await lista()).toEqual([]);
    expect(rows().map(({ estado }) => estado)).toEqual(['descartado']);
  });

  it('sin el sí, sigue programada', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(NO, era);

    const { data } = await cancel(String(id));

    expect(shownMessages()[0]).not.toContain('todos los meses');
    expect(data).toMatchObject({
      cancelada: 'no',
      comando: `arcli programadas cancelar ${String(id).slice(0, 8)} --testing`,
      motivo: 'rechazado',
    });
    expect(rows().map(({ estado }) => estado)).toEqual(['programado']);
  });
});

describe('cancelar', () => {
  it('con dos CUIT, solo la del pedido', async () => {
    await addOtherIssuer();

    const { id } = await programada(SALE_ARGS, undefined, '--emisor', 'estudio');

    await connect(YES);

    expect((await cancel(String(id))).data).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(shownForms()).toEqual([]);
    expect((await cancel(String(id), { emisor: 'estudio' })).data).toMatchObject({ cancelada: 'si' });
    expect(shownHeads()[0]).toEqual([
      '¿Cancelamos en testing con estudio (30-70996581-2) la factura C por $ 1.000 que sale el 20/11/2026?',
      'Para Consumidor final · punto de venta 3',
      'No se va a emitir. Si después lo querés, hay que volver a cargarlo.',
    ]);
    expect(shownMessages()[0]).toContain('Emisor: estudio (30-70996581-2)');
  });

  it('una que ya salió: dice con qué CAE, y no pregunta', async () => {
    const { id } = await programada(SALE_ARGS);

    on(20);
    await correr();
    await connect(YES);

    const { data, isError } = await cancel(String(id));

    expect(isError).toBe(true);
    expect(data.error).toMatch(/ya está emitido, con CAE \d+/);
    expect(shownForms()).toEqual([]);
    expect(writing()).toEqual([]);
  });

  it('si sale justo entre el cuadro y el sí, no la da por cancelada', async () => {
    const { id } = await programada(SALE_ARGS, '18/11/2026');

    await connect(async () => {
      await correr();

      return YES();
    });

    const { data } = await cancel(String(id));

    expect(data).not.toMatchObject({ cancelada: 'si' });
    expect(data.error).toMatch(/ya está emitido/);
    expect((await queue().find(String(id)))?.estado).toBe('emitido');
  });
});

const edit = (id: unknown, changes: object = {}) =>
  ask('editar_programada', { entorno: 'testing', id: String(id), ...changes });

/** Dos iguales: una se cambia desde la IA y la otra con el comando, y tienen que quedar igual. */
async function expectSameEdit(args: readonly string[], changes: object, flags: readonly string[]) {
  const byTool = await programada(args);
  const byCommand = await programada(args);

  await connect(YES);

  const { data, isError } = await edit(byTool.id, changes);

  expect(isError, JSON.stringify(data)).toBe(false);
  expect(data).toMatchObject({ cambiada: 'si', emitido: 'no' });

  const result = await run('programadas', 'editar', String(byCommand.id), ...flags, '--emitir', '--testing');

  expect(result.code, result.stderr).toBe(0);

  const saved = (id: unknown) => comparable(rows().find((row) => row.id === id)!);

  expect(saved(byTool.id)).toEqual(saved(byCommand.id));
}

const MONTHLY_ARGS = [
  'fc',
  '-m',
  '1000',
  '--cs',
  '--cfinal',
  '--servicio-desde',
  '01/11/2026',
  '--servicio-hasta',
  '30/11/2026',
  '--vencimiento',
  '10/12/2026',
  '--repetir',
  'mensual',
];

describe.each(ERAS)('editar una programada desde la IA (%s)', (era) => {
  it('el cuadro dice qué cambia, de quién, cuánto y qué día en los tres primeros renglones; con no, nada', async () => {
    const { id } = await programada(SALE_ARGS);
    const before = rows();

    await connect(NO, era);

    const { data } = await edit(id, { comprobante: { montoTotal: 2000 } });

    expect(shownHeads()).toEqual([
      [
        '¿Cambiamos en testing la factura C que sale el 20/11/2026?',
        'Total: $ 1.000 → $ 2.000',
        'Para Consumidor final · total $ 2.000 · sale el 20/11/2026',
      ],
    ]);
    expect(shownForms()[0]).toMatchObject({ accept: 'Sí, cambiarla' });
    expect(shownMessages()[0]).toContain('Total\n  Antes: $ 1.000\n  Ahora: $ 2.000');
    expect(shownMessages()[0]).toContain('Concepto: Servicios');
    expect(data).toMatchObject({
      cambiada: 'no',
      comando: `arcli programadas editar ${String(id).slice(0, 8)} --monto 2000 --testing`,
      motivo: 'rechazado',
    });
    expect(writing()).toEqual([]);
    expect(rows()).toEqual(before);
  });

  it('con sí, una sola vez, y sigue sin emitir', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(YES, era);

    const { data, isError } = await edit(id, { programar: '25/11/2026' });

    expect(isError).toBe(false);
    expect(data).toMatchObject({ cambiada: 'si', emitido: 'no', id, programadaPara: '2026-11-25', total: 1000 });
    expect(writing()).toHaveLength(1);
    expect(emissions()).toEqual([]);
    expect(rows().map(({ estado }) => estado)).toEqual(['programado']);
  });
});

function writeEmailConfig(): void {
  const claveArchivo = join(location().dataDirectory, 'email.clave');

  writeFileSync(claveArchivo, 'clave-ficticia', { mode: 0o600 });
  writeConfig({
    email: { claveArchivo, servidor: 'smtp.ficticia.test', usuario: 'yo@ficticia.test' },
    emisor: { domicilio: 'Calle 1', inicioActividades: '20200301', razonSocial: 'Ana Ficticia' },
  });
}

describe('editar una programada: queda igual que con el comando', () => {
  it.each([
    ['el importe', SALE_ARGS, { comprobante: { montoTotal: 1500.5 } }, ['--monto', '1500,5']],
    ['el día', SALE_ARGS, { programar: '25/11/2026' }, ['--programar', '25/11/2026']],
    ['que se repita', SALE_ARGS, { repetir: 'mensual' }, ['--repetir', 'mensual']],
    ['que no se repita más', MONTHLY_ARGS, { repetir: 'no' }, ['--sin-repetir']],
    [
      'el receptor',
      SALE_ARGS,
      { comprobante: { ivaReceptor: 'consumidor-final', numeroDocumento: 30_123_456, tipoDocumento: 'dni' } },
      ['--dni', '30123456', '--ir-cf'],
    ],
    [
      'los ítems',
      SALE_ARGS,
      { comprobante: { items: [{ cantidad: 2, descripcion: 'Gorra', precioUnitario: 900 }] } },
      ['--item', 'Gorra|2|900'],
    ],
    ['la descripción', SALE_ARGS, { comprobante: { descripcion: 'Honorarios' } }, ['--descripcion', 'Honorarios']],
  ] as const)('%s', async (_name, args, changes, flags) => {
    await expectSameEdit(args, changes, flags);
  });

  it('una que se repite avisa que vale para las que siguen', async () => {
    const { id } = await programada(MONTHLY_ARGS);

    await connect(NO);
    await edit(id, { comprobante: { montoTotal: 2000 } });

    expect(shownHeads()[0]![2]).toBe(
      'Para Consumidor final · total $ 2.000 · sale el 20/11/2026 · vale para las que siguen',
    );
    expect(shownMessages()[0]).toContain('El cambio vale para este y para los que siguen.');
  });

  it('en una que se repite, las fechas de los que siguen no tapan el cambio de importe', async () => {
    const { id } = await programada(MONTHLY_ARGS);

    await connect(NO);
    await edit(id, { comprobante: { montoTotal: 2000 }, programar: '25/11/2026' });

    expect(shownHeads()[0]![1]).toMatch(/^Total: \$ 1\.000 → \$ 2\.000 · Sale el: 20\/11\/2026 → 25\/11\/2026 · Y /);
  });

  it('el email al que se manda no sale en el cuadro', async () => {
    writeEmailConfig();

    const { id } = await programada(SALE_ARGS, '20/11/2026', '--email', 'ana@ficticia.test');

    await connect(NO);
    await edit(id, { comprobante: { montoTotal: 2000 } });

    expect(shownMessages()[0]).toContain('se manda por email, con su PDF.');
    expect(shownMessages()[0]).not.toContain('ana@ficticia.test');
  });

  it('al cambiar el día, lo que se corre solo va contado: se ve el total que cambia', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(NO);
    await edit(id, { comprobante: { montoTotal: 2000 }, programar: '25/11/2026' });

    expect(shownHeads()[0]![1]).toMatch(
      /^Total: \$ 1\.000 → \$ 2\.000 · Sale el: 20\/11\/2026 → 25\/11\/2026 · Y \d más: /,
    );
  });

  it('una descripción larga se acorta para que no tape el otro cambio', async () => {
    const { id } = await programada(SALE_ARGS);
    const long = 'Honorarios por el asesoramiento contable de todo el segundo semestre';

    await connect(NO);
    await edit(id, { comprobante: { descripcion: long, montoTotal: 2000 } });

    expect(shownHeads()[0]![1]).toMatch(/^Total: \$ 1\.000 → \$ 2\.000 · Descripción: .*…$/);
    expect(shownMessages()[0]).toContain(long);
  });

  it('con un ítem guardado, el total se da como el de ese día', async () => {
    await run('items', 'agregar', 'Remera', '--alias', 'remera', '--precio', '150');

    const { id } = await programada(SALE_ARGS);

    await connect(NO);
    await edit(id, { comprobante: { concepto: 'productos', items: [{ cantidad: 2, item: 'remera' }] } });

    expect(shownHeads()[0]![2]).toBe(
      'Para Consumidor final · total $ 300 · sale el 20/11/2026 · con el precio de ese día',
    );
  });

  it('en dólares y todos los meses, el total va con la cotización de cada mes', async () => {
    const { id } = await programada(MONTHLY_ARGS);

    await connect(NO);
    await edit(id, { comprobante: { codigoMoneda: 'DOL' } });

    expect(shownHeads()[0]![2]).toContain('con la cotización oficial de cada mes');
  });

  it('cobrada en dólares y una sola vez, el total va con la cotización de ese día', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(NO);
    await edit(id, { comprobante: { codigoMoneda: 'DOL', mismaMoneda: true } });

    expect(shownHeads()[0]![2]).toContain('con la cotización oficial de ese día');
  });

  it('"mañana" va al comando como el día que es', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(NO);

    const { data } = await edit(id, { programar: 'mañana' });

    expect(data.comando).toBe(`arcli programadas editar ${String(id).slice(0, 8)} --programar 19/11/2026 --testing`);
  });

  it.each([
    ['que cambie a quién va', { ivaReceptor: 'consumidor-final', numeroDocumento: 30_123_456, tipoDocumento: 'dni' }],
    [
      'que cambie a quién va, con un nombre y la descripción',
      {
        descripcion: 'Honorarios',
        ivaReceptor: 'consumidor-final',
        numeroDocumento: 30_123_456,
        tipoDocumento: 'dni',
      },
    ],
  ])('si se manda por email, %s no se guarda desde la IA: se da el comando', async (_name, comprobante) => {
    writeEmailConfig();

    const { id } = await programada(SALE_ARGS, '20/11/2026', '--email', 'ana@ficticia.test');
    const before = rows();

    await connect(YES);

    const { data } = await edit(id, { comprobante });

    expect(data).toMatchObject({
      guardado: false,
      comando: expect.stringMatching(/^arcli programadas editar .*--dni 30123456 .*--testing$/),
      mensaje: expect.stringContaining('se manda por email'),
    });
    expect(JSON.stringify(data)).not.toContain('ana@ficticia.test');
    expect(shownForms()).toEqual([]);
    expect(writing()).toEqual([]);
    expect(rows()).toEqual(before);
  });

  it.each([
    ['importeExento', { importeExento: 0 }],
    ['importeNoGravado', { importeNoGravado: 0 }],
    ['mismaMoneda', { mismaMoneda: false }],
    ['alicuotas', { alicuotas: [] }],
    ['items', { items: [] }],
    ['numeroDocumento', { numeroDocumento: 30_123_456, tipoDocumento: 'consumidor-final' }],
  ])('lo que no se puede decir es un error que nombra `%s`', async (key, comprobante) => {
    const { id } = await programada(SALE_ARGS);

    await connect(YES);

    const { data, isError } = await edit(id, { comprobante: { ...comprobante, montoTotal: 2000 } });

    expect(isError).toBe(true);
    expect(data).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR', error: expect.stringContaining(`\`${key}\``) });
    expect(shownForms()).toEqual([]);
    expect(writing()).toEqual([]);
  });

  it.each([
    ['otra programada igual', () => programada(SALE_ARGS), '20/11/2026', 'Ya hay una venta igual programada'],
    // La fecha es la del día en que sale: una ya emitida solo puede ser la misma si sale hoy.
    ['una ya emitida igual', () => run(...SALE_ARGS, '--emitir'), '18/11/2026', 'Ya emitida, con esta fecha'],
  ])('si queda igual a %s, pregunta si es otra venta', async (_name, already, day, head) => {
    await already();

    const { id } = await programada(['fc', '-m', '500', '--cs', '--cfinal'], day);

    await connect(NO);
    await edit(id, { comprobante: { montoTotal: 1000 } });

    expect(shownForms()).toMatchObject([{ accept: 'Sí, es otra venta' }]);
    expect(shownMessages()[0]).toContain(head);
    expect(shownMessages()[0]).toContain('¿Es otra venta?');
    expect(shownMessages()[0]).toContain(`¿Cambiamos en testing la factura C que sale el ${day}?`);
    expect(writing()).toEqual([]);
  });

  it.each(['chat', 'comando'])('y por %s también lo pregunta', async (confirmacion) => {
    await programada(SALE_ARGS);

    const { id } = await programada(['fc', '-m', '500', '--cs', '--cfinal']);

    writeConfig({ mcp: { confirmacion } });
    await connect(YES);

    const { data } = await edit(id, { comprobante: { montoTotal: 1000 } });

    expect(JSON.stringify(data)).toContain('¿Es otra venta?');
    expect(writing()).toEqual([]);
  });

  it('sin ningún cambio, lo dice y no pregunta', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(YES);

    const { data } = await edit(id, { comprobante: { montoTotal: 1000 } });

    expect(data).toMatchObject({ guardado: false, mensaje: expect.stringContaining('No se cambió nada') });
    expect(shownForms()).toEqual([]);
    expect(writing()).toEqual([]);
  });

  it('sin decir qué cambiar, es un error', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(YES);

    expect((await edit(id)).data).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(shownForms()).toEqual([]);
  });

  it('una FCE o una E: se da el comando', async () => {
    const { id } = await programada(FE);

    await connect(YES);

    const { data } = await edit(id, { programar: '25/11/2026' });

    expect(data).toMatchObject({
      guardado: false,
      comando: `arcli programadas editar ${String(id).slice(0, 8)} --testing`,
    });
    expect(shownForms()).toEqual([]);
    expect(writing()).toEqual([]);
  });

  it('una que ya salió: dice con qué CAE, y no pregunta', async () => {
    const { id } = await programada(SALE_ARGS);

    on(20);
    await correr();
    await connect(YES);

    const { data, isError } = await edit(id, { comprobante: { montoTotal: 2000 } });

    expect(isError).toBe(true);
    expect(data.error).toMatch(/ya está emitido, con CAE \d+/);
    expect(shownForms()).toEqual([]);
    expect(writing()).toEqual([]);
  });

  it('si la cambian entre el cuadro y el sí, no guarda encima', async () => {
    const { id } = await programada(SALE_ARGS);

    await connect(async () => {
      await run('programadas', 'editar', String(id), '--monto', '3000', '--emitir', '--testing');

      return YES();
    });

    const { data } = await edit(id, { programar: '25/11/2026' });

    expect(data).toMatchObject({ cambiada: 'no', motivo: 'cambio' });
    expect(rows().map(({ contexto }) => contexto?.programada?.para)).toEqual(['2026-11-20']);
  });
});
