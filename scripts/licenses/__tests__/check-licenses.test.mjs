import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { licenciaDeComponente, licenciaPermitida, licenciasRechazadas } from '../check-licenses.mjs';

const script = fileURLToPath(new URL('../check-licenses.mjs', import.meta.url));

describe('licenciaPermitida', () => {
  it.each([
    'MIT',
    'ISC',
    'Apache-2.0',
    'BlueOak-1.0.0',
    '(MIT OR CC0-1.0)',
    // node-forge: se usa bajo BSD-3-Clause.
    '(BSD-3-Clause OR GPL-2.0)',
    'MIT AND BSD-3-Clause',
    '(MIT AND ISC) OR GPL-3.0-only',
    'MIT or GPL-2.0',
    'Apache-2.0+',
  ])('acepta %s', (expresion) => {
    expect(licenciaPermitida(expresion)).toBe(true);
  });

  it.each([
    'GPL-2.0',
    'GPL-3.0-only',
    'GPL-3.0-or-later',
    'AGPL-3.0-only',
    'LGPL-2.1-or-later',
    'LGPL-3.0',
    'SSPL-1.0',
    'UNLICENSED',
    'SEE LICENSE IN LICENSE.md',
    'MIT AND GPL-3.0-only',
    'GPL-2.0-only WITH Classpath-exception-2.0',
    '(MIT',
    'MIT AND',
    'MIT GPL-2.0',
    '',
    undefined,
  ])('rechaza %s', (expresion) => {
    expect(licenciaPermitida(expresion)).toBe(false);
  });
});

describe('licenciaDeComponente', () => {
  it('lee el id, el nombre o la expresión de CycloneDX', () => {
    expect(licenciaDeComponente({ licenses: [{ license: { id: 'MIT' } }] })).toBe('MIT');
    expect(licenciaDeComponente({ licenses: [{ license: { name: 'Propia' } }] })).toBe('Propia');
    expect(licenciaDeComponente({ licenses: [{ expression: '(MIT OR CC0-1.0)' }] })).toBe('(MIT OR CC0-1.0)');
  });

  it('sin licencias declaradas da undefined', () => {
    expect(licenciaDeComponente({})).toBeUndefined();
    expect(licenciaDeComponente({ licenses: [] })).toBeUndefined();
  });

  it('con varias entradas exige todas', () => {
    const componente = { licenses: [{ license: { id: 'MIT' } }, { license: { id: 'GPL-2.0' } }] };
    expect(licenciaDeComponente(componente)).toBe('(MIT) AND (GPL-2.0)');
    expect(licenciaPermitida(licenciaDeComponente(componente))).toBe(false);
  });
});

describe('licenciasRechazadas', () => {
  const componente = (name, licencia) => ({
    name,
    version: '1.0.0',
    licenses: licencia ? [{ expression: licencia }] : [],
  });

  it('lista las no permitidas y las sin declarar', () => {
    const rechazadas = licenciasRechazadas([
      componente('bien', 'MIT'),
      componente('copyleft', 'GPL-3.0-only'),
      componente('muda'),
    ]);
    expect(rechazadas).toEqual([
      { nombre: 'copyleft', version: '1.0.0', licencia: 'GPL-3.0-only' },
      { nombre: 'muda', version: '1.0.0', licencia: 'sin declarar' },
    ]);
  });

  it('una excepción vale solo con la licencia exacta que se autorizó', () => {
    const excepciones = new Map([['raro', { licencia: 'LGPL-3.0-only', motivo: 'prueba' }]]);
    expect(licenciasRechazadas([componente('raro', 'LGPL-3.0-only')], excepciones)).toEqual([]);
    expect(licenciasRechazadas([componente('raro', 'GPL-3.0-only')], excepciones)).toHaveLength(1);
    expect(licenciasRechazadas([componente('otro', 'LGPL-3.0-only')], excepciones)).toHaveLength(1);
  });
});

describe('el script sobre un proyecto instalado', () => {
  let carpeta;

  afterEach(() => {
    if (carpeta) rmSync(carpeta, { recursive: true, force: true });
  });

  function proyecto(dependencias, desarrollo = {}) {
    carpeta = mkdtempSync(join(tmpdir(), 'arcli-licencias-'));
    const versiones = (lista) => Object.fromEntries(Object.keys(lista).map((nombre) => [nombre, '1.0.0']));
    writeFileSync(
      join(carpeta, 'package.json'),
      JSON.stringify({
        name: 'prueba',
        version: '1.0.0',
        license: 'MIT',
        dependencies: versiones(dependencias),
        devDependencies: versiones(desarrollo),
      }),
    );
    for (const [nombre, licencia] of Object.entries({ ...dependencias, ...desarrollo })) {
      mkdirSync(join(carpeta, 'node_modules', nombre), { recursive: true });
      writeFileSync(
        join(carpeta, 'node_modules', nombre, 'package.json'),
        JSON.stringify({ name: nombre, version: '1.0.0', license: licencia }),
      );
    }
    return carpeta;
  }

  const correr = (dir) => spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });

  it('falla con una dependencia GPL', { timeout: 30_000 }, () => {
    const resultado = correr(proyecto({ permitida: 'MIT', 'falsa-gpl': 'GPL-3.0-only' }));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('falsa-gpl@1.0.0: GPL-3.0-only');
    expect(resultado.stderr).not.toContain('permitida@');
  });

  it('pasa si todas están permitidas, sin mirar las de desarrollo', { timeout: 30_000 }, () => {
    const resultado = correr(
      proyecto({ permitida: 'MIT', forge: '(BSD-3-Clause OR GPL-2.0)' }, { 'dev-gpl': 'GPL-3.0-only' }),
    );
    expect(resultado.stderr).toBe('');
    expect(resultado.status).toBe(0);
    expect(resultado.stdout).toContain('2 dependencias de producción');
  });
});
