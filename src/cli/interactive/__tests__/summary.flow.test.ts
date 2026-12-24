import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { visibleWidth } from '../../../ui';
import { arca, run, seen, usePendingCommands } from '../../commands/__tests__/pendientes.fixture';
import { arcaSays, DOWN, ENTER, ESC, saveAll, seedCategoriesTable } from '../../commands/__tests__/resumen.fixture';
import { runImportVouchersFlow } from '../import-vouchers.flow';
import { createInteractiveSession } from '../session';
import { runSummaryQuery } from '../summary.flow';

/**
 * "Cuánto te queda del tope del monotributo" en el asistente, contra el ARCA falso y la base de verdad, el 18/11/2026,
 * con las preguntas reales y teclas.
 */

/** Lo que se aprieta en cada pregunta, y lo que se preguntó con sus opciones. */
const terminal = vi.hoisted(() => ({ asked: [] as string[], keys: [] as string[] }));

vi.mock('../list-select', async (original) => {
  const real = await original<typeof import('../list-select')>();

  return {
    ...real,
    listSelect: ((
      config: { readonly choices: ReadonlyArray<{ name?: string }>; readonly message: string },
      context: object = {},
    ) => {
      const input = new PassThrough();
      const keys = terminal.keys.shift();

      terminal.asked.push(
        `${config.message} [${config.choices.map(({ name }) => (name ?? '').replace(/^\S+ /, '')).join(' | ')}]`,
      );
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

vi.mock('../import-vouchers.flow', () => ({ runImportVouchersFlow: vi.fn() }));

usePendingCommands();

/** "No, todos salieron de acá". */
const ALL_HERE = `${DOWN}${ENTER}`;
/** Volver desde "¿Y ahora?". */
const LEAVE = ESC;
/** "Sí, también por fuera" y "No, o no estoy seguro". */
const MISSING = [ENTER, ENTER];

let output = '';

beforeEach(() => {
  terminal.asked = [];
  terminal.keys = [];
  output = '';
  vi.mocked(runImportVouchersFlow).mockReset().mockResolvedValue(false);
  seedCategoriesTable();
  arcaSays({ 11: 2, 13: 1 });
});

afterEach(() => {
  expect(terminal.keys).toEqual([]);
});

/** Corre la opción con esas teclas y devuelve lo que escribió, en una línea por bloque. */
async function assistant(keys: readonly string[], options: { readonly testing?: boolean } = {}): Promise<string> {
  terminal.keys = [...keys];
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;

  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);

    return true;
  });

  try {
    await runSummaryQuery(createInteractiveSession(options.testing ? { testing: true } : { produccion: true }));
  } finally {
    spy.mockRestore();
  }

  return seen({ code: 0, stderr: '', stdout: output });
}

const questions = () => terminal.asked.map((question) => question.split(' [')[0]);
const nextActions = () => terminal.asked.filter((question) => question.startsWith('¿Y ahora?'));

describe('completo', () => {
  it('pregunta, muestra el resumen con su comando y ofrece el período anterior', async () => {
    await saveAll();

    const shown = await assistant([ALL_HERE, LEAVE]);

    expect(questions()).toEqual([expect.stringContaining('del 19/11/2025 al 18/11/2026'), '¿Y ahora?']);
    expect(shown).toContain('Total $ 1.749.999,50');
    expect(shown).toContain('Te quedan');
    expect(shown).toContain('Función experimental.');
    expect(shown).toContain('arcli resumen --todo-importado --produccion');
    expect(nextActions()[0]).toContain('[Ver el período anterior]');
  });

  it('el mismo contenido que el comando', async () => {
    await saveAll();

    const command = seen(await run('resumen', '--produccion', '--todo-importado'));

    expect(await assistant([ALL_HERE, LEAVE])).toContain(command);
  });

  it('entra en una terminal de 50 columnas', async () => {
    await saveAll();
    arcaSays({ 11: 3, 13: 1 });
    const { columns } = process.stdout;

    process.stdout.columns = 50;

    try {
      await assistant([...MISSING, LEAVE]);
    } finally {
      process.stdout.columns = columns;
    }

    // Sin las respuestas, que las parte la terminal como en el resto del asistente, ni el comando para copiar.
    const lines = output.split('\n').filter((line) => !line.includes('✔') && !line.includes('arcli resumen'));

    expect(Math.max(...lines.map(visibleWidth))).toBeLessThanOrEqual(50);
  });
});

describe('incompleto', () => {
  it('dice qué falta con su comando y ofrece importar; al volver sin importar, no pregunta de nuevo', async () => {
    await saveAll();

    const shown = await assistant([...MISSING, ENTER, LEAVE]);

    expect(shown).not.toContain('Te quedan');
    expect(shown).toContain('arcli comprobantes importar emitidos.csv --produccion');
    expect(shown).toContain('arcli resumen --produccion');
    expect(shown).not.toContain('--todo-importado');
    expect(nextActions()[0]).toContain('[Importar de ARCA | Ver el período anterior]');
    expect(runImportVouchersFlow).toHaveBeenCalledWith(expect.anything(), 'Volver al resumen');
    expect(questions()).toHaveLength(4);
  });

  it('después de importar vuelve a preguntar y calcula de nuevo', async () => {
    await saveAll();
    vi.mocked(runImportVouchersFlow).mockResolvedValue(true);

    const shown = await assistant([...MISSING, ENTER, ALL_HERE, LEAVE]);

    expect(shown).toContain('Te quedan');
  });

  it('si ARCA da un error, el total es parcial y dice cuál', async () => {
    await saveAll();
    arca().respond(() => ({ cuerpo: '<html/>', estado: 500 }));

    const shown = await assistant([ALL_HERE, LEAVE]);

    expect(shown).toContain('Total parcial');
    expect(shown).toContain('ARCA no dio');
    expect(shown).not.toContain('Te quedan');
  });

  it('en testing no pregunta ni consulta ARCA, y manda a producción', async () => {
    const shown = await assistant([LEAVE], { testing: true });

    expect(questions()).toEqual(['¿Y ahora?']);
    expect(shown).toContain('arcli resumen --produccion');
    expect(nextActions()[0]).not.toContain('Importar');
    expect(arca().requests).toEqual([]);
  });
});

describe('período anterior', () => {
  it('pregunta por sus fechas, lo muestra con su comando y deja volver al que está en curso', async () => {
    await saveAll();

    const shown = await assistant([ALL_HERE, ENTER, ALL_HERE, LEAVE]);

    expect(questions()[2]).toContain('del 01/07/2025 al');
    expect(shown).toContain('arcli resumen --anterior --todo-importado --produccion');
    expect(nextActions()[1]).toContain('[Ver el período en curso]');
  });
});

describe('Esc', () => {
  it('en la primera pregunta vuelve a Consultas sin mostrar nada', async () => {
    expect(await assistant([ESC])).not.toContain('Total');
    expect(questions()).toHaveLength(1);
    expect(arca().requests).toEqual([]);
  });

  it('en la segunda vuelve a la primera, sin afirmar nada', async () => {
    await saveAll();

    const shown = await assistant([ENTER, ESC, ENTER, ENTER, LEAVE]);

    expect(questions()[2]).toBe(questions()[0]);
    expect(shown).not.toContain('Te quedan');
  });

  it('en las preguntas del período anterior deja el resumen que estaba', async () => {
    await saveAll();

    const shown = await assistant([ALL_HERE, ENTER, ENTER, ESC, ESC, LEAVE]);

    expect(shown).not.toContain('--anterior --todo-importado');
    expect(nextActions()).toHaveLength(2);
  });
});
