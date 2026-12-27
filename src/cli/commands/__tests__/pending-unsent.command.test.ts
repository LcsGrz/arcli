import type { Command } from 'commander';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { type ArcaBehavior, soapAnswer, soapFault, trackDeadlines } from '../../../testing/arca-server';
import { pendingDatabaseFile } from '../../../testing/pending-database';
import { createProgram } from '../../program';

import { arca, arcaIsDown, location, plain, rows, type Run, run, seen, writeConfig } from './pendientes.fixture';
import {
  batchArgs,
  errorOf,
  expectFailed,
  FA,
  FC,
  FC_IN_DOLLARS,
  FE,
  inputFile,
  inTerminal,
  LEAVE,
  LEAVE_ONE,
  leaveMany,
  NCE,
  NO,
  unsent,
  unsentIds,
  useUnsentCommands,
  withAndWithout,
  YES,
} from './pending-unsent.fixture';

/**
 * Dejar pendiente lo que no se llegó a mandar porque ARCA no contesta: cuándo se ofrece, la pregunta en la terminal, el
 * flag en un script y un lote. Que la entrada guardada arme la misma solicitud, en pending-unsent.round-trip.test.ts; el
 * asistente, en pending-unsent.assistant.test.ts; con procesos de verdad, en pending-unsent.e2e.ts.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));
// La vista del lote saca el segundo.
vi.mock('../../interactive/batch-review', () => ({
  reviewBatch: vi.fn(async () => [1, 3]),
  reviewBatchResult: vi.fn(async () => undefined),
}));

useUnsentCommands();

const CUT: ArcaBehavior = { corta: () => undefined };
const NOT_LEFT = /no (quedó|quedaron|se pudo|se pudieron)[^.]*pendiente/i;

/** Cada momento en que ARCA puede dejar de contestar sin que se haya mandado nada. */
const BEFORE_SENDING: ReadonlyArray<readonly [string, readonly string[], string]> = [
  ['fc, el login', FC, 'loginCms'],
  ['fc, el último número', FC, 'FECompUltimoAutorizado'],
  ['fc en dólares, la cotización de la vista previa', FC_IN_DOLLARS, 'FEParamGetCotizacion'],
  ['fe, el login de la vista previa', FE, 'loginCms'],
  ['fe, los países de la vista previa', FE, 'FEXGetPARAM_DST_pais'],
  ['fe, el último número', FE, 'FEXGetLast_CMP'],
  ['fe, el último Id', FE, 'FEXGetLast_ID'],
  ['nce, el comprobante asociado', NCE, 'FEXGetCMP'],
];

/** Lo mismo con el flag y sin él: igual, con el id de lo guardado de más y, en la sugerencia, que quedó. */
function expectSameErrorPlusId({ savedWithout, with: after, without }: Awaited<ReturnType<typeof withAndWithout>>) {
  const [before, now] = [errorOf(without), errorOf(after)];
  const shortId = unsentIds()[0]?.slice(0, 8);

  expect(savedWithout).toBe(0);
  expectFailed(without);
  expectFailed(after);
  expect(unsent()).toHaveLength(1);
  expect(now).toEqual({
    ...before,
    detalles: { ...before.detalles, pendiente: unsentIds()[0] },
    sugerencia: [
      before.sugerencia,
      `Quedó pendiente en esta computadora (${shortId}): no está emitido y no hace falta cargarlo de nuevo. Lo ves con \`arcli pendientes --testing\` y, cuando ARCA conteste, lo emitís con \`arcli pendientes reintentar ${shortId} --testing\`.`,
    ]
      .filter(Boolean)
      .join(' '),
  });
  // Un solo documento.
  expect(JSON.parse(after.stderr)).toEqual(now);
}

describe('ARCA no contesta antes de mandarlo, en un script con --dejar-pendiente', () => {
  describe.each<[string, ArcaBehavior]>([
    ['corta la conexión', CUT],
    ['contesta 502', { estado: 502 }],
    ['contesta 503', { estado: 503 }],
    ['contesta una página web', { cuerpo: '<html><body>En mantenimiento</body></html>', estado: 200 }],
  ])('%s', (_how, behavior) => {
    it.each(BEFORE_SENDING)('%s', async (_name, args, operation) => {
      arcaIsDown([operation], behavior);

      expectSameErrorPlusId(await withAndWithout(args));
      expect(unsent()).toMatchObject([
        { atajo: args[0], cae: null, id_solicitud: null, numero: null, origen: 'cola', solicitud: null },
      ]);
      expect(arca().count('FECAESolicitar') + arca().count('FEXAuthorize')).toBe(0);
    });
  });

  it.each([
    ['fc, el login', FC, 'loginCms'],
    ['fc, el último número', FC, 'FECompUltimoAutorizado'],
    ['fe, el último número', FE, 'FEXGetLast_CMP'],
  ])('vence el plazo: %s', async (_name, args, operation) => {
    const { restore } = trackDeadlines(() => true);

    try {
      arcaIsDown([operation], 'cuelga');
      expectSameErrorPlusId(await withAndWithout(args));
    } finally {
      restore();
    }
  });
});

