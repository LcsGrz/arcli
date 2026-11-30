#!/usr/bin/env node
// Falla si una dependencia de producción (lo que se instala con `arcli`) tiene una licencia que no está en la lista
// permitida: GPL, AGPL, LGPL, SSPL, sin licencia declarada, UNLICENSED o cualquier otra que no esté abajo. El árbol lo
// arma `npm sbom --omit dev` (el mismo que se adjunta a cada release), así que cuenta también las dependencias de
// las dependencias. Corre en `yarn lint` (guardarraíles): en el CI, en el release y antes de cada push.
//
// Uso: node scripts/licenses/check-licenses.mjs [carpeta del proyecto]
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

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
 * Paquetes autorizados con una licencia fuera de la lista. Aplica solo mientras la licencia declarada sea exactamente
 * la de acá: si el paquete la cambia, vuelve a fallar y hay que revisarlo de nuevo. Cada una lleva fecha y motivo.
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
  // Varias entradas (el viejo campo `licenses` de package.json): se exige que estén permitidas todas.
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

/** Corre `npm sbom` sobre las dependencias de producción instaladas en `carpeta` y devuelve sus componentes. */
function componentesDeProduccion(carpeta) {
  const windows = process.platform === 'win32';
  const resultado = spawnSync(
    windows ? 'npm.cmd' : 'npm',
    ['sbom', '--omit', 'dev', '--sbom-format', 'cyclonedx', '--sbom-type', 'library'],
    { cwd: carpeta, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: windows },
  );
  if (resultado.status !== 0) {
    throw new Error(`npm sbom falló (${resultado.status}): ${resultado.stderr || resultado.error?.message}`);
  }
  return JSON.parse(resultado.stdout).components ?? [];
}

function main() {
  const carpeta = process.argv[2] ?? process.cwd();
  const componentes = componentesDeProduccion(carpeta);
  const rechazadas = licenciasRechazadas(componentes);
  if (rechazadas.length > 0) {
    console.error('Dependencias de producción con una licencia no permitida:');
    for (const { nombre, version, licencia } of rechazadas) console.error(`  ${nombre}@${version}: ${licencia}`);
    console.error('La lista y las excepciones están en scripts/licenses/check-licenses.mjs.');
    process.exit(1);
  }
  console.log(`Licencias: ${componentes.length} dependencias de producción, todas permitidas.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
