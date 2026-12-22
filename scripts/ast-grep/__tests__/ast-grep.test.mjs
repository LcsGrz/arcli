import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { astGrepBinary, runAstGrep } from '../binary.mjs';
import { findMirrors, linesByFile } from '../report.mjs';

const CHECK = fileURLToPath(new URL('../check.mjs', import.meta.url));

const found = (file, line, name) => ({
  file,
  metaVariables: { single: { NAME: { text: name } } },
  range: { end: { line: line + 1 }, start: { line: line - 1 } },
});

// El lint corre solo en Linux: esto prueba en los tres sistemas que el binario anda sin su `postinstall`.
describe('binario de ast-grep', () => {
  it('corre el de la plataforma, sin scripts de instalación', () => {
    expect(runAstGrep(['--version'])).toEqual({ status: 0, stdout: expect.stringMatching(/^ast-grep \d+\.\d+\.\d+/) });
  });

  it('sin el paquete de la plataforma, dice cuál falta y qué hacer', () => {
    expect(() => astGrepBinary({ arch: 'mips', platform: 'linux' })).toThrow(/linux mips: corré `bun install`/);
  });
});

describe('lint:ast-grep', () => {
  let directory;
  const check = (code) => {
    writeFileSync(join(directory, 'ejemplo.ts'), code);
    return spawnSync(process.execPath, [CHECK, directory], { encoding: 'utf8' });
  };

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'arcli-ast-grep-'));
  });
  afterEach(() => rmSync(directory, { force: true, recursive: true }));

  it('falla con una coincidencia y dice la regla', () => {
    const { status, stdout } = check("console.log('hola');\n");

    expect(stdout).toContain('salida-console');
    expect(status).toBe(1);
  });

  it('pasa si no hay ninguna', () => {
    expect(check("export const text = 'sin CAE';\n").status).toBe(0);
  });
});

describe('reporte de ast-grep', () => {
  it('cruza la misma función entre familias, con y sin el nombre de la familia', () => {
    const kind = found('src/modules/billing/kinds.ts', 5, 'getVoucherKind');
    const exportKind = found('src/modules/export/kinds.ts', 9, 'getExportVoucherKind');

    expect(findMirrors([exportKind, kind])).toEqual([
      [
        { family: 'billing', file: kind.file, line: 5, lines: 3, name: 'getVoucherKind' },
        { family: 'export', file: exportKind.file, line: 9, lines: 3, name: 'getExportVoucherKind' },
      ],
    ]);
  });

  it('no cuenta dos veces en la misma familia, ni los constructores', () => {
    expect(
      findMirrors([
        found('src/modules/billing/a.ts', 1, 'toItem'),
        found('src/modules/billing/b.ts', 1, 'toItem'),
        found('src/modules/billing/a.ts', 9, 'constructor'),
        found('src/modules/export/a.ts', 9, 'constructor'),
      ]),
    ).toEqual([]);
  });

  it('junta las líneas de cada archivo, primero el que más tiene', () => {
    expect(linesByFile([found('a.ts', 7, 'x'), found('b.ts', 20, 'x'), found('b.ts', 3, 'x')])).toEqual([
      'b.ts:3, 20',
      'a.ts:7',
    ]);
  });
});