const REJECTED = soapAnswer(
  'FECAESolicitar',
  '<FECAESolicitarResult><FeCabResp><Resultado>R</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><CbteDesde>42</CbteDesde><CbteHasta>42</CbteHasta><Resultado>R</Resultado><Observaciones><Obs><Code>10016</Code><Msg>Fecha fuera de rango</Msg></Obs></Observaciones></FECAEDetResponse></FeDetResp></FECAESolicitarResult>',
);
const NO_SALES_POINT = soapAnswer(
  'FECompUltimoAutorizado',
  '<FECompUltimoAutorizadoResult><Errors><Err><Code>11002</Code><Msg>El punto de venta no se encuentra habilitado</Msg></Err></Errors></FECompUltimoAutorizadoResult>',
);

/** Fallas que no son "ARCA no contesta": `answers`, lo que contesta cada operación. */
const OTHER_FAILURES: ReadonlyArray<
  readonly [
    string,
    {
      readonly answers?: Readonly<Record<string, ArcaBehavior>>;
      readonly args?: readonly string[];
      readonly config?: Record<string, unknown>;
      readonly expected: string;
    },
  ]
> = [
  ['un error de entrada', { args: ['fc', '--cs', '--cfinal'], expected: 'INPUT_VALIDATION_ERROR' }],
  ['sin certificado', { config: { cert: {}, key: {} }, expected: 'CONFIGURATION_ERROR' }],
  // Los rechazos de WSAA llegan con un HTTP 500, como cualquier `Fault`: no es que ARCA esté caída.
  [
    'WSAA rechaza el certificado',
    {
      answers: { loginCms: { cuerpo: soapFault('cms.cert.expired', 'Certificado expirado'), estado: 500 } },
      expected: 'UNEXPECTED_ERROR',
    },
  ],
  [
    'el certificado no está autorizado',
    {
      answers: { loginCms: { cuerpo: soapFault('coe.notAuthorized', 'notAuthorized'), estado: 500 } },
      expected: 'WSFE_SERVICE_NOT_AUTHORIZED',
    },
  ],
  [
    'WSAA ya dio un ticket',
    {
      answers: {
        loginCms: { cuerpo: soapFault('coe.alreadyAuthenticated', 'El CEE ya posee un TA valido'), estado: 500 },
      },
      expected: 'TRANSIENT_ERROR',
    },
  ],
  [
    'ARCA contesta que el punto de venta no sirve',
    {
      answers: { FECompUltimoAutorizado: { cuerpo: NO_SALES_POINT, estado: 200 } },
      expected: 'ARCA_LAST_VOUCHER_ERROR',
    },
  ],
];

/** Pone la config y lo que contesta ARCA de un caso. */
function prepare({ answers = {}, config }: (typeof OTHER_FAILURES)[number][1]): void {
  if (config) {
    writeConfig(config);
  }

  arca().respond((operation) => answers[operation]);
}

