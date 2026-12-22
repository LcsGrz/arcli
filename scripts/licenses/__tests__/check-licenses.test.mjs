import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  carpetasDeWorkspaces,
  licenciaDeComponente,
  licenciaDeManifiesto,
  licenciaPermitida,
  licenciasRechazadas,
  sbomDeProduccion,
} from '../check-licenses.mjs';

const script = fileURLToPath(new URL('../check-licenses.mjs', import.meta.url));

/** Cada test que corre el script sobre un proyecto instalado (lanza `npm sbom`). */
const NPM_TEST_MS = 30_000;
/** El primero, con npm frío (ver el beforeAll). */
const NPM_WARM_UP_MS = 120_000;

// Los scripts corren con Node, como en el CI y en la máquina de quien los usa. Con `bun test`, process.execPath es
// bun, que en Windows no corre estos scripts igual (`--import tsx`, el npm que viene con Node).
const NODE = process.versions.bun ? 'node' : process.execPath;

/**
 * Corre el script con `spawnSync`, que bloquea el proceso: el límite de vitest no lo corta, así que se le pasa uno
 * propio, un poco menor, para que un npm colgado termine y el test falle diciendo por qué.
 */
function correrScript(args, limiteMs, env = {}) {
  const resultado = spawnSync(NODE, [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: limiteMs - 2_000,
  });

  if (resultado.error) {
    throw new Error(`check-licenses no terminó en ${(limiteMs - 2_000) / 1000} s: ${resultado.error.message}`);
  }

  return resultado;
}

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

