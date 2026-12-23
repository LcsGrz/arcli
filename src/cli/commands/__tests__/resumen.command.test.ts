import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  arcaWith,
  summaryOf,
  voucherC,
  voucherE,
} from '../../../modules/billed-summary/__tests__/billed-summary.fixtures';
import { EXPERIMENTAL_NOTICE } from '../../../modules/billed-summary/billed-summary.presenter';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { soapAnswer, soapFault } from '../../../testing/arca-server';
import { FEX_OK, readTag } from '../../../testing/arca-soap';
import { createProgram } from '../../program';

import { base, emitted, invoiceC, store } from './comprobantes.importar.fixture';
import { arca, location, type Run, run, seen, usePendingCommands, writeConfig } from './pendientes.fixture';

/**
 * `arcli resumen`, el comando entero contra el ARCA falso, el 18/11/2026: lo que se le pregunta a ARCA y a la persona, el
 * `--json` y el texto. Los casos de qué falta están en src/modules/billed-summary/__tests__.
 */

/** Lo que se aprieta en cada pregunta, y lo que se preguntó. */
const terminal = vi.hoisted(() => ({ asked: [] as string[], keys: [] as string[] }));

// La pregunta de verdad: las teclas entran por un stream propio y lo dibujado se descarta.
vi.mock('../../interactive/list-select', async (original) => {
  const real = await original<typeof import('../../interactive/list-select')>();

  return {
    ...real,
    listSelect: ((config: { readonly message: string }, context: object = {}) => {
      const input = new PassThrough();
      const keys = terminal.keys.shift();

      terminal.asked.push(config.message);
      setTimeout(() => {
        if (keys === ESC) {
          process.stdin.emit('keypress', '', { name: 'escape' });
        } else {
          input.write(keys ?? '\u0003');
        }
      }, 5);

      return real.listSelect(config as never, { ...context, input, output: new PassThrough().resume() } as never);
    }) as never,
  };
});

const ESC = '\u001B';
const ENTER = '\r';
const UP = '\u001B[A';
const DOWN = '\u001B[B';

usePendingCommands();

const D =
  '<datosMonotributo><categoriaMonotributo><descripcionCategoria>D LOCACIONES DE SERVICIOS</descripcionCategoria><idCategoria>1</idCategoria><periodo>202508</periodo></categoriaMonotributo><impuesto><idImpuesto>20</idImpuesto><descripcionImpuesto>MONOTRIBUTO</descripcionImpuesto></impuesto></datosMonotributo>';
const INSCRIPTO =
  '<datosRegimenGeneral><impuesto><idImpuesto>30</idImpuesto><descripcionImpuesto>IVA</descripcionImpuesto></impuesto></datosRegimenGeneral>';

const isLoginFor = (service: string, body: string) =>
  Buffer.from(readTag(body, 'in0'), 'base64').toString('latin1').includes(`<service>${service}</service>`);

/**
 * ARCA: el punto de venta 3, con esos últimos números por tipo, lo que dice el
 * padrón (`null`, falla), los puntos de venta que rechaza con ese código y los últimos de la E (`null`, sin autorizar).
 */
function arcaSays(
  lastNumbers: Readonly<Record<number, number>>,
  padron: string | null = D,
  errorsByPoint: Readonly<Record<number, number>> = {},
  exported: Readonly<Record<number, number>> | null = {},
): void {
  const answers: Readonly<Record<string, (body: string) => string>> = {
    FECompUltimoAutorizado: (body) => {
      const error = errorsByPoint[Number(readTag(body, 'PtoVta'))];

      return error
        ? `<FECompUltimoAutorizadoResult><Errors><Err><Code>${error}</Code><Msg>No habilitado</Msg></Err></Errors></FECompUltimoAutorizadoResult>`
        : `<FECompUltimoAutorizadoResult><CbteNro>${lastNumbers[Number(readTag(body, 'CbteTipo'))] ?? 0}</CbteNro></FECompUltimoAutorizadoResult>`;
    },
    FEParamGetPtosVenta: () =>
      '<FEParamGetPtosVentaResult><ResultGet><PtoVenta><Nro>3</Nro><EmisionTipo>CAE</EmisionTipo><Bloqueado>N</Bloqueado><FchBaja>NULL</FchBaja></PtoVenta></ResultGet></FEParamGetPtosVentaResult>',
    // El punto de venta de exportación, el 6; sin `exported`, ninguno.
    FEXGetLast_CMP: (body) =>
      `<FEXGetLast_CMPResult><FEXResult_LastCMP><Cbte_nro>${exported?.[Number(readTag(body, 'Cbte_Tipo'))] ?? 0}</Cbte_nro></FEXResult_LastCMP>${FEX_OK}</FEXGetLast_CMPResult>`,
    FEXGetPARAM_PtoVenta: () =>
      `<FEXGetPARAM_PtoVentaResult>${Object.keys(exported ?? {}).length > 0 ? '<FEXResultGet><ClsFEXResponse_PtoVenta><Pve_Nro>6</Pve_Nro><Pve_Bloqueado>N</Pve_Bloqueado><Pve_FchBaja>NULL</Pve_FchBaja></ClsFEXResponse_PtoVenta></FEXResultGet>' : ''}${FEX_OK}</FEXGetPARAM_PtoVentaResult>`,
    getPersona_v2: () =>
      `<personaReturn><datosGenerales><estadoClave>ACTIVO</estadoClave></datosGenerales>${padron ?? ''}</personaReturn>`,
  };

  arca().respond((operation, _call, body) => {
    if (operation === 'getPersona_v2' && padron === null) {
      return { cuerpo: soapFault('Server', 'Servicio no disponible'), estado: 500 };
    }

    // El pedido del ticket va firmado (CMS), con el nombre del servicio adentro.
    if (exported === null && operation === 'loginCms' && isLoginFor('wsfex', body)) {
      return { cuerpo: soapFault('coe.notAuthorized', 'Computador no autorizado a acceder al servicio'), estado: 500 };
    }

    const answer = answers[operation];

    return answer && { cuerpo: soapAnswer(operation, answer(body)), estado: 200 };
  });
}

