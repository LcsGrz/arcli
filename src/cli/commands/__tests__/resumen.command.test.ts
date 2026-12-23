import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { readTag } from '../../../testing/arca-soap';
import { confirm } from '../../interactive/prompts';
import { createProgram } from '../../program';

import { base, emitted, invoiceC, store } from './comprobantes.importar.fixture';
import { arca, location, plain, type Run, run, seen, usePendingCommands, writeConfig } from './pendientes.fixture';
import { CTRL_C } from './pendientes.reintentar.fixture';

/**
 * `arcli resumen`, el comando entero contra el ARCA falso, el 18/11/2026: lo que se le pregunta a ARCA y a la persona, el
 * `--json` y el texto. Los casos de qué falta están en src/modules/billed-summary/__tests__.
 */

vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands();

const D =
  '<datosMonotributo><categoriaMonotributo><descripcionCategoria>D LOCACIONES DE SERVICIOS</descripcionCategoria><idCategoria>1</idCategoria><periodo>202508</periodo></categoriaMonotributo><impuesto><idImpuesto>20</idImpuesto><descripcionImpuesto>MONOTRIBUTO</descripcionImpuesto></impuesto></datosMonotributo>';
const INSCRIPTO =
  '<datosRegimenGeneral><impuesto><idImpuesto>30</idImpuesto><descripcionImpuesto>IVA</descripcionImpuesto></impuesto></datosRegimenGeneral>';

/** ARCA: el punto de venta 3, con esos últimos números por tipo, y lo que dice el padrón (`null`, falla). */
function arcaSays(lastNumbers: Readonly<Record<number, number>>, padron: string | null = D): void {
  const answers: Readonly<Record<string, (body: string) => string>> = {
    FECompUltimoAutorizado: (body) =>
      `<FECompUltimoAutorizadoResult><CbteNro>${lastNumbers[Number(readTag(body, 'CbteTipo'))] ?? 0}</CbteNro></FECompUltimoAutorizadoResult>`,
    FEParamGetPtosVenta: () =>
      '<FEParamGetPtosVentaResult><ResultGet><PtoVenta><Nro>3</Nro><EmisionTipo>CAE</EmisionTipo><Bloqueado>N</Bloqueado><FchBaja>NULL</FchBaja></PtoVenta></ResultGet></FEParamGetPtosVentaResult>',
    getPersona_v2: () =>
      `<personaReturn><datosGenerales><estadoClave>ACTIVO</estadoClave></datosGenerales>${padron ?? ''}</personaReturn>`,
  };

  arca().respond((operation, _call, body) => {
    if (operation === 'getPersona_v2' && padron === null) {
      return { cuerpo: soapFault('Server', 'Servicio no disponible'), estado: 500 };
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

/** Hay una terminal, y contesta eso. */
function answers(...replies: readonly boolean[]): void {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
  replies.forEach((reply) => vi.mocked(confirm).mockResolvedValueOnce(reply));
}

beforeEach(() => {
  // Ya se consultó una vez la página de categorías: vale la tabla incluida, sin salir a la red.
  writeFileSync(join(location().dataDirectory, 'monotributo.json'), JSON.stringify({ primeraConsulta: '20261101' }));
  arcaSays({ 11: 2, 13: 1 });
});

// Tests primero: pasan a `it` con la implementación.
describe('completo', () => {
  it.fails('el --json', async () => {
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

  it.fails('el texto, y la base queda igual', async () => {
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
    expect(confirm).not.toHaveBeenCalled();
  });

  it.fails('pasado del tope', async () => {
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
  it.fails('ARCA tiene una más: el total es parcial y dice cuál falta, con su comando', async () => {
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

  it.fails.each([
    ['sin terminal', []],
    ['con --json', ['--json']],
  ])('%s y sin --todo-importado, no pregunta y no lo da por completo', async (_name, args) => {
    await saveAll();

    if (args.length > 0) {
      answers(false);
    }

    const result = await resumen(...args);

    expect(confirm).not.toHaveBeenCalled();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('arcli resumen --todo-importado --produccion');
    expect(result.stdout).not.toContain('Te quedan');
  });

  it.fails('en testing, nunca, y no consulta ARCA', async () => {
    const result = await run('resumen', '--todo-importado', '--testing');

    expectNoLimitInText(result);
    expect(seen(result)).toContain('`arcli resumen --produccion`');
    expect(arca().requests).toEqual([]);
  });
});

describe('en una terminal pregunta por lo hecho en otro lado', () => {
  it.fails.each([
    ['todo con ARCLI', [false], true],
    ['por fuera, ya importado', [true, true], true],
    ['por fuera, sin importar', [true, false], false],
  ])('%s', async (_name, replies, complete) => {
    await saveAll();
    answers(...replies);

    const result = await resumen();

    expect(plain(vi.mocked(confirm).mock.calls[0]?.[0] ?? '')).toContain('entre el 19/11/2025 y el 18/11/2026');
    expect(vi.mocked(confirm).mock.calls.map((call) => call[4]?.defaultAnswer)).toEqual(
      [true, false].slice(0, replies.length),
    );
    expect(seen(result).includes('Te quedan')).toBe(complete);

    if (!complete) {
      expect(seen(result)).toContain('arcli comprobantes importar emitidos.csv --produccion');
    }
  });

  it.fails('Ctrl+C no muestra nada', async () => {
    answers();
    vi.mocked(confirm).mockRejectedValueOnce(CTRL_C);

    expect(seen(await resumen())).not.toContain('Total');
  });
});

describe('sin tope', () => {
  it.fails('un inscripto: el total y el motivo', async () => {
    await saveAll();
    arcaSays({ 11: 2, 13: 1 }, INSCRIPTO);

    const result = await resumen('--todo-importado');

    expectNoLimitInText(result);
    expect(seen(result)).toContain('Total $ 1.749.999,50');
    expect(seen(result)).toContain('figurás como responsable inscripto');
  });

  it.fails('si el padrón falla: el total y el motivo', async () => {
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

it.fails('los comandos sugeridos existen y se pueden correr tal cual', async () => {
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
      arca: { lastNumber: down, pointsOfSale: down },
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

  it.fails('resumen: el --json', () => golden('resumen', '--todo-importado', '--json'));

  it.fails('resumen-texto', () => golden('resumen-texto', '--todo-importado'));

  it.fails('resumen-incompleto-texto: falta una factura y nadie confirmó lo de la web', async () => {
    arcaSays({ 11: 3, 13: 1 });
    await golden('resumen-incompleto-texto');
  });

  it.fails('resumen-incompleto: el --json', async () => {
    arcaSays({ 11: 3, 13: 1 });
    await golden('resumen-incompleto', '--json');
  });

  it.fails('resumen-inscripto-texto', async () => {
    arcaSays({ 11: 2, 13: 1 }, INSCRIPTO);
    await golden('resumen-inscripto-texto', '--todo-importado');
  });
});
