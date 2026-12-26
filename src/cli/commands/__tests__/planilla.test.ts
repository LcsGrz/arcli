import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { createProgram } from '../../program';

import {
  configDirectory,
  emissionCalls,
  runBilling,
  runExport,
  type RunOptions,
  useEmissionSequence,
  writeInput,
} from './emission-sequence.fixture';

/** Facturar desde una planilla: `arcli planilla` y `--cargar planilla.csv`, con un ARCA falso. Datos inventados. */

vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));

useEmissionSequence();

const HEADER = 'Cliente;Monto;Descripción;Fecha;Servicio desde;Servicio hasta;Vencimiento';
/** Lo que se factura es de servicios: lo dice el flag, como en cualquier lote. */
const FLAGS = ['--cs', '--ir-cf'];

function spreadsheet(...lines: readonly string[]): string {
  const path = join(configDirectory(), 'planilla.csv');

  writeFileSync(path, lines.join('\r\n'), 'utf8');

  return path;
}

const load = (path: string, args: readonly string[], options: RunOptions = {}) =>
  runBilling(['--cargar', path, ...FLAGS, ...args], options);
const plain = (text: string) => stripAnsi(text).replace(/[│┃╭╮╰╯─\s]+/g, ' ');

describe('--cargar planilla.csv', () => {
  it('le manda a ARCA lo mismo que el JSON', async () => {
    const fromSpreadsheet = await load(
      spreadsheet(
        HEADER,
        'consumidor final;"1.500,50";Diseño;18/11/2026;01/10/2026;31/10/2026;28/11/2026',
        '12.345.678;2000;;;;;',
      ),
      ['--emitir', '--json'],
      { json: true },
    );
    const fromJson = await load(
      writeInput([
        {
          descripcion: 'Diseño',
          fechaComprobante: '18/11/2026',
          montoTotal: 1500.5,
          servicioDesde: '01/10/2026',
          servicioHasta: '31/10/2026',
          tipoDocumento: 'consumidor-final',
          vencimientoPago: '28/11/2026',
        },
        { montoTotal: 2000, numeroDocumento: 12345678, tipoDocumento: 'dni' },
      ]),
      ['--emitir', '--json'],
      { json: true },
    );

    expect(fromSpreadsheet.sent).toHaveLength(2);
    expect(fromSpreadsheet.sent).toEqual(fromJson.sent);
    expect(fromSpreadsheet.sent[0]).toMatchObject({ FchServDesde: '20261001', ImpTotal: 1500.5 });
  });

  it('con errores no emite ninguna, y dice la fila y la columna de todos, también los de las reglas de siempre', async () => {
    const run = await load(
      spreadsheet(
        HEADER,
        'consumidor final;1000;;;;;',
        'consumidor final;1500.50;;;;;',
        ';;;;;;',
        'nadie;1000;;;;;',
        'consumidor final;1000;;;31/10/2026;01/10/2026;',
      ),
      ['--emitir', '--json'],
      { json: true },
    );
    const error = JSON.parse(run.stderr) as { detalles: { comprobantes: unknown[] }; error: string };

    expect(emissionCalls(run)).toEqual([]);
    expect(error).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: {
        comprobantes: [
          { fila: 3, indice: 2 },
          { codigo: 'CLIENT_NOT_FOUND', fila: 5, indice: 3 },
          { fila: 6, indice: 4 },
        ],
      },
    });
    expect(error.error).toContain('3 de 4 comprobantes del lote tienen errores. No se emitió ninguno.');
    expect(error.error).toContain('\nFila 3: columna "Monto": "1500.50" no es válido: usá coma para los decimales.');
    expect(error.error).toContain('\nFila 5: columna "Cliente": ');
    expect(error.error).toContain('\nFila 6: La fecha de inicio de servicio no puede ser posterior');
  });

  it('--revisar dice la fila de cada error', async () => {
    const path = spreadsheet(HEADER, 'consumidor final;1000;;;;;', 'consumidor final;x;;;;;');
    const text = plain((await load(path, ['--revisar'])).stdout);

    expect(text).toContain('1 tiene errores: la fila 3.');

    const review = await load(path, ['--revisar', '--json'], { json: true });

    expect(JSON.parse(review.stdout)).toMatchObject({
      comprobantes: [{ estado: 'valido' }, { fila: 3, indice: 2 }],
    });
  });

  it('avisa una vez qué columna no se usa', async () => {
    const path = spreadsheet('Cliente;Monto;Notas', ...Array(2).fill('consumidor final;10;urgente'));
    const run = await load(path, ['--previsualizar']);
    const inJson = await load(path, ['--previsualizar', '--json'], { json: true });

    expect(plain(run.stderr).match(/La columna "Notas" no es de la planilla/g)).toHaveLength(1);
    expect(JSON.parse(inJson.stdout)).toMatchObject([
      { avisos: [expect.stringContaining('"Notas"')] },
      { avisos: [expect.stringContaining('"Notas"')] },
    ]);
  });

  it('una columna que cambia la factura es error, y no se emite nada', async () => {
    const path = spreadsheet('Cliente;Monto;Moneda', 'consumidor final;10;USD');
    const run = await load(path, ['--emitir']);

    expect(emissionCalls(run)).toEqual([]);
    expect(plain(run.stderr)).toContain('La planilla no lleva una columna "Moneda".');
  });

  describe('con una fila en blanco en el medio, todo nombra la fila', () => {
    const three = () =>
      spreadsheet('Cliente;Monto', 'consumidor final;1000', ';', 'consumidor final;2000', 'consumidor final;3000');

    it('un lote cortado en el segundo', async () => {
      const run = await load(three(), ['--emitir', '--json'], { arca: ['A', 'sin numero'], json: true });
      const error = JSON.parse(run.stderr) as { error: string };

      expect(run.sent).toHaveLength(1);
      expect(error).toMatchObject({ detalles: { fallo: 2, fila: 4, sinProcesar: [2, 3] } });
      expect(error.error).toContain('El lote se interrumpió en el comprobante de la fila 4: LoginFault');
      expect(error.error).toContain('Sin procesar: las filas 4 y 5.');
      expect(error.error).not.toContain('#');
    });

    it('el que quedó sin confirmar', async () => {
      const run = await load(three(), ['--emitir'], { arca: ['A', 'incierta'] });
      const error = plain(run.stderr);

      expect(error).toContain('El de la fila 4 puede haberse emitido');
      expect(error).toContain('Sin procesar: la fila 5.');
      expect(error).not.toMatch(/#\d/);
    });

    it('el resultado: el resumen y el título de cada uno', async () => {
      const run = await load(three(), ['--emitir'], { arca: ['A', 'R', 'A'] });
      const output = plain(run.stdout);

      expect(output).toContain('1 tuvo problemas: la fila 4.');
      expect(output).toMatch(/FACTURA C · FILA 2 .*FACTURA C · FILA 4 .*FACTURA C · FILA 5/i);
      expect(output).not.toMatch(/#\d/);
    });

    it('--revisar y el aviso de dos iguales', async () => {
      const row = '12.345.678;1000';
      const run = await load(spreadsheet('Cliente;Monto', row, ';', row), ['--revisar']);
      const output = plain(run.stdout);

      expect(output).toContain('1 tiene avisos: la fila 4.');
      expect(output).toContain('El comprobante de la fila 2 de este lote es igual');
      expect(output).not.toMatch(/#\d/);
    });
  });

  it('dos filas iguales: el aviso de siempre', async () => {
    const row = '12.345.678;1000;;;;;';
    const run = await load(spreadsheet(HEADER, row, row), ['--previsualizar', '--json'], { json: true });
    const [, second] = JSON.parse(run.stdout) as Array<{ avisos?: string[] }>;

    expect(second?.avisos?.join(' ')).toMatch(/igual/);
  });

  it('en otro comprobante, y con un Excel, dice qué hacer', async () => {
    const path = spreadsheet(HEADER, 'consumidor final;1000;;;;;');
    const inNote = await runBilling(['--cargar', path], { shortcut: 'ncc' });
    const inExport = await runExport(['--cargar', path]);
    const excel = await load('facturas.xlsx', []);

    expect(plain(inNote.stderr)).toContain('La planilla sirve para facturas A, B y C');
    expect(plain(inExport.stderr)).toContain('La planilla sirve para facturas A, B y C');
    expect(plain(excel.stderr)).toContain('Es un Excel, y ARCLI lee la planilla en CSV.');
    expect(plain((await load('no-existe.csv', [])).stderr)).toContain('no existe');
  });
});

describe('arcli planilla', () => {
  const create = async (...args: readonly string[]) => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

    try {
      await createProgram().parseAsync(['node', 'arcli', 'planilla', ...args]);

      return plain(write.mock.calls.map(([text]) => String(text)).join(''));
    } finally {
      write.mockRestore();
    }
  };

  it('crea el modelo y no pisa uno que ya está sin --reemplazar', async () => {
    const path = join(configDirectory(), 'modelo.csv');

    expect(await create(path)).toContain('arcli fc --cargar');
    expect(readFileSync(path, 'utf8')).toMatch(/^\uFEFFCliente;Monto;.*\r\nEJEMPLO: /);

    writeFileSync(path, 'lo mío');
    await expect(create(path)).rejects.toMatchObject({ code: 'FILE_REPLACE_CONFIRMATION' });
    expect(readFileSync(path, 'utf8')).toBe('lo mío');

    await create(path, '--reemplazar');
    expect(readFileSync(path, 'utf8')).toContain('EJEMPLO: ');
  });

  it('el archivo tiene que terminar en .csv', async () => {
    await expect(create('facturas.xlsx')).rejects.toThrow('tiene que terminar en .csv');
  });
});
