#!/usr/bin/env node
// Falla si una dependencia de producción (lo que se instala con `arcli`) tiene una licencia que no está en la lista
// permitida: GPL, AGPL, LGPL, SSPL, sin licencia declarada, UNLICENSED o cualquier otra que no esté abajo. Cuenta
// también las dependencias de las dependencias. Corre en `bun run lint` (guardarraíles): en el CI, en el release y antes
// de cada push. Controla también las de producción de cada workspace (`packages/*`), que se publican aparte: ARCLI puede
// no depender de ese paquete, o tenerlo en desarrollo. Con `--sbom <archivo>` guarda además el SBOM CycloneDX del árbol
// de ARCLI, sin lo que solo usan los workspaces (es el que se adjunta a cada release).
//
// El árbol de producción lo arma este script desde node_modules, resolviendo como Node cada `dependencies`,
// `optionalDependencies` y peer obligatorio desde `dependencies` y `optionalDependencies` de package.json (un peer
// opcional no cuenta: @inquirer/* declaran así @types/node, que solo instala desarrollo). La licencia que se
// controla es la del package.json instalado (npm sbom la lee distinto según la versión: npm 10 deja el viejo
// `licenses` sin declarar). El SBOM sale de `npm sbom` completo, recortado a ese árbol. No se usa `npm sbom --omit dev` ni el grafo de npm: sobre el
// árbol hoisted que instalaba yarn (y ahora bun), `--omit dev` deja afuera dependencias de producción que también usa una de desarrollo
// (commander, zod, semver y otras 8 el 30/11/2026), el grafo cuenta los peer opcionales instalados y una copia
// repetida del mismo nombre@versión aparece una sola vez, con las dependencias de una de las copias. Se le pasa
// `--include` para que `NODE_ENV=production` o `npm_config_omit=dev` (los gestores los pasan) no recorten nada.
//
// Si el árbol no se puede armar, falla en vez de dar todo por permitido: `npm sbom` con error, un SBOM sin componentes
// o sin alguno del árbol, o una dependencia que no está instalada. Una `optionalDependencies` directa que no se instala
// en una plataforma también hace fallar el control (falla cerrado): si se agrega una, revisá este caso. Con "npm error code ESBOMPROBLEMS", npm encontró el árbol
// instalado incompleto o inconsistente (una dependencia o un peer faltante o con versión inválida, que lista abajo):
// corré `bun install --frozen-lockfile` y, si sigue, revisá esa dependencia en bun.lock; no lo saltees.
//
// Uso: node scripts/licenses/check-licenses.mjs [--sbom archivo.cdx.json] [carpeta del proyecto]
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

import { npm } from '../npm.mjs';

/**
 * Licencias que se pueden redistribuir dentro de un producto comercial sin obligaciones más allá de conservar el
 * aviso. Identificadores SPDX. Para sumar una, que no sea copyleft y que la apruebe quien mantiene ARCLI.
 */
export const LICENCIAS_PERMITIDAS = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'Python-2.0',
  'Unlicense',
]);

/**
 * Paquetes autorizados con una licencia fuera de la lista: nombre → `{ licencia, fecha, motivo }`. Aplica solo
 * mientras la licencia declarada sea exactamente la de acá: si el paquete la cambia, vuelve a fallar y hay que
 * revisarlo de nuevo. La fecha es la de la autorización de quien mantiene ARCLI.
 *
 * node-forge ("(BSD-3-Clause OR GPL-2.0)") no necesita excepción: se usa bajo BSD-3-Clause y el OR ya lo acepta.
 */
export const EXCEPCIONES = new Map([
  [
    '@expo-google-fonts/arimo',
    {
      // El código del paquete es MIT; los TTF de Arimo, OFL-1.1. Trae la fuente completa (latin-ext incluido) en un
      // archivo por estilo, que es lo que necesita PDFKit para incrustarla.
      licencia: 'MIT AND OFL-1.1',
      fecha: '2026-12-20',
      motivo:
        'La fuente Arimo, que @arcli/pdf incrusta en los PDF. La OFL permite redistribuirla y embeberla en documentos; solo prohíbe venderla sola y usar su nombre en una versión modificada.',
    },
  ],
]);