// La licencia del control sale del package.json instalado: npm 10 deja el viejo `licenses` sin declarar y npm 12 lo
// junta con OR, así que el SBOM no sirve para decidir.
describe('licenciaDeManifiesto', () => {
  it.each([
    [{ license: 'MIT' }, 'MIT'],
    [{ license: '(MIT OR CC0-1.0)' }, '(MIT OR CC0-1.0)'],
    [{ license: { type: 'MIT', url: 'https://example.com' } }, 'MIT'],
    [{ licenses: [{ type: 'MIT' }] }, 'MIT'],
    [{ licenses: [{ type: 'MIT' }, { type: 'GPL-2.0' }] }, '(MIT) OR (GPL-2.0)'],
    [{ licenses: ['Apache-2.0', { type: 'BSD-3-Clause', url: 'x' }] }, '(Apache-2.0) OR (BSD-3-Clause)'],
    [{ license: 'mit' }, 'mit'],
    [{ license: '  ' }, undefined],
    [{ license: {} }, undefined],
    [{ licenses: [] }, undefined],
    [{}, undefined],
  ])('%o da %s', (manifiesto, esperada) => {
    expect(licenciaDeManifiesto(manifiesto)).toBe(esperada);
  });

  it('el viejo `licenses` con una opción permitida pasa', () => {
    expect(licenciaPermitida(licenciaDeManifiesto({ licenses: [{ type: 'MIT' }, { type: 'GPL-2.0' }] }))).toBe(true);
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

  it('la OFL-1.1 se acepta solo en la fuente Arimo de @arcli/pdf', () => {
    expect(licenciasRechazadas([componente('@expo-google-fonts/arimo', 'MIT AND OFL-1.1')])).toEqual([]);
    expect(licenciasRechazadas([componente('@expo-google-fonts/arimo', 'OFL-1.1')])).toHaveLength(1);
    expect(licenciasRechazadas([componente('@expo-google-fonts/otra', 'MIT AND OFL-1.1')])).toHaveLength(1);
  });
});

describe('sbomDeProduccion', () => {
  const ref = (nombre) => `${nombre}@1.0.0`;
  const componente = (name, extra = {}) => ({ 'bom-ref': ref(name), name, version: '1.0.0', ...extra });
  // Lo que npm sbom devuelve: todo lo instalado, con etiquetas de desarrollo que sobre un árbol hoisted pueden estar mal.
  const sbom = (extra = {}) => ({
    bomFormat: 'CycloneDX',
    metadata: { component: { 'bom-ref': ref('arcli') } },
    components: [
      componente('a', {
        scope: 'optional',
        properties: [
          { name: 'cdx:npm:package:development', value: 'true' },
          { name: 'cdx:npm:package:path', value: 'node_modules/a' },
        ],
      }),
      componente('b'),
      componente('compartida'),
      componente('dev'),
      // npm repite un componente instalado dos veces con el mismo nombre y versión.
      componente('compartida'),
    ],
    dependencies: [
      { ref: ref('arcli'), dependsOn: [ref('a'), ref('dev')] },
      { ref: ref('dev'), dependsOn: [ref('compartida')] },
    ],
    ...extra,
  });
  // El árbol de producción que arma arbolDeProduccion desde node_modules.
  const arbol = {
    directas: [ref('a'), ref('b')],
    nodos: new Map([
      [ref('a'), { requerido: true, dependsOn: [ref('compartida')] }],
      [ref('b'), { requerido: false, dependsOn: [] }],
      [ref('compartida'), { requerido: true, dependsOn: [] }],
    ]),
  };

  it('se queda con los componentes del árbol, una vez cada uno, y su grafo', () => {
    const resultado = sbomDeProduccion(sbom(), arbol);
    expect(resultado.components.map(({ name }) => name)).toEqual(['a', 'b', 'compartida']);
    expect(resultado.dependencies).toEqual([
      { ref: ref('arcli'), dependsOn: [ref('a'), ref('b')] },
      { ref: ref('a'), dependsOn: [ref('compartida')] },
      { ref: ref('b'), dependsOn: [] },
      { ref: ref('compartida'), dependsOn: [] },
    ]);
  });

  it('corrige el scope y saca la etiqueta de desarrollo que npm puso mal', () => {
    const [a, b, compartida] = sbomDeProduccion(sbom(), arbol).components;
    expect(a.scope).toBe('required');
    expect(a.properties).toEqual([{ name: 'cdx:npm:package:path', value: 'node_modules/a' }]);
    expect(b.scope).toBe('optional');
    expect(compartida.scope).toBe('required');
  });

  it('completa la licencia que npm no trae con la del package.json, y deja la de npm si la trae', () => {
    const nodos = new Map(arbol.nodos);
    nodos.set(ref('b'), { ...nodos.get(ref('b')), licencia: 'MIT OR GPL-2.0' });
    nodos.set(ref('a'), { ...nodos.get(ref('a')), licencia: 'MIT' });
    const conLicencia = sbom();
    conLicencia.components[0].licenses = [{ license: { id: 'MIT' } }];
    const [a, b, compartida] = sbomDeProduccion(conLicencia, { ...arbol, nodos }).components;
    expect(a.licenses).toEqual([{ license: { id: 'MIT' } }]);
    expect(b.licenses).toEqual([{ expression: 'MIT OR GPL-2.0' }]);
    expect(compartida.licenses).toBeUndefined();
  });

  it('un workspace que npm 10 y 11 nombran por su carpeta sale con el nombre del paquete', () => {
    const clave = '@arcli/pdf@0.1.0';
    const { components } = sbomDeProduccion(
      {
        bomFormat: 'CycloneDX',
        components: [{ 'bom-ref': clave, name: 'pdf', purl: 'pkg:npm/%40arcli/pdf@0.1.0', version: '0.1.0' }],
        metadata: { component: { 'bom-ref': 'arcli@1.0.0' } },
      },
      { directas: [clave], nodos: new Map([[clave, { dependsOn: [], requerido: true }]]) },
    );

    expect(components).toMatchObject([{ name: '@arcli/pdf', scope: 'required' }]);
  });

  it('falla si el SBOM no trae un paquete del árbol', () => {
    const nodos = new Map(arbol.nodos).set(ref('fantasma'), { requerido: true, dependsOn: [] });
    expect(() => sbomDeProduccion(sbom(), { ...arbol, nodos })).toThrow(/fantasma/);
  });

  it('falla si no hay componentes, o ninguno de producción', () => {
    expect(() => sbomDeProduccion(sbom({ components: [] }), arbol)).toThrow(/sin componentes/);
    expect(() => sbomDeProduccion(sbom(), { directas: [], nodos: new Map() })).toThrow(/sin componentes de producción/);
  });

  it('falla si no tiene la forma de CycloneDX', () => {
    expect(() => sbomDeProduccion({}, arbol)).toThrow(/CycloneDX/);
    expect(() => sbomDeProduccion(sbom({ components: {} }), arbol)).toThrow(/CycloneDX/);
    expect(() => sbomDeProduccion(sbom({ metadata: {} }), arbol)).toThrow(/CycloneDX/);
    expect(() => sbomDeProduccion(null, arbol)).toThrow(/CycloneDX/);
  });
});

describe('el script sobre un proyecto instalado', () => {
  let carpeta;

  // El primer `npm sbom` carga npm desde el disco frío (y en Windows, con el antivirus mirando cada archivo): en el CI
  // de Windows del 8/12 el primer test de acá tardó 40,8 s y los otros 9, menos de 2 s cada uno. Lo paga este
  // beforeAll, con su propio límite, y no el test que toque primero.
  beforeAll(() => {
    const vacio = mkdtempSync(join(tmpdir(), 'arcli-licencias-'));

    try {
      writeFileSync(join(vacio, 'package.json'), JSON.stringify({ name: 'prueba', version: '1.0.0', license: 'MIT' }));
      correrScript([vacio], NPM_WARM_UP_MS);
    } finally {
      rmSync(vacio, { recursive: true, force: true });
    }
  }, NPM_WARM_UP_MS);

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

  const correr = (dir, opciones = [], env = {}) => correrScript([...opciones, dir], NPM_TEST_MS, env);

  // Un proyecto con los package.json en las rutas dadas, para armar árboles con copias anidadas.
  function arbolInstalado(raiz, instalados) {
    carpeta = mkdtempSync(join(tmpdir(), 'arcli-licencias-'));
    writeFileSync(join(carpeta, 'package.json'), JSON.stringify({ name: 'prueba', version: '1.0.0', ...raiz }));
    for (const [ruta, campos] of Object.entries(instalados)) {
      mkdirSync(join(carpeta, ruta), { recursive: true });
      writeFileSync(
        join(carpeta, ruta, 'package.json'),
        JSON.stringify({ version: '1.0.0', license: 'MIT', ...campos }),
      );
    }
    return carpeta;
  }
  const leerSbom = (archivo) => JSON.parse(readFileSync(archivo, 'utf8'));

  it('falla con una dependencia GPL', { timeout: NPM_TEST_MS }, () => {
    const resultado = correr(proyecto({ permitida: 'MIT', 'falsa-gpl': 'GPL-3.0-only' }));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('falsa-gpl@1.0.0: GPL-3.0-only');
    expect(resultado.stderr).not.toContain('permitida@');
  });

  it('pasa si todas están permitidas, sin mirar las de desarrollo', { timeout: NPM_TEST_MS }, () => {
    const resultado = correr(
      proyecto({ permitida: 'MIT', forge: '(BSD-3-Clause OR GPL-2.0)' }, { 'dev-gpl': 'GPL-3.0-only' }),
    );
    expect(resultado.stderr).toBe('');
    expect(resultado.status).toBe(0);
    expect(resultado.stdout).toContain('2 dependencias de producción');
  });

  // npm sbom --omit dev deja afuera una dependencia de producción que también usa una de desarrollo.
  it('cuenta lo compartido con desarrollo y guarda ese SBOM con --sbom', { timeout: NPM_TEST_MS }, () => {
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
    const resultado = correr(dir, ['--sbom', archivo]);
    expect(resultado.stderr).toBe('');
    expect(resultado.status).toBe(0);
    const guardado = JSON.parse(readFileSync(archivo, 'utf8'));
    expect(guardado.bomFormat).toBe('CycloneDX');
    expect(guardado.components.map(({ name }) => name).sort()).toEqual(['compartida', 'prod']);
  });

  it('lee `license` como objeto y el viejo `licenses` como OR', { timeout: NPM_TEST_MS }, () => {
    const resultado = correr(
      proyecto({
        objeto: { license: { type: 'MIT', url: 'https://example.com' } },
        legado: { licenses: [{ type: 'MIT' }, { type: 'GPL-2.0' }] },
      }),
    );
    expect(resultado.stderr).toBe('');
    expect(resultado.status).toBe(0);
  });

  it('rechaza LicenseRef, un id en minúscula y la licencia sin declarar', { timeout: NPM_TEST_MS }, () => {
    const resultado = correr(proyecto({ ref: 'LicenseRef-Propia', minuscula: 'mit', muda: {} }));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('ref@1.0.0: LicenseRef-Propia');
    expect(resultado.stderr).toContain('minuscula@1.0.0: mit');
    expect(resultado.stderr).toContain('muda@1.0.0: sin declarar');
  });

  // `@arcli/pdf` está en `devDependencies` de la raíz: sus dependencias no salían en el árbol y una GPL pasaba.
  it('controla las dependencias de cada workspace, y no las suma al SBOM', { timeout: NPM_TEST_MS }, () => {
    const dir = arbolInstalado(
      { dependencies: { base: '1.0.0' }, workspaces: ['packages/*'] },
      {
        'node_modules/base': { name: 'base' },
        'packages/pdf': { name: 'pdf', dependencies: { dibujo: '1.0.0' }, devDependencies: { 'dev-gpl': '1.0.0' } },
        'node_modules/dibujo': { name: 'dibujo', dependencies: { indirecta: '1.0.0' } },
        'node_modules/dev-gpl': { name: 'dev-gpl', license: 'GPL-3.0-only' },
        'node_modules/indirecta': { name: 'indirecta', license: 'GPL-3.0-only' },
      },
    );
    // El enlace que hace Bun al instalar; `junction`, para que Windows no pida permisos.
    symlinkSync(join(dir, 'packages/pdf'), join(dir, 'node_modules/pdf'), 'junction');
    const conGpl = correr(dir);
    expect(conGpl.status).toBe(1);
    expect(conGpl.stderr).toContain('indirecta@1.0.0: GPL-3.0-only');
    expect(conGpl.stderr).not.toContain('dev-gpl');

    writeFileSync(
      join(dir, 'node_modules', 'indirecta', 'package.json'),
      JSON.stringify({ name: 'indirecta', version: '1.0.0', license: 'MIT' }),
    );
    const archivo = join(dir, 'sbom.cdx.json');
    const resultado = correr(dir, ['--sbom', archivo]);
    expect(resultado.stderr).toBe('');
    expect(resultado.status).toBe(0);
    expect(resultado.stdout).toContain('3 dependencias de producción');
    expect(leerSbom(archivo).components.map(({ name }) => name)).toEqual(['base']);
  });

  it('falla si un patrón de workspaces no encuentra ninguno', () => {
    const dir = arbolInstalado({ workspaces: ['paquetes/*'] }, {});
    expect(() => carpetasDeWorkspaces(dir)).toThrow('no hay ningún workspace en paquetes/*');
  });

  it('si npm sbom falla, sale con error y un mensaje legible', { timeout: NPM_TEST_MS }, () => {
    const resultado = correr(proyecto({ permitida: 'MIT', ausente: null }));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('No se pudo armar el árbol de dependencias de producción');
    expect(resultado.stderr).toContain('ausente');
    expect(resultado.stderr).not.toMatch(/\n\s+at /);
  });

  it('sin dependencias de producción falla en vez de dar todo por permitido', { timeout: NPM_TEST_MS }, () => {
    const resultado = correr(proyecto({}));
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('sin componentes');
  });

  it('no cuenta un peer opcional y sí un peer obligatorio', { timeout: NPM_TEST_MS }, () => {
    const dir = arbolInstalado(
      { dependencies: { ui: '1.0.0', plugin: '1.0.0' }, devDependencies: { tipos: '1.0.0', base: '1.0.0' } },
      {
        // Como @inquirer/core con @types/node: peer opcional que solo instala desarrollo.
        'node_modules/ui': {
          name: 'ui',
          peerDependencies: { tipos: '*' },
          peerDependenciesMeta: { tipos: { optional: true } },
        },
        'node_modules/tipos': { name: 'tipos', dependencies: { 'sub-tipos': '1.0.0' } },
        'node_modules/sub-tipos': { name: 'sub-tipos', license: 'GPL-3.0-only' },
        // Un peer obligatorio se usa en producción aunque lo declare desarrollo.
        'node_modules/plugin': { name: 'plugin', peerDependencies: { base: '1.0.0' } },
        'node_modules/base': { name: 'base', license: 'GPL-3.0-only' },
      },
    );
    const resultado = correr(dir);
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('base@1.0.0: GPL-3.0-only');
    expect(resultado.stderr).not.toContain('sub-tipos');

    writeFileSync(
      join(dir, 'node_modules', 'base', 'package.json'),
      JSON.stringify({ name: 'base', version: '1.0.0', license: 'MIT' }),
    );
    const archivo = join(dir, 'sbom.cdx.json');
    expect(correr(dir, ['--sbom', archivo]).status).toBe(0);
    expect(
      leerSbom(archivo)
        .components.map(({ name }) => name)
        .sort(),
    ).toEqual(['base', 'plugin', 'ui']);
  });

  it(
    'una optionalDependency real queda optional en el SBOM y una dependencia, required',
    { timeout: NPM_TEST_MS },
    () => {
      const dir = arbolInstalado(
        { dependencies: { prod: '1.0.0' }, optionalDependencies: { opt: '1.0.0' }, devDependencies: { dev: '1.0.0' } },
        {
          'node_modules/prod': { name: 'prod', dependencies: { compartida: '1.0.0' } },
          'node_modules/opt': { name: 'opt' },
          'node_modules/dev': { name: 'dev', dependencies: { compartida: '1.0.0' } },
          'node_modules/compartida': { name: 'compartida' },
        },
      );
      const archivo = join(dir, 'sbom.cdx.json');
      expect(correr(dir, ['--sbom', archivo]).status).toBe(0);
      const componentes = leerSbom(archivo).components;
      const scope = Object.fromEntries(componentes.map(({ name, scope }) => [name, scope]));
      expect(scope).toEqual({ compartida: 'required', opt: 'optional', prod: 'required' });
      const etiquetas = componentes.flatMap(({ properties = [] }) => properties.map(({ name }) => name));
      expect(etiquetas).not.toContain('cdx:npm:package:development');
    },
  );

  it(
    'el mismo nombre@versión instalado dos veces suma las dependencias de las dos copias',
    { timeout: NPM_TEST_MS },
    () => {
      const dir = arbolInstalado(
        { dependencies: { a: '1.0.0', b: '1.0.0' } },
        {
          'node_modules/a': { name: 'a', dependencies: { x: '1.0.0' } },
          'node_modules/a/node_modules/x': { name: 'x', dependencies: { y: '1.0.0' } },
          'node_modules/a/node_modules/x/node_modules/y': { name: 'y', version: '1.0.0' },
          'node_modules/b': { name: 'b', dependencies: { x: '1.0.0' } },
          'node_modules/b/node_modules/x': { name: 'x', dependencies: { y: '2.0.0' } },
          'node_modules/b/node_modules/x/node_modules/y': { name: 'y', version: '2.0.0', license: 'GPL-3.0-only' },
        },
      );
      const resultado = correr(dir);
      expect(resultado.status).toBe(1);
      expect(resultado.stderr).toContain('y@2.0.0: GPL-3.0-only');

      writeFileSync(
        join(dir, 'node_modules', 'b', 'node_modules', 'x', 'node_modules', 'y', 'package.json'),
        JSON.stringify({ name: 'y', version: '2.0.0', license: 'MIT' }),
      );
      const archivo = join(dir, 'sbom.cdx.json');
      expect(correr(dir, ['--sbom', archivo]).status).toBe(0);
      const guardado = leerSbom(archivo);
      const refs = guardado.components.map((componente) => componente['bom-ref']);
      expect(new Set(refs).size).toBe(refs.length);
      expect(guardado.dependencies.find(({ ref }) => ref === 'x@1.0.0').dependsOn.sort()).toEqual([
        'y@1.0.0',
        'y@2.0.0',
      ]);
    },
  );

  it.each([{ NODE_ENV: 'production' }, { npm_config_omit: 'dev' }, { npm_config_production: 'true' }])(
    'con %o en el entorno sigue viendo lo compartido con desarrollo',
    { timeout: NPM_TEST_MS },
    (env) => {
      const dir = proyecto(
        { prod: { license: 'MIT', dependencies: { compartida: '1.0.0' } }, compartida: 'GPL-3.0-only' },
        { dev: { license: 'MIT', dependencies: { compartida: '1.0.0' } } },
      );
      const paqueteRaiz = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      delete paqueteRaiz.dependencies.compartida;
      writeFileSync(join(dir, 'package.json'), JSON.stringify(paqueteRaiz));
      const resultado = correr(dir, [], env);
      expect(resultado.status).toBe(1);
      expect(resultado.stderr).toContain('compartida@1.0.0: GPL-3.0-only');
    },
  );
});