const save = (...records: readonly VoucherRecord[]) => store().saveAll(records);

/** La 1 y la 2, de $ 1.000.000 cada una, y una nota de crédito de $ 250.000,50. */
const saveAll = () =>
  save(
    emitted(invoiceC(1, { fecha: '2026-03-10', total: 100_000_000 })),
    emitted(invoiceC(2, { fecha: '2026-10-05', total: 100_000_000 })),
    emitted(invoiceC(1, { fecha: '2026-10-06', tipo: 13, total: 25_000_050 })),
  );

const resumen = (...args: readonly string[]) => run('resumen', '--produccion', ...args);

function jsonOf({ code, stderr, stdout }: Run): Record<string, unknown> {
  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as Record<string, unknown>;
}

/** Hay una terminal, y en cada pregunta se aprieta eso; en una de más, Ctrl+C. */
function answers(...keys: readonly string[]): void {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
  terminal.keys = [...keys];
}

beforeEach(() => {
  terminal.asked = [];
  terminal.keys = [];
  // Ya se consultó una vez la página de categorías: vale la tabla incluida, sin salir a la red.
  writeFileSync(join(location().dataDirectory, 'monotributo.json'), JSON.stringify({ primeraConsulta: '20261101' }));
  arcaSays({ 11: 2, 13: 1 });
});

describe('completo', () => {
  it('el --json', async () => {
    await saveAll();

    expect(jsonOf(await resumen('--todo-importado', '--json'))).toEqual({
      anterior: false,
      avisos: [EXPERIMENTAL_NOTICE, expect.stringContaining('superficie')],
      cantidad: 3,
      categoria: 'D',
      completo: true,
      cuit: 20111111112,
      entorno: 'produccion',
      faltantes: [],
      periodo: { cierre: '2026-12-31', desde: '2026-01-01', hasta: '2026-11-18' },
      porcentaje: expect.any(Number),
      posteriores: { cantidad: 0, total: 0 },
      resto: expect.any(Number),
      sinTope: null,
      tope: expect.any(Number),
      topeOrigen: 'categoria',
      total: 1_749_999.5,
    });
  });

  it('el texto, y la base queda igual', async () => {
    await saveAll();
    writeConfig({ monotributo: { tope: 2_000_000 } });

    const before = base('produccion');
    const result = await resumen('--todo-importado');

    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(
      /Período 01\/01\/2026 a 18\/11\/2026.*3 comprobantes.*Total \$ 1\.749\.999,50.*Categoría D.*Tope \$ 2\.000\.000.*Usado 87,49%.*Te quedan \$ 250\.000,50 hasta el 31\/12\/2026/,
    );
    expect(seen(result)).toContain('Función experimental.');
    expect(base('produccion')).toEqual(before);
    expect(terminal.asked).toEqual([]);
  });

  it('pasado del tope', async () => {
    await saveAll();
    writeConfig({ monotributo: { tope: 1_000_000 } });

    expect(seen(await resumen('--todo-importado'))).toMatch(/Te pasaste por \$ 749\.999,50/);
  });
});