/** Separa una expresión SPDX en identificadores, operadores y paréntesis. */
function tokens(expresion) {
  return expresion.match(/[()]|[^\s()]+/g) ?? [];
}

/**
 * Evalúa una expresión SPDX ("MIT", "(MIT OR GPL-2.0)", "Apache-2.0 AND BSD-3-Clause", "GPL-2.0 WITH …"): con OR
 * alcanza con que una opción esté permitida, con AND tienen que estarlo todas. `WITH` y `+` no salvan una licencia que
 * no está en la lista. Una expresión mal formada no se acepta.
 */
export function licenciaPermitida(expresion, permitidas = LICENCIAS_PERMITIDAS) {
  if (typeof expresion !== 'string' || expresion.trim() === '') return false;
  const lista = tokens(expresion);
  let i = 0;
  const operador = (nombre) => lista[i]?.toUpperCase() === nombre;

  function termino() {
    const actual = lista[i++];
    if (actual === undefined || actual === ')') throw new Error('expresión incompleta');
    let valor;
    if (actual === '(') {
      valor = disyuncion();
      if (lista[i++] !== ')') throw new Error('falta un paréntesis');
    } else {
      valor = permitidas.has(actual.replace(/\+$/, ''));
    }
    if (operador('WITH')) {
      i += 1;
      if (lista[i++] === undefined) throw new Error('WITH sin excepción');
    }
    return valor;
  }

  function conjuncion() {
    let valor = termino();
    while (operador('AND')) {
      i += 1;
      valor = termino() && valor;
    }
    return valor;
  }

  function disyuncion() {
    let valor = conjuncion();
    while (operador('OR')) {
      i += 1;
      valor = conjuncion() || valor;
    }
    return valor;
  }

  try {
    const valor = disyuncion();
    return i === lista.length && valor;
  } catch {
    return false;
  }
}

/**
 * La licencia que declara un package.json: `license` (texto u objeto `{ type }`, la forma vieja) o el viejo
 * `licenses` (lista de textos o de `{ type }`), que significa que se puede usar bajo cualquiera: se junta con OR.
 * `undefined` si no declara ninguna.
 */
export function licenciaDeManifiesto(manifiesto) {
  const texto = (valor) => {
    const tipo = typeof valor === 'string' ? valor : valor?.type;
    return typeof tipo === 'string' && tipo.trim() !== '' ? tipo.trim() : undefined;
  };
  if (manifiesto.license !== undefined) return texto(manifiesto.license);
  const partes = (Array.isArray(manifiesto.licenses) ? manifiesto.licenses : []).map(texto).filter(Boolean);
  if (partes.length === 0) return undefined;
  return partes.length === 1 ? partes[0] : partes.map((parte) => `(${parte})`).join(' OR ');
}

/** La licencia declarada de un componente CycloneDX, como expresión SPDX; `undefined` si no declara ninguna. */
export function licenciaDeComponente(componente) {
  const partes = (componente.licenses ?? [])
    .map((entrada) => entrada.expression ?? entrada.license?.id ?? entrada.license?.name)
    .filter((parte) => typeof parte === 'string' && parte.trim() !== '');
  if (partes.length === 0) return undefined;
  // npm sbom no genera varias entradas (según la versión, el viejo campo `licenses` lo junta con OR o lo deja sin
  // declarar). Si otro generador lo hiciera, se exige que estén permitidas todas.
  return partes.length === 1 ? partes[0] : partes.map((parte) => `(${parte})`).join(' AND ');
}

