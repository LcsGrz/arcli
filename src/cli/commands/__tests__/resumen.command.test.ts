import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  arcaWith,
  limitOf,
  summaryOf,
  voucherC,
  voucherE,
} from '../../../modules/billed-summary/__tests__/billed-summary.fixtures';
import { EXPERIMENTAL_NOTICE } from '../../../modules/billed-summary/billed-summary.presenter';
import { FileMonotributoStore } from '../../../services/files/monotributo-file-store';
import { ESC } from '../../interactive/__tests__/keyed-list-select';
import { createProgram } from '../../program';

import { base, emitted, invoiceC } from './comprobantes.importar.fixture';
import { arca, location, type Run, run, seen, usePendingCommands, writeConfig } from './pendientes.fixture';
import { arcaSays, D, DOWN, ENTER, INSCRIPTO, save, saveAll, seedCategoriesTable, UP } from './resumen.fixture';

/**
 * `arcli resumen`, el comando entero contra el ARCA falso, el 18/11/2026: lo que se le pregunta a ARCA y a la persona, el
 * `--json` y el texto. Los casos de qué falta están en src/modules/billed-summary/__tests__.
 */

/** Lo que se aprieta en cada pregunta, y lo que se preguntó. */
const terminal = vi.hoisted(() => ({ asked: [] as string[], keys: [] as string[] }));

vi.mock('../../interactive/list-select', async (original) =>
  (await import('../../interactive/__tests__/keyed-list-select')).keyedListSelect(await original(), terminal),
);

usePendingCommands();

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
  seedCategoriesTable();
  arcaSays({ 11: 2, 13: 1 });
});

