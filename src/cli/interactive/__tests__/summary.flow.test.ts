import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FileMonotributoStore } from '../../../services/files/monotributo-file-store';
import { visibleWidth } from '../../../ui';
import { emitted, invoiceC, vouchersFile } from '../../commands/__tests__/comprobantes.importar.fixture';
import {
  arca,
  location,
  run,
  seen,
  usePendingCommands,
  writeConfig,
} from '../../commands/__tests__/pendientes.fixture';
import { arcaSays, DOWN, ENTER, save, saveAll, seedCategoriesTable } from '../../commands/__tests__/resumen.fixture';
import { askDestinationFolder } from '../destination-folder';
import { runImportVouchersFlow } from '../import-vouchers.flow';
import { createInteractiveSession } from '../session';
import { runSummaryQuery } from '../summary.flow';

import { ESC } from './keyed-list-select';

/**
 * "Cuánto te queda del tope del monotributo" en el asistente, contra el ARCA falso y la base de verdad, el 18/11/2026,
 * con las preguntas reales y teclas.
 */

const terminal = vi.hoisted(() => ({ asked: [] as string[], keys: [] as Array<string | (() => string)> }));

vi.mock('../list-select', async (original) =>
  (await import('./keyed-list-select')).keyedListSelect(await original(), terminal),
);

vi.mock('../destination-folder', () => ({ askDestinationFolder: vi.fn() }));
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
async function assistant(
  keys: ReadonlyArray<string | (() => string)>,
  options: { readonly testing?: boolean } = {},
): Promise<string> {
  terminal.keys = [...keys];
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;

  // Los errores van a stderr: en una terminal se ven en la misma pantalla.
  const spies = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      output += String(chunk);

      return true;
    }),
  );

  try {
    await runSummaryQuery(createInteractiveSession(options.testing ? { testing: true } : { produccion: true }));
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }

  return seen({ code: 0, stderr: '', stdout: output });
}

const questions = () => terminal.asked.map((question) => question.split(' [')[0]);
const nextActions = () => terminal.asked.filter((question) => question.includes('¿Y ahora?'));

describe('completo', () => {
  it('pregunta, muestra el resumen con su comando y ofrece el período anterior', async () => {
    await saveAll();

    const shown = await assistant([ALL_HERE, LEAVE]);

    expect(questions()).toEqual([
      expect.stringContaining('del 19/11/2025 al 18/11/2026'),
      expect.stringMatching(/^Te quedan \$ [\d.,]+\. ¿Y ahora\?$/),
    ]);
    expect(shown).toContain('Total $ 1.749.999,50');
    expect(shown).toContain('Te quedan');
    expect(shown).toContain('Función experimental.');
    expect(shown).toContain('arcli resumen --todo-importado --produccion');
    expect(nextActions()[0]).toContain('[Ver el período anterior | Exportar]');
  });

  it('guarda la categoría del padrón, como el comando', async () => {
    await assistant([ALL_HERE, LEAVE]);

    expect(new FileMonotributoStore(location().dataDirectory).readOwnCategory()).toMatchObject({
      environment: 'produccion',
      letter: 'D',
    });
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
    expect(nextActions()[0]).toContain('[Importar de ARCA | Ver el período anterior | Exportar]');
    expect(runImportVouchersFlow).toHaveBeenCalledWith(expect.anything(), 'Volver al resumen');
    expect(questions()).toHaveLength(4);
  });

  it('faltan varios seguidos que ningún comando trae juntos: ofrece importar', async () => {
    await saveAll();
    await save(emitted(invoiceC(44, { fecha: '2026-10-20' })));
    arcaSays({ 11: 60, 13: 1 });

    const shown = await assistant([ALL_HERE, LEAVE]);

    expect(shown).toContain('arcli comprobantes importar emitidos.csv --produccion');
    expect(shown).toContain('del 3 al 43');
    expect(nextActions()[0]).toContain('[Importar de ARCA | Ver el período anterior | Exportar]');
  });

  it('Esc en la pregunta, después de importar, vuelve a Consultas sin el resumen viejo', async () => {
    await saveAll();
    vi.mocked(runImportVouchersFlow).mockResolvedValue(true);

    await assistant([...MISSING, ENTER, ESC]);

    expect(nextActions()).toHaveLength(1);
  });

  it('si importar falla, muestra el error y el resumen sigue', async () => {
    await saveAll();
    vi.mocked(runImportVouchersFlow).mockRejectedValue(new Error('no se pudo leer el archivo'));

    const shown = await assistant([...MISSING, ENTER, LEAVE]);

    expect(shown).toContain('no se pudo leer el archivo');
    expect(nextActions()).toHaveLength(2);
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

    expect(questions()).toEqual(['Total parcial: $ 0. ¿Y ahora?']);
    expect(shown).toContain('arcli resumen --produccion');
    expect(nextActions()[0]).not.toContain('Importar');
    expect(arca().requests).toEqual([]);
  });
});

describe('el comando equivalente', () => {
  it('con producción como entorno por defecto no lleva el flag, y en testing sí', async () => {
    writeConfig({ entornoPorDefecto: 'produccion' });
    await saveAll();

    expect(await assistant([ALL_HERE, LEAVE])).toMatch(/arcli resumen --todo-importado(?! --)/);
    expect(await assistant([LEAVE], { testing: true })).toContain('arcli resumen --testing');
  });
});

describe('período anterior', () => {
  it('si no se puede ver, muestra el error y deja el que estaba', async () => {
    await saveAll();
    const breakData = () => {
      writeFileSync(vouchersFile(), 'esto no es una base de datos');

      return ALL_HERE;
    };

    const shown = await assistant([ALL_HERE, ENTER, breakData, LEAVE]);

    expect(shown).toContain('datos restaurar');
    expect(nextActions()).toHaveLength(2);
    expect(nextActions()[1]).toContain('Ver el período anterior');
  });

  it('pregunta por sus fechas, lo muestra con su comando y deja volver al que está en curso', async () => {
    await saveAll();

    const shown = await assistant([ALL_HERE, ENTER, ALL_HERE, LEAVE]);

    expect(questions()[2]).toContain('del 01/07/2025 al');
    expect(shown).toContain('arcli resumen --anterior --todo-importado --produccion');
    expect(nextActions()[1]).toContain('[Ver el período en curso | Exportar]');
  });
});

describe('exportar', () => {
  it('con Excel como primera opción, escribe lo mismo que el comando, lo muestra y vuelve a "¿Y ahora?"', async () => {
    await saveAll();

    const folder = join(location().dataDirectory, 'salida');

    mkdirSync(folder);
    vi.mocked(askDestinationFolder).mockResolvedValue(folder);

    const shown = await assistant([ALL_HERE, `${DOWN}${ENTER}`, ENTER, LEAVE]);
    const [name = ''] = readdirSync(folder);
    const file = join(folder, name);
    const written = readFileSync(file, 'utf8');

    expect(name).toBe('resumen-2026-01-01-a-2026-11-18.xlsx');
    expect(shown).toContain('--exportar');
    expect(nextActions()).toHaveLength(2);

    await run('resumen', '--todo-importado', '--produccion', '--exportar', file, '--reemplazar');
    expect(readFileSync(file, 'utf8')).toBe(written);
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