/** Los componentes del SBOM cuya licencia no está permitida ni exceptuada. */
export function licenciasRechazadas(componentes, excepciones = EXCEPCIONES) {
  const rechazadas = [];
  for (const componente of componentes) {
    const licencia = licenciaDeComponente(componente);
    if (licenciaPermitida(licencia)) continue;
    if (licencia !== undefined && excepciones.get(componente.name)?.licencia === licencia) continue;
    rechazadas.push({ nombre: componente.name, version: componente.version, licencia: licencia ?? 'sin declarar' });
  }
  return rechazadas;
}

const leerJson = (archivo) => JSON.parse(readFileSync(archivo, 'utf8'));
const claveDe = (manifiesto) => `${manifiesto.name}@${manifiesto.version}`;

/**
 * Lo que un paquete necesita en producción: `dependencies` y peers obligatorios (requeridas) y `optionalDependencies`
 * (opcionales). Un peer opcional no va, salvo que también esté en `dependencies`.
 */
function dependenciasDe(manifiesto) {
  const opcionales = Object.keys(manifiesto.optionalDependencies ?? {});
  const peers = Object.keys(manifiesto.peerDependencies ?? {}).filter(
    (nombre) => manifiesto.peerDependenciesMeta?.[nombre]?.optional !== true,
  );
  const requeridas = [...new Set([...Object.keys(manifiesto.dependencies ?? {}), ...peers])].filter(
    (nombre) => !opcionales.includes(nombre),
  );
  return { requeridas, opcionales };
}

/**
 * Arma el árbol de producción instalado en `carpeta`: `{ directas, nodos }`, con `nodos` de `nombre@versión` a
 * `{ requerido, dependsOn }`. `requerido` es falso si solo se llega por `optionalDependencies`. Las copias repetidas
 * de un mismo `nombre@versión` suman sus dependencias. Falla si falta una dependencia que no es opcional, o una
 * opcional directa. Con `workspace` (la carpeta de uno), el árbol sale de su package.json y no del de la raíz.
 */
export function arbolDeProduccion(carpeta, workspace = carpeta) {
  const raiz = realpathSync(carpeta);
  const nodos = new Map();
  const visitadas = new Set();

  function resolver(desde, nombre) {
    for (let dir = desde; ; dir = dirname(dir)) {
      const candidata = join(dir, 'node_modules', nombre);
      if (existsSync(join(candidata, 'package.json'))) return realpathSync(candidata);
      if (dir === raiz || relative(raiz, dir).startsWith('..') || dirname(dir) === dir) return undefined;
    }
  }

  // Cada copia instalada se recorre una vez; `requerido` la vuelve a recorrer si antes solo se llegó como opcional.
  function hijos(dir, manifiesto, deQuien, directa) {
    const { requeridas, opcionales } = dependenciasDe(manifiesto);
    const lista = [];
    for (const [nombre, opcional] of [...requeridas.map((n) => [n, false]), ...opcionales.map((n) => [n, true])]) {
      const destino = resolver(dir, nombre);
      if (destino === undefined) {
        if (opcional && !directa) continue;
        throw new Error(`falta ${nombre}, que pide ${deQuien}, en node_modules.`);
      }
      lista.push({ dir: destino, opcional });
    }
    return lista;
  }

  const origen = realpathSync(workspace);
  const paquete = leerJson(join(origen, 'package.json'));
  const deQuien = join(relative(raiz, origen), 'package.json');
  const pendientes = hijos(origen, paquete, deQuien, true).map((hijo) => ({ ...hijo, requerido: !hijo.opcional }));
  const directas = [];
  for (const { dir } of pendientes) directas.push(claveDe(leerJson(join(dir, 'package.json'))));

  while (pendientes.length > 0) {
    const { dir, requerido } = pendientes.pop();
    const visita = `${dir}\0${requerido}`;
    if (visitadas.has(visita) || (!requerido && visitadas.has(`${dir}\0true`))) continue;
    visitadas.add(visita);
    const manifiesto = leerJson(join(dir, 'package.json'));
    const clave = claveDe(manifiesto);
    const nodo = nodos.get(clave) ?? {
      requerido: false,
      dependsOn: [],
      nombre: manifiesto.name,
      version: manifiesto.version,
      licencia: licenciaDeManifiesto(manifiesto),
    };
    nodo.requerido ||= requerido;
    nodos.set(clave, nodo);
    for (const hijo of hijos(dir, manifiesto, clave, false)) {
      const claveHijo = claveDe(leerJson(join(hijo.dir, 'package.json')));
      if (!nodo.dependsOn.includes(claveHijo)) nodo.dependsOn.push(claveHijo);
      pendientes.push({ dir: hijo.dir, requerido: requerido && !hijo.opcional });
    }
  }
  return { directas: [...new Set(directas)], nodos };
}