describe('otra falla no se deja pendiente', () => {
  it.each(OTHER_FAILURES)('%s: en una terminal no pregunta', async (_name, failure) => {
    const asked = inTerminal();

    prepare(failure);

    expect((await run(...(failure.args ?? FC), '--emitir')).code).toBe(1);
    expect(asked).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it.each(OTHER_FAILURES)('%s: con el flag, el mismo error y nada guardado', async (_name, failure) => {
    prepare(failure);

    const result = await withAndWithout(failure.args ?? FC);

    expect(errorOf(result.without).codigo).toBe(failure.expected);
    expect(result.with).toEqual(result.without);
    expect(rows()).toEqual([]);
  });

  it('un rechazo: con el flag sale igual, con exit 2, y no queda para mandar', async () => {
    arca().respond((operation) => (operation === 'FECAESolicitar' ? { cuerpo: REJECTED, estado: 200 } : undefined));

    const { with: after, without } = await withAndWithout(FC);

    expect(after).toMatchObject({ code: 2, stderr: '' });
    // El ARCA falso da otro número a cada pedido.
    expect(after.stdout.replace(/\b43\b/g, '42')).toBe(without.stdout);
    expect(unsent()).toEqual([]);
  });

  it.each([
    ['fc', FC, ['FECAESolicitar', 'FECompConsultar']],
    ['fe', FE, ['FEXAuthorize', 'FEXGetCMP']],
  ])('%s sin confirmar: queda una sola vez, como hoy', async (_name, args, operations) => {
    arcaIsDown(operations);

    const result = await run(...args, '--emitir', '--json', LEAVE);

    expectFailed(result);
    expect(rows().map(({ estado }) => estado)).toEqual(['sin-confirmar']);
    expect(errorOf(result)).toMatchObject({ codigo: 'EMISSION_UNCERTAIN', detalles: { pendiente: rows()[0]?.id } });
    expect(errorOf(result).detalles).not.toHaveProperty('pendientes');
  });

  it.each([
    ['fc', FC, ['FECAESolicitar', 'FECompConsultar']],
    ['fe', FE, ['FEXAuthorize', 'FEXGetCMP']],
  ])('%s sin confirmar, en una terminal: no pregunta', async (_name, args, operations) => {
    const asked = inTerminal();

    arcaIsDown(operations);

    expect((await run(...args, '--emitir')).code).toBe(1);
    expect(asked).toEqual([]);
    expect(rows().map(({ estado }) => estado)).toEqual(['sin-confirmar']);
  });
});

describe('sin el flag, un script queda como hoy', () => {
  const HUNG_UP =
    '{\n  "codigo": "UNEXPECTED_ERROR",\n  "detalles": null,\n  "error": "socket hang up",\n  "sugerencia": null\n}';
  const BATCH = `{
  "codigo": "BATCH_EMISSION_ERROR",
  "detalles": {
    "procesados": 0,
    "fallo": 1,
    "sinProcesar": [
      1,
      2
    ],
    "total": 2,
    "codigoCausa": "UNEXPECTED_ERROR"
  },
  "error": "El lote se interrumpió en el comprobante #1: socket hang up\\nProcesados: 0 de 2.\\nSin procesar: #1, #2.",
  "sugerencia": "No se emitió ninguno: podés reintentar los que quedaron sin procesar."
}`;

  it.each<[string, () => readonly string[], string]>([
    ['fc', () => FC, HUNG_UP],
    ['fe', () => FE, HUNG_UP],
    ['un lote', () => batchArgs({}, {}), BATCH],
  ])('%s, byte por byte, y sin crear la base', async (_name, args, expected) => {
    arcaIsDown(['loginCms']);

    const result = await run(...args(), '--emitir', '--json');

    expectFailed(result);
    expect(result.stderr.trim()).toBe(expected);
    expect(existsSync(pendingDatabaseFile(location()))).toBe(false);
  });

  it.each<[string, readonly string[], (asked: () => unknown[]) => unknown[]]>([
    ['sin terminal y sin --json', ['--emitir'], () => []],
    ['con --json en una terminal', ['--emitir', '--json'], (terminal) => terminal()],
  ])('%s no pregunta ni guarda', async (_name, flags, prepareTerminal) => {
    const asked = prepareTerminal(() => inTerminal());

    arcaIsDown(['loginCms']);

    expect((await run(...FC, ...flags)).code).toBe(1);
    expect(asked).toEqual([]);
    expect(rows()).toEqual([]);
  });
});

describe('en una terminal, sin el flag', () => {
  /** Cuántas veces se ve el error. */
  const timesShown = (result: Run) => seen(result).match(/socket hang up/g)?.length ?? 0;

  it.each([
    ['fc', [...FC, '--emitir'], 'loginCms'],
    ['fe', [...FE, '--emitir'], 'loginCms'],
    ['fe sin --emitir, que falla en la vista previa', FE, 'loginCms'],
  ])('%s: muestra el error, pregunta, lo guarda y dice cómo seguir', async (_name, args, operation) => {
    const asked = inTerminal(YES);

    arcaIsDown([operation]);

    const result = await run(...args);

    expect(asked).toEqual([
      { labels: [YES, NO], marked: YES, message: LEAVE_ONE, seenBefore: expect.stringContaining('socket hang up') },
    ]);
    expect(unsent()).toHaveLength(1);
    expect(result.code).toBe(1);
    expect(timesShown(result)).toBe(1);

    const afterQuestion = seen(result);

    expect(afterQuestion).toContain(unsentIds()[0]?.slice(0, 8));
    expect(afterQuestion).toContain('arcli pendientes');
  });

  it.each([NO, 'Esc', 'Ctrl+C'])('%s: no guarda nada y termina con el error de siempre', async (answer) => {
    const asked = inTerminal(answer);

    arcaIsDown(['loginCms']);

    const result = await run(...FC, '--emitir');

    expect(asked.map(({ message }) => message)).toEqual([LEAVE_ONE]);
    expect(result.code).toBe(1);
    expect(timesShown(result)).toBe(1);
    expect(seen(result)).not.toContain('arcli pendientes');
    expect(rows()).toEqual([]);
  });

  it('con el flag lo guarda sin preguntar, y también dice su id', async () => {
    const asked = inTerminal();

    arcaIsDown(['loginCms']);

    const result = await run(...FC, '--emitir', LEAVE);

    expect(asked).toEqual([]);
    expect(result.code).toBe(1);
    expect(unsent()).toHaveLength(1);
    expect(seen(result)).toContain(unsentIds()[0]?.slice(0, 8));
    expect(timesShown(result)).toBe(1);
  });
});

describe('un error de entrada porque ARCA no contesta', () => {
  it.each<[string, readonly string[], string, Record<string, unknown>]>([
    [
      'fa sin --ir, con el Registro caído',
      FA.filter((arg) => arg !== '--ir-ri'),
      'getPersona_v2',
      { montoTotal: 1210, numeroDocumento: 30709965812 },
    ],
    [
      'ncea sin --afecha, con la consulta del asociado caída',
      ['ncea', '-m', '1210', '--cs', '--cuit', '30709965812', '--ir-ri', '--at', '201', '--ar', '12'],
      'FECompConsultar',
      { comprobanteAsociado: { numero: 12, tipo: 201 } },
    ],
  ])('%s: se guarda como vino, sin el dato que falta', async (_name, args, operation, expected) => {
    writeConfig({ consultarPadron: true });
    arcaIsDown([operation]);

    const result = await withAndWithout(args);

    expectSameErrorPlusId(result);
    expect(errorOf(result.with).codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(unsent()).toMatchObject([{ entrada: expected }]);

    const [{ entrada } = {}] = unsent() as unknown as Array<{ entrada: Record<string, unknown> }>;

    expect(entrada).not.toHaveProperty(operation === 'getPersona_v2' ? 'ivaReceptor' : 'comprobanteAsociado.fecha');
  });
});

describe('lo que se guarda es lo que se iba a mandar', () => {
  const entries = () => unsent().map(({ entrada }) => entrada);

  it('confirmada antes de medianoche, queda con la fecha de la vista previa', async () => {
    const asked = inTerminal('Sí, emitir ahora', YES);

    arca().respond((operation) => {
      if (operation !== 'FECompUltimoAutorizado') {
        return undefined;
      }

      // La 01:00 del 19/11 en Argentina.
      vi.setSystemTime(new Date('2026-11-19T04:00:00.000Z'));

      return CUT;
    });
    await run(...FC);

    expect(asked.map(({ message }) => message)).toEqual([expect.stringMatching(/Emitimos/), LEAVE_ONE]);
    expect(unsent()).toMatchObject([{ fecha: '2026-11-18' }]);
    expect(entries()).toMatchObject([{ fechaComprobante: '18/11/2026' }]);
  });

  it.each<[string, readonly string[], string | undefined]>([
    ['a un DNI, la de la config: el padrón no se consulta', ['--dni', '20111222'], 'consumidor-final'],
    ['a un CUIT, ninguna: la dice el padrón', ['--cuit', '30709965812'], undefined],
  ])('la condición de IVA sin escribir, %s', async (_name, receiver, ivaReceptor) => {
    writeConfig({ consultarPadron: true, ivaReceptorPorDefecto: 'consumidor-final' });
    arcaIsDown(['FEParamGetCotizacion', 'getPersona_v2']);

    const args = ['fb', '-m', '1000', '--cs', ...receiver, '--moneda', 'DOL', '--misma-moneda'];
    const { stderr } = await run(...args, '--emitir', '--json', LEAVE);

    expect(entries(), stderr).toHaveLength(1);
    expect((entries()[0] as { ivaReceptor?: string }).ivaReceptor).toBe(ivaReceptor);
  });
});

describe('si no se puede guardar', () => {
  /** En el lugar de la base hay una carpeta: no se puede abrir ni crear, en ningún sistema. */
  const blockDatabase = () => mkdirSync(pendingDatabaseFile(location()), { recursive: true });

  it('en un script sale el error de siempre, sin id, y un aviso', async () => {
    arcaIsDown(['loginCms']);
    blockDatabase();

    const without = await run(...FC, '--emitir', '--json');
    const after = await run(...FC, '--emitir', '--json', LEAVE);

    expectFailed(after);
    expect(errorOf(after)).toMatchObject({ codigo: errorOf(without).codigo, error: errorOf(without).error });
    expect(errorOf(after).detalles ?? {}).not.toHaveProperty('pendiente');
    expect(JSON.parse(after.stderr)).toEqual(errorOf(after));
    expect(errorOf(after).sugerencia).toMatch(NOT_LEFT);
  });

  it('un lote en un script: sin ids, y un aviso', async () => {
    arcaIsDown(['loginCms']);
    blockDatabase();

    const after = await run(...batchArgs({}, {}), '--emitir', '--json', LEAVE);

    expect(errorOf(after)).toMatchObject({ codigo: 'BATCH_EMISSION_ERROR', detalles: { sinProcesar: [1, 2] } });
    expect(errorOf(after).detalles?.pendientes ?? []).toEqual([]);
    expect(JSON.parse(after.stderr)).toEqual(errorOf(after));
    // Después de la sugerencia de siempre.
    expect(errorOf(after).sugerencia).toMatch(/^No se emitió ninguno: .+ No quedaron pendientes #1 y #2: /);
  });

  it('en una terminal, después de decir que sí, lo dice', async () => {
    const asked = inTerminal(YES);

    arcaIsDown(['loginCms']);
    blockDatabase();

    const result = await run(...FC, '--emitir');

    expect(asked.map(({ message }) => message)).toEqual([LEAVE_ONE]);
    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(NOT_LEFT);
  });
});

describe('un lote', () => {
  const NOT_AGAIN =
    'no están emitidos y no hace falta cargarlos de nuevo. Los ves con `arcli pendientes --testing` y, cuando ARCA conteste, los emitís con `arcli pendientes reintentar --testing`.';
  /** Mandar a cargar otra vez los que quedaron. */
  const RELOAD = /reintent(á únicamente|ar los que)|lote completo/;
  const savedTotals = () => unsent().map(({ entrada }) => (entrada as { montoTotal: number }).montoTotal);
  /** Corre el lote en un script con el flag y devuelve los `detalles`, con los ids de lo guardado en orden. */
  async function leaveBatch(args: readonly string[]) {
    const result = await run(...args, '--emitir', '--json', LEAVE);

    expect(result.code, result.stderr).toBe(1);

    const error = errorOf(result);

    expect(error.detalles?.pendientes).toEqual(unsentIds());

    return { ...error, result };
  }

  it('sin número desde el primero: quedan todos, en orden y como un solo lote', async () => {
    arcaIsDown(['FECompUltimoAutorizado']);

    const { with: after, without } = await withAndWithout(batchArgs({}, {}, {}));

    expect(errorOf(after)).toEqual({
      ...errorOf(without),
      detalles: { ...errorOf(without).detalles, pendientes: unsentIds() },
      sugerencia: `Quedaron pendientes en esta computadora #1 a #3: ${NOT_AGAIN}`,
    });
    expect(savedTotals()).toEqual([1000, 2000, 3000]);
    expect(unsent().map(({ lote_orden: orden }) => orden)).toEqual([1, 2, 3]);
    expect(new Set(unsent().map(({ lote_id: id }) => id))).toEqual(new Set([expect.stringMatching(/\S/)]));
  });

  it('falla la vista previa: quedan todos los válidos, también los que no preguntaban nada a ARCA', async () => {
    arcaIsDown(['FEParamGetCotizacion']);

    const dollars = { codigoMoneda: 'DOL', mismaMoneda: true };
    const { codigo, sugerencia } = await leaveBatch(batchArgs({}, dollars, { montoTotal: -5 }, dollars));

    expect(sugerencia).toBe(
      `Quedaron pendientes en esta computadora #1, #2 y #4: ${NOT_AGAIN} Corregí el #3 y cargalo de nuevo, sin los que quedaron pendientes.`,
    );

    expect(codigo).toBe('BATCH_VALIDATION_ERROR');
    expect(savedTotals()).toEqual([1000, 2000, 4000]);
    expect(unsent().map(({ lote_orden: orden }) => orden)).toEqual([1, 2, 4]);
    expect(arca().count('FECAESolicitar')).toBe(0);
  });

  it('con un error de entrada y ARCA andando no queda ninguno', async () => {
    const { with: after, without } = await withAndWithout(batchArgs({}, { montoTotal: -5 }));

    expect(errorOf(without).codigo).toBe('BATCH_VALIDATION_ERROR');
    expect(after).toEqual(without);
    expect(rows()).toEqual([]);
  });

  /** ARCA deja de contestar al pedir el número del tercero. */
  const stopsAtThird = () =>
    arca().respond((operation, call) => (operation === 'FECompUltimoAutorizado' && call >= 3 ? CUT : undefined));

  it('a mitad de la emisión: quedan los que no se mandaron, y los emitidos se muestran', async () => {
    stopsAtThird();

    const { detalles, result, sugerencia } = await leaveBatch(batchArgs({}, {}, {}, {}));

    expect(sugerencia).toBe(
      `Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. Quedaron pendientes en esta computadora #3 y #4: ${NOT_AGAIN}`,
    );
    expect(detalles).toMatchObject({ procesados: 2, sinProcesar: [3, 4] });
    expect(JSON.parse(result.stdout)).toMatchObject([{ numero: 42 }, { numero: 43 }]);
    expect(savedTotals()).toEqual([3000, 4000]);
    expect(unsent().map(({ lote_orden: orden }) => orden)).toEqual([3, 4]);
    expect(new Set(unsent().map(({ lote_id: id }) => id)).size).toBe(1);
  });

  it('con uno sin confirmar: quedan los que siguen, y ese no se repite', async () => {
    arca().respond((operation, call) =>
      (operation === 'FECAESolicitar' && call === 2) || operation === 'FECompConsultar' ? CUT : undefined,
    );

    const { detalles, sugerencia } = await leaveBatch(batchArgs({}, {}, {}, {}));

    expect(sugerencia).toMatch(
      /El #2 quedó entre los pendientes de esta computadora: no lo vuelvas a cargar\..* Quedaron pendientes en esta computadora #3 y #4: /,
    );
    expect(sugerencia).not.toMatch(/reintentá únicamente/);

    const uncertain = rows().filter(({ estado }) => estado === 'sin-confirmar');

    expect(uncertain).toMatchObject([{ entrada: { montoTotal: 2000 }, numero: 43 }]);
    expect(detalles).toMatchObject({ pendiente: uncertain[0]?.id, sinConfirmar: 2 });
    expect(savedTotals()).toEqual([3000, 4000]);
    // Es la misma corrida: el sin confirmar y los que faltan van juntos.
    expect(new Set([...uncertain, ...unsent()].map(({ lote_id: id }) => id)).size).toBe(1);
  });

  it('un array de uno también es un lote', async () => {
    arcaIsDown(['loginCms']);

    const { detalles } = await leaveBatch(batchArgs({}));

    expect(detalles).not.toHaveProperty('pendiente');
    expect(savedTotals()).toEqual([1000]);
  });

  it('los que no pedían emitirse no quedan para mandar', async () => {
    arcaIsDown(['loginCms']);

    const result = await run(...batchArgs({ emitir: true }, { previsualizar: true }), '--json', LEAVE);

    expect(result.code, result.stderr).toBe(1);
    expect(savedTotals()).toEqual([1000]);
    expect(errorOf(result).sugerencia).toMatch(
      /^Quedó pendiente en esta computadora el #1 .*\. El #2 no quedó pendiente: cargalo de nuevo, sin los demás\.$/,
    );
  });

  it('en una terminal pregunta una vez por los que faltan', async () => {
    const asked = inTerminal('Sí, dejarlos pendientes');

    stopsAtThird();

    const result = await run(...batchArgs({}, {}, {}, {}), '--emitir');

    expect(asked).toMatchObject([{ message: leaveMany(2), seenBefore: expect.stringContaining('socket hang up') }]);
    expect(asked[0]?.marked).toBe(asked[0]?.labels[0]);
    expect(savedTotals()).toEqual([3000, 4000]);
    expect(seen(result)).toContain('arcli pendientes');
    expect(seen(result)).toContain('recordá no volver a cargarlos');
    expect(seen(result)).not.toMatch(RELOAD);
  });

  it('si se dice que no, después dice que se reintenten', async () => {
    const asked = inTerminal(NO);

    stopsAtThird();

    const result = await run(...batchArgs({}, {}, {}, {}), '--emitir');

    expect(asked[0]?.seenBefore).not.toMatch(RELOAD);
    expect(seen(result)).toContain('El resto no se emitió: reintentá únicamente los que quedaron sin procesar.');
    expect(rows().filter(({ estado }) => estado === 'sin-enviar')).toEqual([]);
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ['con el flag', [LEAVE], []],
    ['después de decir que sí', [], ['Sí, dejarlos pendientes']],
  ])('con uno inválido, el panel no manda a correr el lote completo: %s', async (_name, flags, answers) => {
    const dollars = { codigoMoneda: 'DOL', mismaMoneda: true };

    inTerminal(...answers);
    arcaIsDown(['FEParamGetCotizacion']);

    const result = await run(...batchArgs({}, dollars, { montoTotal: -5 }), '--emitir', ...flags);

    expect(savedTotals()).toEqual([1000, 2000]);
    expect(seen(result)).not.toMatch(RELOAD);
    expect(seen(result)).toContain('Corregí el #3 y cargalo de nuevo, sin los que quedaron pendientes.');
  });

  it('con el flag en texto, el panel del lote cortado no manda a reintentar los que quedaron', async () => {
    stopsAtThird();

    const result = await run(...batchArgs({}, {}, {}, {}), '--emitir', LEAVE);

    expect(savedTotals()).toEqual([3000, 4000]);
    expect(seen(result)).not.toMatch(RELOAD);
    expect(seen(result)).toContain('Quedaron pendientes en esta computadora #3 y #4');
  });

  it('si falta uno solo, la pregunta es la de uno', async () => {
    const asked = inTerminal(YES);

    stopsAtThird();

    const result = await run(...batchArgs({}, {}, {}), '--emitir');

    expect(asked.map(({ message }) => message)).toEqual([LEAVE_ONE]);
    expect(savedTotals()).toEqual([3000]);
    expect(seen(result)).toMatch(/Quedó pendiente en esta computadora el #3 \(\w{8}\)/);
  });

  it('con uno inválido, el texto dice cuáles quedaron por su lugar en el archivo', async () => {
    const dollars = { codigoMoneda: 'DOL', mismaMoneda: true };

    arcaIsDown(['FEParamGetCotizacion']);

    const result = await run(...batchArgs({}, dollars, { montoTotal: -5 }, dollars), '--emitir', LEAVE);

    expect(seen(result)).toContain('Quedaron pendientes en esta computadora #1, #2 y #4');
    expect(savedTotals()).toEqual([1000, 2000, 4000]);
  });

  it('con uno sin confirmar por una respuesta ilegible, los que siguen no se ofrecen: ARCA contesta', async () => {
    const asked = inTerminal();
    const unreadable = soapAnswer('FECAESolicitar', '<FECAESolicitarResult></FECAESolicitarResult>');

    arca().respond((operation) => (operation === 'FECAESolicitar' ? { cuerpo: unreadable, estado: 200 } : undefined));

    expect((await run(...batchArgs({}, {}, {}), '--emitir', LEAVE)).code).toBe(1);
    expect(asked).toEqual([]);
    expect(rows().map(({ estado }) => estado)).toEqual(['sin-confirmar']);
  });

  it('los sacados en la vista del lote no van', async () => {
    const asked = inTerminal('Sí, emitir ahora', 'Sí, dejarlos pendientes');

    arcaIsDown(['FECompUltimoAutorizado']);
    await run(...batchArgs({}, {}, {}));

    expect(asked.map(({ message }) => message)).toEqual([expect.stringMatching(/Emitimos/), leaveMany(2)]);
    expect(savedTotals()).toEqual([1000, 3000]);
    expect(unsent().map(({ lote_orden: orden }) => orden)).toEqual([1, 3]);
  });

  it.each([
    ['no pregunta nada', []],
    ['con el flag tampoco guarda', [LEAVE]],
  ])('cortado con Ctrl+C %s', async (_name, flags) => {
    const asked = inTerminal();

    arca().respond((operation) => {
      if (operation === 'FECAESolicitar') {
        process.emit('SIGINT', 'SIGINT');
      }

      return undefined;
    });

    const result = await run(...batchArgs({}, {}, {}), '--emitir', ...flags);

    expect(result.code).toBe(1);
    expect(arca().count('FECAESolicitar')).toBe(1);
    expect(asked).toEqual([]);
    expect(unsent()).toEqual([]);
  });

  it('con Ctrl+C mientras ARCA no contesta y el flag, no guarda nada', async () => {
    arca().respond((operation, call) => {
      if (operation !== 'FECompUltimoAutorizado' || call < 2) {
        return undefined;
      }

      process.emit('SIGINT', 'SIGINT');

      return CUT;
    });

    const result = await run(...batchArgs({}, {}, {}), '--emitir', '--json', LEAVE);

    expect(result.code).toBe(1);
    expect(unsent()).toEqual([]);
  });
});

describe('después, en arcli pendientes', () => {
  interface Listed {
    readonly pendientes: ReadonlyArray<Record<string, unknown>>;
  }

  /** Lo deja pendiente con ARCA caída y devuelve el error del script. */
  async function leave(args: readonly string[], operation = 'loginCms') {
    arcaIsDown([operation]);

    const result = await run(...args, '--emitir', '--json', LEAVE);

    expect(unsent(), result.stderr).toHaveLength(1);

    return errorOf(result);
  }

  it.each<[string, readonly string[], Record<string, unknown>, readonly RegExp[]]>([
    [
      'fc a consumidor final',
      FC,
      { moneda: 'PES', receptor: null, tipoArca: 11, total: 1000 },
      [/Factura C/, /Consumidor final/, /\$ ?1\.000(,00)? /],
    ],
    [
      'fa a un CUIT',
      FA,
      { moneda: 'PES', receptor: '30709965812', tipoArca: 1, total: 1210 },
      [/Factura A/, /30-?70996581-?2/, /\$ ?1\.210(,00)? /],
    ],
    [
      'fc en dólares, sin la cotización',
      FC_IN_DOLLARS,
      { moneda: 'DOL', receptor: null, tipoArca: 11, total: 1000 },
      [/Factura C/, /(USD ?1\.000|1\.000(,00)? USD)/],
    ],
    [
      'fe en dólares',
      [...FE.slice(0, -1), 'DOL'],
      { moneda: 'DOL', receptor: 'ACME LLC', tipoArca: 19, total: 1500 },
      [/Factura (de exportación )?E/, /ACME LLC/, /(USD ?1\.500|1\.500(,00)? USD)/],
    ],
    [
      'nce, con el receptor del asociado sin consultar',
      NCE,
      { tipoArca: 21, total: 500 },
      [/Nota de crédito (de exportación )?E/],
    ],
  ])('%s: qué es, a quién, de cuándo, por cuánto y que ARCA no contestó', async (_name, args, expected, texts) => {
    const { codigo, error } = await leave(args);
    const { pendientes } = JSON.parse((await run('pendientes', '--json')).stdout) as Listed;
    const text = plain((await run('pendientes')).stdout);

    expect(pendientes).toMatchObject([
      {
        error: { codigo, texto: error },
        estado: 'sin-enviar',
        fecha: '2026-11-18',
        idSolicitud: null,
        numero: null,
        puntoVenta: 3,
        ...expected,
      },
    ]);

    for (const shown of [...texts, /18\/11\/2026/, /sin número/i, /ARCA no (contestó|respondió)/i]) {
      expect(text).toMatch(shown);
    }
  });

  it('se descarta sin consultar a ARCA', async () => {
    await leave(FC);

    const before = arca().requests.length;
    const [id = ''] = unsentIds();
    const result = await run('pendientes', 'descartar', id, '--confirmar', '--json');

    expect(result.code, result.stderr).toBe(0);
    expect(rows()).toMatchObject([{ estado: 'descartado', motivo: 'persona' }]);
    expect(arca().requests).toHaveLength(before);
  });

  // El error de red trae la solicitud SOAP, con el ticket adentro: `token` y `firma` son los del ARCA falso.
  it.each([
    ['fc', FC, 'FECompUltimoAutorizado'],
    ['fe', FE, 'FEXGetLast_CMP'],
  ])('%s: del error quedan el código y el texto, sin el ticket', async (_name, args, operation) => {
    const { codigo, error } = await leave(args, operation);
    const database = pendingDatabaseFile(location());
    const stored = readdirSync(dirname(database))
      .filter((name) => name.startsWith('pendientes.db'))
      .map((name) => readFileSync(join(dirname(database), name), 'latin1'))
      .join('\n');

    expect(arca().count('loginCms')).toBe(1);
    expect(unsent()).toMatchObject([{ error_codigo: codigo, error_texto: error }]);
    expect(stored).toContain(error);
    expect(stored).not.toMatch(/token|\bfirma\b|soap(env)?:|BEGIN (CERTIFICATE|PRIVATE KEY)/i);
  });
});

describe('el flag cuando no se iba a emitir', () => {
  /** Es un error de entrada, antes de hablar con ARCA, que nombra el flag. */
  function expectRejected(result: Run, ...names: readonly string[]): void {
    expectFailed(result);
    expect(errorOf(result).codigo).toBe('INPUT_VALIDATION_ERROR');

    for (const name of [LEAVE, ...names]) {
      expect(errorOf(result).error).toContain(name);
    }

    expect(arca().requests).toEqual([]);
  }

  it.each([
    ['fc', '--revisar', FC],
    ['fc', '--previsualizar', FC],
    ['fe', '--revisar', FE],
    ['fe', '--previsualizar', FE],
  ])('%s con %s es un error de entrada', async (_name, flag, args) => {
    expectRejected(await run(...args, flag, LEAVE, '--json'), flag);
  });

  it.each([
    ['fc', FC],
    ['fe', FE],
  ])('%s: sin terminal y sin nada que pida emitir, también', async (_name, args) => {
    expectRejected(await run(...args, LEAVE, '--json'));
  });

  it.each<[string, () => readonly string[]]>([
    [
      '`emitirPorDefecto` en la config',
      () => {
        writeConfig({ output: { emitirPorDefecto: true } });

        return FC;
      },
    ],
    [
      '`emitir` en el archivo',
      () => ['fc', '--cfinal', '--cargar', inputFile({ concepto: 'servicios', emitir: true, montoTotal: 1000 })],
    ],
  ])('con %s alcanza', async (_name, argsFor) => {
    const args = argsFor();

    arcaIsDown(['loginCms']);

    const result = await run(...args, LEAVE, '--json');

    expect(errorOf(result)).toMatchObject({ codigo: 'UNEXPECTED_ERROR', detalles: { pendiente: unsentIds()[0] } });
    expect(unsent()).toHaveLength(1);
  });

  it('no es una clave de --cargar', async () => {
    const path = inputFile({ concepto: 'servicios', dejarPendiente: true, emitir: true, montoTotal: 1000 });

    const result = await run('fc', '--cfinal', '--cargar', path, '--json');

    expectFailed(result);
    expect(errorOf(result).error).toContain('dejarPendiente');
    expect(arca().requests).toEqual([]);
  });
});

describe('dónde se documenta', () => {
  const flagsOf = (command: Command): Array<readonly [string, readonly string[]]> =>
    command.commands.flatMap((sub) => [
      [sub.name(), sub.options.flatMap(({ long }) => (long ? [long] : []))] as const,
      ...flagsOf(sub),
    ]);

  it('lo tiene cada comando que emite', () => {
    // `pendientes reintentar` no: lo que no sale sigue en la cola. `programadas editar` tampoco: no emite, aprueba; y su
    // interno de `arcli mcp`, que toma los mismos flags, solo lee.
    const emitting = flagsOf(createProgram()).filter(
      ([name, flags]) => flags.includes('--emitir') && !['__mirar-edicion', 'editar', 'reintentar'].includes(name),
    );

    expect(emitting.length).toBeGreaterThan(20);
    expect(emitting.filter(([, flags]) => !flags.includes(LEAVE)).map(([name]) => name)).toEqual([]);
  });

  it.each(['docs/cli-reference.md', 'docs/input-output.md', 'docs/usar-desde-backend.md', 'llms.txt'])('%s', (path) => {
    expect(readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8')).toContain(LEAVE);
  });
});
