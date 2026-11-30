import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { licenciaDeComponente, licenciaPermitida, licenciasRechazadas, sbomDeProduccion } from '../check-licenses.mjs';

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
    'MIT-0',
    'Python-2.0',
    'BSD-2-Clause',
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
    'LicenseRef-Propia',
    // Los ids SPDX distinguen mayúsculas en esta lista: "mit" no es MIT. npm sbom igual descarta "mit" (no es SPDX).
    'mit',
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

  // npm sbom no lo genera: el viejo campo `licenses` de package.json lo junta en una sola expresión con OR (ver el
  // test del proyecto instalado). Si otro generador lo hiciera, se exige que estén permitidas todas.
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

describe('sbomDeProduccion', () => {
  const ref = (nombre) => `${nombre}@1.0.0`;
  // arcli → a → compartida; arcli → dev → compartida, solo-dev. `huerfana` no la alcanza nadie.
  const sbom = (extra = {}) => ({
    bomFormat: 'CycloneDX',
    metadata: { component: { 'bom-ref': ref('arcli') } },
    components: ['a', 'b', 'compartida', 'dev', 'solo-dev', 'huerfana'].map((name) => ({
      'bom-ref': ref(name),
      name,
      version: '1.0.0',
    })),
    dependencies: [
      { ref: ref('arcli'), dependsOn: [ref('a'), ref('b'), ref('dev')] },
      { ref: ref('a'), dependsOn: [ref('compartida')] },
      { ref: ref('b'), dependsOn: [] },
      { ref: ref('dev'), dependsOn: [ref('compartida'), ref('solo-dev')] },
    ],
    ...extra,
  });
  const paquete = { dependencies: { a: '1.0.0' }, optionalDependencies: { b: '1.0.0' }, devDependencies: { dev: '1' } };
  const nombres = (resultado) => resultado.components.map(({ name }) => name);

  it('se queda con lo alcanzable desde las dependencias de producción, también lo compartido con desarrollo', () => {
    const resultado = sbomDeProduccion(sbom(), paquete);
    expect(nombres(resultado)).toEqual(['a', 'b', 'compartida']);
    expect(resultado.dependencies).toEqual([
      { ref: ref('arcli'), dependsOn: [ref('a'), ref('b')] },
      { ref: ref('a'), dependsOn: [ref('compartida')] },
      { ref: ref('b'), dependsOn: [] },
    ]);
  });

  it('falla si falta una dependencia directa', () => {
    expect(() => sbomDeProduccion(sbom(), { dependencies: { a: '1', z: '1' } })).toThrow(/directas: z/);
  });

  it('falla si el grafo nombra un componente que no trae', () => {
    const roto = sbom();
    roto.dependencies[1].dependsOn.push(ref('fantasma'));
    expect(() => sbomDeProduccion(roto, paquete)).toThrow(/fantasma/);
  });

  it('falla si no hay componentes, o ninguno de producción', () => {
    expect(() => sbomDeProduccion(sbom({ components: [] }), paquete)).toThrow(/sin componentes/);
    expect(() => sbomDeProduccion(sbom(), {})).toThrow(/sin componentes de producción/);
  });

  it('falla si no tiene la forma de CycloneDX', () => {
    expect(() => sbomDeProduccion({}, paquete)).toThrow(/CycloneDX/);
    expect(() => sbomDeProduccion(sbom({ components: {} }), paquete)).toThrow(/CycloneDX/);
    expect(() => sbomDeProduccion(sbom({ dependencies: undefined }), paquete)).toThrow(/CycloneDX/);
    expect(() => sbomDeProduccion(null, paquete)).toThrow(/CycloneDX/);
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
    // Cada valor es la licencia (texto), los campos del package.json (objeto) o `null`: declarada y no instalada.
    for (const [nombre, valor] of Object.entries({ ...dependencias, ...desarrollo })) {
      if (valor === null) continue;
      const campos = typeof valor === 'string' ? { license: valor } : valor;
      mkdirSync(join(carpeta, 'node_modules', nombre), { recursive: true });
      writeFileSync(
        join(carpeta, 'node_modules', nombre, 'package.json'),
        JSON.stringify({ name: nombre, version: '1.0.0', ...campos }),
      );
    }
    return carpeta;
  }

  const correr = (dir, ...opciones) => spawnSync(process.execPath, [script, ...opciones, dir], { encoding: 'utf8' });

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

  // npm sbom --omit dev deja afuera una dependencia de producción que también usa una de desarrollo.
  it('cuenta lo compartido con desarrollo y guarda ese SBOM con --sbom', { timeout: 30_000 }, () => {
    const dir = proyecto(
      { prod: { license: 'MIT', dependencies: { compartida: '1.0.0' } }, compartida: 'GPL-3.0-only' },
      { dev: { license: 'MIT', dependencies: { compartida: '1.0.0' } } },
    );
    // `compartida` no es directa: se saca de dependencies del proyecto y queda solo en node_modules.
    const paqueteRaiz = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    delete paqueteRaiz.dependencies.compartida;
    writeFileSync(join(dir, 'package.json'), JSON.stringify(paqueteRaiz));
    const conGpl = correr(dir);
    expect(conGpl.status).toBe(1);
    expect(conGpl.stderr).toContain('compartida@1.0.0: GPL-3.0-only');

    writeFileSync(
      join(dir, 'node_modules', 'compartida', 'package.json'),
      JSON.stringify({ name: 'compartida', version: '1.0.0', license: 'MIT' }),
    );
    const archivo = join(dir, 'sbom.cdx.json');
    const resultado = correr(dir, '--sbom', archivo);
    expect(resultado.stderr).toBe('');
    expect(resultado.status).toBe(0);
    const guardado = JSON.parse(readFileSync(archivo, 'utf8'));
    expect(guardado.bomFormat).toBe('CycloneDX');
    expect(guardado.components.map(({ name }) => name).sort()).toEqual(['compartida', 'prod']);
  });

  it('lee `license` como objeto y el viejo `licenses` como OR', { timeout: 30_000 }, () => {
    const resultado = correr(
      proyecto({
        objeto: { license: { type: 'MIT', url: 'https://example.com' } },
        legado: { licenses: [{ type: 'MIT' }, { type: 'GPL-2.0' }] },
      }),
    );
    expect(resultado.stderr).toBe('');
    expect(resultado.status).toBe(0);
  });

  it('rechaza LicenseRef, un id en minúscula y la licencia sin declarar', { timeout: 30_000 }, () => {
    const resultado = correr(proyecto({ ref: 'LicenseRef-Propia', minuscula: 'mit', muda: {} }));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('ref@1.0.0: LicenseRef-Propia');
    expect(resultado.stderr).toContain('minuscula@1.0.0: sin declarar');
    expect(resultado.stderr).toContain('muda@1.0.0: sin declarar');
  });

  it('si npm sbom falla, sale con error y un mensaje legible', { timeout: 30_000 }, () => {
    const resultado = correr(proyecto({ permitida: 'MIT', ausente: null }));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('No se pudo armar el árbol de dependencias de producción');
    expect(resultado.stderr).toContain('ausente');
    expect(resultado.stderr).not.toMatch(/\n\s+at /);
  });

  it('sin dependencias de producción falla en vez de dar todo por permitido', { timeout: 30_000 }, () => {
    const resultado = correr(proyecto({}));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('sin componentes');
  });
});