describe('completo', () => {
  it('el --json', async () => {
    await saveAll();

    expect(jsonOf(await resumen('--todo-importado', '--json'))).toEqual({
      anterior: false,
      avisos: [
        EXPERIMENTAL_NOTICE,
        'La cuota del monotributo vence el 20/11.',
        expect.stringContaining('Es una estimación'),
        expect.stringContaining('superficie'),
      ],
      cantidad: 3,
      categoria: 'D',
      comparacion: {
        aviso: 'No se compara con un año antes: no hay comprobantes guardados del 01/01/2025 al 18/11/2025.',
        clientesNuevos: null,
        diferencia: null,
        faltantes: [],
        motivo: 'anterior-sin-comprobantes',
        periodo: { desde: '2025-01-01', hasta: '2025-11-18' },
        porcentaje: null,
        total: null,
      },
      completo: true,
      cuit: 20111111112,
      entorno: 'produccion',
      faltantes: [],
      mejorCliente: null,
      periodo: { cierre: '2026-12-31', desde: '2026-01-01', hasta: '2026-11-18' },
      porcentaje: expect.any(Number),
      posteriores: { cantidad: 0, total: 0 },
      // (1.000.000 - 250.000,50) / 6, de mayo a octubre; noviembre y diciembre suman uno cada uno.
      proyeccion: {
        categoria: 'A',
        mesDelTope: null,
        mesesPromediados: 6,
        promedioMensual: 124_999.92,
        resultado: 'no-se-pasa',
        total: 1_999_999.34,
      },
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

  it('pasado del tope: la estimación va sin mes', async () => {
    await saveAll();
    writeConfig({ monotributo: { tope: 1_000_000 } });

    const text = seen(await resumen('--todo-importado'));

    expect(text).toMatch(/Te pasaste por \$ 749\.999,50/);
    expect(text).toContain('cerrarías el 31/12/2026 con $ 1.999.999,34. Por lo facturado');
    expect(text).not.toContain('Estimación');
  });

  it('a este ritmo se pasa: el mes va en la ficha y los datos, en el aviso', async () => {
    await saveAll();
    // Noviembre cierra en 1.874.999,42 y diciembre, en 1.999.999,34.
    writeConfig({ monotributo: { tope: 1_900_000 } });

    const text = seen(await resumen('--todo-importado'));

    expect(text).toContain('Estimación Pasarías el tope de `monotributo.tope` en 12/2026');
    expect(text).toContain('al ritmo de los últimos 6 meses completos ($ 124.999,92 por mes)');
  });

  it('con pocos meses no estima, y dice por qué', async () => {
    await save(emitted(invoiceC(1, { fecha: '2026-10-05', total: 100_000_000 })));
    arcaSays({ 11: 1 });

    const text = seen(await resumen('--todo-importado'));

    expect(text).toContain('hacen falta al menos 3 meses completos desde tu primer comprobante y hay 0.');
    expect(text).not.toContain('Estimación');
  });
});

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

describe('contra un año antes', () => {
  const acme = { receptorNumeroDocumento: '30711111111', receptorTipoDocumento: 80 };
  const saveTwoYears = () =>
    save(
      emitted(invoiceC(1, { fecha: '2025-03-10', total: 80_000_000 }), { ...acme, receptorNombre: 'ACME S.A.' }),
      emitted(invoiceC(2, { fecha: '2026-03-10', total: 75_000_000 }), acme),
      emitted(invoiceC(3, { fecha: '2026-10-05', total: 25_000_000 }), {
        receptorNombre: 'Globex SRL',
        receptorNumeroDocumento: '30722222222',
        receptorTipoDocumento: 80,
      }),
    );

  beforeEach(() => arcaSays({ 11: 3 }));

  it('la diferencia, el mejor cliente y los nuevos, sin tocar el tope', async () => {
    await saveTwoYears();

    const text = seen(await resumen('--todo-importado'));

    expect(text).toMatch(/Un año antes \$ 800\.000 .*Diferencia \$ 200\.000 más \(25%\)/);
    // Guardado sin el nombre y sin estar en la agenda: el documento.
    expect(text).toMatch(/Mejor cliente CUIT 30-71111111-1 .*Le facturaste \$ 750\.000 \(75% del total\)/);
    expect(text).toMatch(/Clientes nuevos 1 /);
    expect(text).toContain('Te quedan');
  });

  it('el nombre que falta sale de la agenda', async () => {
    await saveTwoYears();
    await run('clientes', 'agregar', '--cuit', '30711111111', '--nombre', 'Acme de la agenda');

    expect(jsonOf(await resumen('--todo-importado', '--json'))).toMatchObject({
      mejorCliente: { nombre: 'Acme de la agenda', numeroDocumento: 30711111111 },
    });
  });

  it('un hueco de antes: el tope sale igual y dice cuál falta', async () => {
    await save(
      emitted(invoiceC(1, { fecha: '2025-03-10' })),
      emitted(invoiceC(3, { fecha: '2025-06-10' })),
      emitted(invoiceC(4, { fecha: '2026-03-10' })),
    );
    arcaSays({ 11: 4 });

    const text = seen(await resumen('--todo-importado'));

    expect(text).toContain('No se compara con un año antes: no está comprobado');
    expect(text).toContain('factura C 2 del pv 3: `arcli consultar fc 2 --pv 3 --produccion`');
    expect(text).toContain('Te quedan');
    expect(text).not.toContain('Diferencia');
  });

  it('salida dorada', async () => {
    await saveTwoYears();
    await golden('resumen-un-ano-antes-texto', '--todo-importado');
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

describe('la categoría del padrón queda guardada', () => {
  const file = () => join(location().dataDirectory, 'monotributo.json');
  const savedCategory = () => (JSON.parse(readFileSync(file(), 'utf8')) as { tuCategoria?: unknown }).tuCategoria;
  const category = (letra: string | null) => ({
    consultadaEl: '20261118',
    cuit: location().cuit,
    entorno: 'produccion',
    letra,
  });

  it('la letra, o `null` si no tiene', async () => {
    await resumen('--json');
    expect(savedCategory()).toEqual(category('D'));

    arcaSays({}, INSCRIPTO);
    await resumen('--json');
    expect(savedCategory()).toEqual(category(null));
  });

  it('si el padrón falla o es testing, queda la que estaba', async () => {
    await resumen('--json');
    arcaSays({}, null);
    vi.setSystemTime(new Date('2026-11-20T15:00:00Z'));
    await resumen('--json');
    await run('resumen', '--testing', '--json');

    expect(savedCategory()).toEqual(category('D'));
  });

  it('si no se puede escribir, el resumen sale igual', async () => {
    await saveAll();

    const expected = jsonOf(await resumen('--todo-importado', '--json'));
    const write = vi.spyOn(FileMonotributoStore.prototype, 'saveOwnCategory').mockImplementation(() => {
      throw new Error('disco lleno');
    });

    expect(jsonOf(await resumen('--todo-importado', '--json'))).toEqual(expected);
    expect(write).toHaveBeenCalledOnce();
  });

  it('el aviso de la vista previa usa esa categoría', async () => {
    // Los que faltan para el tope de la D, menos un peso.
    const total = limitOf('D') - 100;
    const preview = async () =>
      seen(await run('fc', '--cp', '--cfinal', '-m', '2', '--produccion', '--previsualizar', '--json'));

    writeConfig({ verificarFce: false });
    await save(emitted(invoiceC(1, { fecha: '2026-03-10', total })));
    expect(await preview()).not.toContain('Pasa el tope');

    await resumen('--json');
    expect(await preview()).toContain('Pasa el tope de tu categoría, la D,');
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

describe('las fechas del monotributo', () => {
  const QUOTA = 'La cuota del monotributo vence el 20/11.';
  const avisos = async () => jsonOf(await resumen('--todo-importado', '--json')).avisos as readonly string[];

  it('a quien ARCA da por monotributista, en el texto y en `avisos`, también sin la condición en la config', async () => {
    await saveAll();

    expect(await avisos()).toContain(QUOTA);
    expect(seen(await resumen('--todo-importado'))).toContain(QUOTA);
  });

  it('en enero van las dos, y la recategorización antes del período que cuenta', async () => {
    vi.setSystemTime(new Date('2027-01-18T15:00:00Z'));
    await saveAll();

    const shown = await avisos();
    const at = shown.indexOf('Hasta el 05/02 podés recategorizarte.');

    expect(shown[at - 1]).toBe('La cuota del monotributo vence el 20/01.');
    expect(shown[at + 1]).toContain('arcli resumen --anterior');
  });

  it('a un responsable inscripto según ARCA, no, diga lo que diga la config', async () => {
    writeConfig({ emisor: { condicionIva: 'responsable-monotributo' } });
    arcaSays({ 11: 2, 13: 1 }, INSCRIPTO);
    await saveAll();

    expect(await avisos()).not.toContain(QUOTA);
  });

  it('si el padrón no contesta, vale la config', async () => {
    arcaSays({ 11: 2, 13: 1 }, null);
    await saveAll();

    expect(await avisos()).not.toContain(QUOTA);
    writeConfig({ emisor: { condicionIva: 'responsable-monotributo' } });
    expect(await avisos()).toContain(QUOTA);
  });

  it('en testing no, y `config establecer monotributo.avisos no` las apaga', async () => {
    await saveAll();
    writeConfig({ emisor: { condicionIva: 'responsable-monotributo' } });

    expect(seen(await run('resumen', '--testing'))).not.toContain('monotributo vence');
    expect((await run('config', 'establecer', 'monotributo.avisos', 'no')).code).toBe(0);
    expect(await avisos()).not.toContain(QUOTA);
  });
});