/** Las carpetas de los workspaces de `carpeta`. Falla si un patrón de `workspaces` no encuentra ninguno. */
export function carpetasDeWorkspaces(carpeta) {
  const { workspaces = [] } = leerJson(join(carpeta, 'package.json'));
  const patrones = Array.isArray(workspaces) ? workspaces : (workspaces.packages ?? []);

  return patrones.flatMap((patron) => {
    const encontrados = globSync(`${patron}/package.json`, { cwd: carpeta });
    if (encontrados.length === 0) throw new Error(`no hay ningún workspace en ${patron}.`);
    return encontrados.map((archivo) => join(carpeta, dirname(archivo)));
  });
}

/**
 * El nombre del paquete de un componente. npm 10 y 11 le ponen a un workspace el de su carpeta (`pdf` por
 * `@arcli/pdf`); el del `purl` (`pkg:npm/%40arcli/pdf@0.1.0`) es siempre el del paquete.
 */
function nombreDeComponente({ name, purl }) {
  const [, nombre] = /^pkg:npm\/(.+)@/.exec(purl ?? '') ?? [];
  return nombre === undefined ? name : decodeURIComponent(nombre);
}

const ETIQUETAS_DE_NPM = new Set(['cdx:npm:package:development', 'cdx:npm:package:extraneous']);

/**
 * Recorta el SBOM CycloneDX completo de `npm sbom` al árbol de producción: cada componente una vez, con el scope del
 * árbol (`required`, u `optional` si solo se llega por `optionalDependencies`), sin las etiquetas de desarrollo que
 * npm pone mal sobre un árbol hoisted, y con el grafo del árbol. Falla si no tiene la forma esperada, si no trae
 * componentes o si le falta alguno del árbol.
 */
export function sbomDeProduccion(sbom, arbol) {
  const raiz = sbom?.metadata?.component?.['bom-ref'];
  if (sbom?.bomFormat !== 'CycloneDX' || !Array.isArray(sbom.components) || raiz === undefined) {
    throw new Error('npm sbom no devolvió un SBOM CycloneDX con su componente raíz y una lista de componentes.');
  }
  if (sbom.components.length === 0) throw new Error('el SBOM vino sin componentes.');
  if (arbol.nodos.size === 0) throw new Error('el SBOM vino sin componentes de producción.');
  const porClave = new Map();
  for (const componente of sbom.components) {
    const name = nombreDeComponente(componente);
    const clave = `${name}@${componente.version}`;
    if (!porClave.has(clave)) porClave.set(clave, { ...componente, name });
  }
  const faltantes = [...arbol.nodos.keys()].filter((clave) => !porClave.has(clave));
  if (faltantes.length > 0) throw new Error(`el SBOM no trae: ${faltantes.join(', ')}.`);

  const refDe = (clave) => porClave.get(clave)['bom-ref'];
  const components = [];
  for (const componente of porClave.values()) {
    const nodo = arbol.nodos.get(`${componente.name}@${componente.version}`);
    if (nodo === undefined) continue;
    const corregido = { ...componente, scope: nodo.requerido ? 'required' : 'optional' };
    // npm lee distinto la licencia según su versión (el viejo `licenses`, por ejemplo): si no la trae, va la del
    // package.json instalado. El control usa siempre la del package.json (ver `main`).
    if (licenciaDeComponente(componente) === undefined && nodo.licencia !== undefined) {
      corregido.licenses = [
        /\s(OR|AND|WITH)\s/i.test(nodo.licencia) ? { expression: nodo.licencia } : { license: { name: nodo.licencia } },
      ];
    }
    if (componente.properties) {
      corregido.properties = componente.properties.filter(({ name }) => !ETIQUETAS_DE_NPM.has(name));
    }
    components.push(corregido);
  }
  return {
    ...sbom,
    components,
    dependencies: [
      { ref: raiz, dependsOn: arbol.directas.map(refDe) },
      ...components.map((componente) => ({
        ref: componente['bom-ref'],
        dependsOn: arbol.nodos.get(`${componente.name}@${componente.version}`).dependsOn.map(refDe),
      })),
    ],
  };
}

