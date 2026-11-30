#!/usr/bin/env node
// Falla si una dependencia de producción (lo que se instala con `arcli`) tiene una licencia que no está en la lista
// permitida: GPL, AGPL, LGPL, SSPL, sin licencia declarada, UNLICENSED o cualquier otra que no esté abajo. Cuenta
// también las dependencias de las dependencias. Corre en `yarn lint` (guardarraíles): en el CI, en el release y antes
// de cada push. Con `--sbom <archivo>` guarda además el SBOM CycloneDX de ese mismo árbol (el que se adjunta a cada
// release).
//
// El árbol sale de `npm sbom` completo, recorriendo su grafo desde las `dependencies` de package.json. No se usa
// `npm sbom --omit dev`: sobre el árbol que instala yarn deja afuera dependencias de producción que también usa una de
// desarrollo (commander, zod, semver y otras 8 el 30/11/2026) y suma alguna que no es de producción.
//
// Si el árbol no se puede armar, falla en vez de dar todo por permitido: `npm sbom` con error, un SBOM sin componentes
// o sin alguna dependencia directa de package.json. Con "npm error code ESBOMPROBLEMS", npm encontró el árbol
// instalado incompleto o inconsistente (una dependencia o un peer faltante o con versión inválida, que lista abajo):
// corré `yarn install --frozen-lockfile` y, si sigue, revisá esa dependencia en yarn.lock; no lo saltees.
//
// Uso: node scripts/licenses/check-licenses.mjs [--sbom archivo.cdx.json] [carpeta del proyecto]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
export const EXCEPCIONES = new Map();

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

/** La licencia declarada de un componente CycloneDX, como expresión SPDX; `undefined` si no declara ninguna. */
export function licenciaDeComponente(componente) {
  const partes = (componente.licenses ?? [])
    .map((entrada) => entrada.expression ?? entrada.license?.id ?? entrada.license?.name)
    .filter((parte) => typeof parte === 'string' && parte.trim() !== '');
  if (partes.length === 0) return undefined;
  // npm sbom no genera varias entradas (el viejo campo `licenses` de package.json lo junta con OR en una expresión).
  // Si otro generador lo hiciera, se exige que estén permitidas todas.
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

/**
 * Recorta un SBOM CycloneDX completo a las dependencias de producción: lo que se alcanza en su grafo desde las
 * dependencias directas de producción (`dependencies` y `optionalDependencies` de package.json). Falla si no tiene la
 * forma esperada, si no trae componentes, si falta una dependencia directa o si el grafo nombra un componente que no
 * está.
 */
export function sbomDeProduccion(sbom, paquete) {
  if (sbom?.bomFormat !== 'CycloneDX' || !Array.isArray(sbom.components) || !Array.isArray(sbom.dependencies)) {
    throw new Error('npm sbom no devolvió un SBOM CycloneDX con componentes y dependencias.');
  }
  if (sbom.components.length === 0) throw new Error('el SBOM vino sin componentes.');
  const raiz = sbom.metadata?.component?.['bom-ref'];
  const porRef = new Map(sbom.components.map((componente) => [componente['bom-ref'], componente]));
  const grafo = new Map(sbom.dependencies.map(({ ref, dependsOn }) => [ref, dependsOn ?? []]));
  const directas = new Set(Object.keys({ ...paquete?.dependencies, ...paquete?.optionalDependencies }));

  const pendientes = (grafo.get(raiz) ?? []).filter((ref) => directas.has(porRef.get(ref)?.name));
  const faltantes = [...directas].filter((nombre) => !pendientes.some((ref) => porRef.get(ref).name === nombre));
  if (faltantes.length > 0) throw new Error(`al SBOM le faltan dependencias directas: ${faltantes.join(', ')}.`);

  const alcanzados = new Set(pendientes);
  while (pendientes.length > 0) {
    for (const ref of grafo.get(pendientes.pop()) ?? []) {
      if (alcanzados.has(ref)) continue;
      alcanzados.add(ref);
      pendientes.push(ref);
    }
  }
  const huerfanos = [...alcanzados].filter((ref) => !porRef.has(ref));
  if (huerfanos.length > 0) throw new Error(`el SBOM nombra componentes que no trae: ${huerfanos.join(', ')}.`);

  const components = sbom.components.filter((componente) => alcanzados.has(componente['bom-ref']));
  if (components.length === 0) throw new Error('el SBOM vino sin componentes de producción.');
  return {
    ...sbom,
    components,
    dependencies: sbom.dependencies
      .filter(({ ref }) => ref === raiz || alcanzados.has(ref))
      .map((dependencia) => ({
        ...dependencia,
        dependsOn: (dependencia.dependsOn ?? []).filter((ref) => alcanzados.has(ref)),
      })),
  };
}

/** Corre `npm sbom` sobre todo lo instalado en `carpeta` y devuelve el SBOM CycloneDX. */
function sbomCompleto(carpeta) {
  const [comando, args] = npm(['sbom', '--sbom-format', 'cyclonedx', '--sbom-type', 'library']);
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
  try {
    const paquete = JSON.parse(readFileSync(join(carpeta, 'package.json'), 'utf8'));
    sbom = sbomDeProduccion(sbomCompleto(carpeta), paquete);
  } catch (error) {
    console.error(`No se pudo armar el árbol de dependencias de producción: ${error.message}`);
    console.error('Qué hacer, en el comentario de scripts/licenses/check-licenses.mjs.');
    process.exit(1);
  }
  const componentes = sbom.components;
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