/** Ni el tope, ni el porcentaje, ni el resto en el texto. */
function expectNoLimitInText(result: Run): void {
  expect(result.code).toBe(0);
  expect(seen(result)).not.toMatch(/Te quedan|Te pasaste|Usado|Tope \$|\d%/);
  expect(seen(result)).toContain('Función experimental.');
}

describe('incompleto', () => {
  it('ARCA tiene una más: el total es parcial y dice cuál falta, con su comando', async () => {
    await saveAll();
    arcaSays({ 11: 3, 13: 1 });

    const result = await resumen('--todo-importado');

    expectNoLimitInText(result);
    expect(seen(result)).toContain('Total parcial $ 1.749.999,50');
    expect(seen(result)).toContain('factura C 3 del pv 3: `arcli ultimos fc --pv 3 --cantidad 2 --produccion`');
    expect(jsonOf(await resumen('--todo-importado', '--json'))).toMatchObject({
      completo: false,
      faltantes: [{ desde: 3, hasta: 3, motivo: 'numeracion', puntoVenta: 3, tipoArca: 11 }],
      porcentaje: null,
      resto: null,
      sinTope: 'incompleto',
      tope: null,
    });
  });

  it.each([
    ['sin terminal', []],
    ['con --json', ['--json']],
  ])('%s y sin --todo-importado, no pregunta y no lo da por completo', async (_name, args) => {
    await saveAll();

    if (args.length > 0) {
      answers(ENTER);
    }

    const result = await resumen(...args);

    expect(terminal.asked).toEqual([]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('arcli resumen --todo-importado --produccion');
    expect(result.stdout).not.toContain('Te quedan');
  });

  it('en testing, nunca, y no consulta ARCA', async () => {
    const result = await run('resumen', '--todo-importado', '--testing');

    expectNoLimitInText(result);
    expect(seen(result)).toContain('`arcli resumen --produccion`');
    expect(arca().requests).toEqual([]);
  });
});

describe('en una terminal pregunta por lo hecho en otro lado', () => {
  it.each([
    ['todo con ARCLI', [`${DOWN}${ENTER}`], true],
    ['por fuera, ya guardado', [ENTER, `${UP}${ENTER}`], true],
    ['por fuera, sin guardar: dos Enter no afirman nada', [ENTER, ENTER], false],
  ])('%s', async (_name, keys, complete) => {
    await saveAll();
    answers(...keys);

    const result = await resumen();

    expect(terminal.asked).toHaveLength(keys.length);
    expect(terminal.asked[0]).toContain('del 19/11/2025 al 18/11/2026 que no emitiste con ARCLI en esta computadora');
    expect(seen(result).includes('Te quedan')).toBe(complete);

    if (!complete) {
      expect(seen(result)).toContain('arcli comprobantes importar emitidos.csv --produccion');
    }
  });

  it.each([
    ['la primera', [ESC]],
    ['la segunda', [ENTER, ESC]],
  ])('Esc en %s no afirma nada: queda sin confirmar', async (_name, keys) => {
    await saveAll();
    answers(...keys);

    const result = await resumen();

    expect(terminal.asked).toHaveLength(keys.length);
    expectNoLimitInText(result);
    expect(seen(result)).toContain('No está confirmado');
    expect(seen(result)).toContain('arcli resumen --todo-importado --produccion');
  });

  it('Ctrl+C no muestra nada', async () => {
    answers();

    expect(seen(await resumen())).not.toContain('Total');
    expect(terminal.asked).toHaveLength(1);
  });
});

/** ARCA contesta 11002 por el punto de venta 2, que no lista. */
it('lo importado de un punto de venta de la web que ARCA no conoce: alcanza con la confirmación', async () => {
  await save(emitted(invoiceC(1, { fecha: '2026-03-10', total: 100_000_000 }), { fuente: 'importado', puntoVenta: 2 }));
  arcaSays({}, D, { 2: 11002 });

  expect(jsonOf(await resumen('--todo-importado', '--json'))).toMatchObject({ completo: true, faltantes: [] });
  expect(jsonOf(await resumen('--json'))).toMatchObject({
    completo: false,
    faltantes: [{ motivo: 'sin-confirmar' }],
  });
});

it('una nota de crédito E que solo tiene ARCA: falta, con la E de WSFEX', async () => {
  await saveAll();
  arcaSays({ 11: 2, 13: 1 }, D, {}, { 21: 1 });

  expect(jsonOf(await resumen('--todo-importado', '--json'))).toMatchObject({
    completo: false,
    faltantes: [{ desde: 1, hasta: 1, motivo: 'numeracion', puntoVenta: 6, tipoArca: 21 }],
  });
});

it.each([
  ['sin ninguna E guardada, no frena', [], true, []],
  ['con una guardada, incompleto', [emitted(invoiceC(1, { tipo: 19 }), { servicio: 'wsfex' })], false, [19]],
])('el certificado sin autorizar para wsfex: %s', async (_name, exported, completo, tipos) => {
  await saveAll();
  await save(...exported);
  arcaSays({ 11: 2, 13: 1 }, D, {}, null);

  const json = jsonOf(await resumen('--todo-importado', '--json'));

  expect(json).toMatchObject({
    completo,
    faltantes: tipos.map((tipoArca) => ({ motivo: 'consulta-fallida', tipoArca })),
  });
  expect(json.faltantes).toHaveLength(tipos.length);
});

describe('sin tope', () => {
  it('un inscripto: el total y el motivo', async () => {
    await saveAll();
    arcaSays({ 11: 2, 13: 1 }, INSCRIPTO);

    const result = await resumen('--todo-importado');

    expectNoLimitInText(result);
    expect(seen(result)).toContain('Total $ 1.749.999,50');
    expect(seen(result)).toContain('figurás como responsable inscripto');
  });

  it('si el padrón falla: el total y el motivo', async () => {
    await saveAll();
    arcaSays({ 11: 2, 13: 1 }, null);

    const result = await resumen('--todo-importado');

    expectNoLimitInText(result);
    expect(seen(result)).toContain('No se pudo saber tu categoría');
  });
});

/** El comando sugerido, por el parser de verdad y sin ejecutarlo: existe y acepta todo lo que lleva. */
async function parses(command: string): Promise<boolean> {
  const words = command.split(' ');
  const program = createProgram();
  let current = program;
  let ran = false;

  for (const word of words.slice(1)) {
    current = current.commands.find((one) => one.name() === word) ?? current;
  }

  current.action(() => {
    ran = true;
  });
  await program.parseAsync(['node', ...words]);

  return ran;
}

it('los comandos sugeridos existen y se pueden correr tal cual', async () => {
  const down = async (): Promise<never> => {
    throw new Error('ARCA contestó un error.');
  };
  const records = [
    voucherC(20, '2026-02-01'),
    voucherC(23, '2026-03-01'),
    voucherE(1, '2026-04-01', { cotizacion: undefined }),
    voucherE(3, '2026-05-01'),
  ];
  const summaries = await Promise.all([
    summaryOf(records, { commandEnvironment: 'produccion', confirmation: 'falta-importar' }),
    summaryOf(records, { arca: arcaWith([{ numero: 900, puntoVenta: 3, tipo: 11 }]), confirmation: 'sin-preguntar' }),
    summaryOf(records, {
      anterior: true,
      arca: { exportPointsOfSale: down, lastNumber: down, pointsOfSale: down },
      confirmation: 'sin-preguntar',
    }),
    summaryOf(records, { environment: 'testing' }),
    summaryOf([], { now: new Date('2027-01-10T15:00:00Z') }),
  ]);
  const commands = summaries.flatMap(({ cerrado, faltantes }) => [
    ...faltantes.map(({ comando }) => comando),
    ...(cerrado ? [cerrado.comando] : []),
  ]);

  expect(new Set(commands.map((command) => command.split(' ')[1]))).toEqual(
    new Set(['comprobantes', 'consultar', 'parametros', 'resumen', 'ultimos']),
  );

  for (const command of commands) {
    expect(await parses(command), command).toBe(true);
  }
});

describe('salida dorada', () => {
  async function golden(name: string, ...args: readonly string[]): Promise<void> {
    const { columns } = process.stdout;

    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 80;

    try {
      const { code, stderr, stdout } = await resumen(...args);

      await expect(
        [
          `$ arcli resumen --produccion ${args.join(' ')}`.trim(),
          `exit: ${code}`,
          '--- stdout ---',
          stdout,
          '--- stderr ---',
          stderr,
        ].join('\n'),
      ).toMatchFileSnapshot(`../../__tests__/__golden__/${name}.txt`);
    } finally {
      process.stdout.columns = columns;
    }
  }

  beforeEach(saveAll);

  it('resumen: el --json', () => golden('resumen', '--todo-importado', '--json'));

  it('resumen-texto', () => golden('resumen-texto', '--todo-importado'));

  it('resumen-incompleto-texto: falta una factura y nadie confirmó lo de la web', async () => {
    arcaSays({ 11: 3, 13: 1 });
    await golden('resumen-incompleto-texto');
  });

  it('resumen-incompleto: el --json', async () => {
    arcaSays({ 11: 3, 13: 1 });
    await golden('resumen-incompleto', '--json');
  });

  it('resumen-inscripto-texto', async () => {
    arcaSays({ 11: 2, 13: 1 }, INSCRIPTO);
    await golden('resumen-inscripto-texto', '--todo-importado');
  });
});