/** Corre `npm sbom` sobre todo lo instalado en `carpeta` y devuelve el SBOM CycloneDX. */
function sbomCompleto(carpeta) {
  // --include: que NODE_ENV=production o npm_config_omit (los gestores los pasan) no recorten el SBOM sin avisar.
  const [comando, args] = npm([
    'sbom',
    '--sbom-format',
    'cyclonedx',
    '--sbom-type',
    'library',
    '--include=dev',
    '--include=optional',
    '--include=peer',
  ]);
  // Sin shell salvo que no se encuentre el npm de este Node y quede `npm.cmd` (Windows).
  const shell = /\.cmd$/i.test(comando);
  const resultado = spawnSync(shell ? `"${comando}"` : comando, args, {
    cwd: carpeta,
    encoding: 'utf8',
    env: { ...process.env, NO_UPDATE_NOTIFIER: '1' },
    maxBuffer: 64 * 1024 * 1024,
    shell,
  });
  if (resultado.status !== 0) {
    const detalle = (resultado.stderr || resultado.error?.message || '').trim();
    throw new Error(`npm sbom salió con ${resultado.status ?? 'error'}.\n${detalle}`);
  }
  try {
    return JSON.parse(resultado.stdout);
  } catch {
    throw new Error('npm sbom no devolvió JSON.');
  }
}

function main() {
  const { values, positionals } = parseArgs({ options: { sbom: { type: 'string' } }, allowPositionals: true });
  const carpeta = positionals[0] ?? process.cwd();
  let sbom;
  let nodos;
  try {
    const completo = sbomCompleto(carpeta);
    const arbol = arbolDeProduccion(carpeta);
    sbom = sbomDeProduccion(completo, arbol);
    nodos = new Map(arbol.nodos);
    for (const workspace of carpetasDeWorkspaces(carpeta)) {
      for (const [clave, nodo] of arbolDeProduccion(carpeta, workspace).nodos) nodos.set(clave, nodo);
    }
  } catch (error) {
    console.error(`No se pudo armar el árbol de dependencias de producción: ${error.message}`);
    console.error('Qué hacer, en el comentario de scripts/licenses/check-licenses.mjs.');
    process.exit(1);
  }
  // La licencia del control es la del package.json instalado, no la del SBOM: así da lo mismo con npm 10, 11 o 12.
  const componentes = [...nodos.values()].map(({ nombre, version, licencia }) => ({
    name: nombre,
    version,
    licenses: licencia === undefined ? [] : [{ expression: licencia }],
  }));
  const rechazadas = licenciasRechazadas(componentes);
  if (rechazadas.length > 0) {
    console.error('Dependencias de producción con una licencia no permitida:');
    for (const { nombre, version, licencia } of rechazadas) console.error(`  ${nombre}@${version}: ${licencia}`);
    console.error('La lista y las excepciones están en scripts/licenses/check-licenses.mjs.');
    process.exit(1);
  }
  if (values.sbom) writeFileSync(values.sbom, `${JSON.stringify(sbom, null, 2)}\n`);
  console.log(`Licencias: ${componentes.length} dependencias de producción, todas permitidas.`);
}

if (import.meta.main) main();
