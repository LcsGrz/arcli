#!/usr/bin/env node
// Falla si un bun.lock trae un paquete que no sale del registro de npm o que no tiene hash de integridad. Es el control
// que antes hacía lockfile-lint sobre yarn.lock (lockfile-lint no lee bun.lock): sin él, un cambio al lockfile en un PR
// podría apuntar una dependencia a un repo de git, a un tarball de otro servidor o a una carpeta, y `bun install
// --frozen-lockfile` lo instalaría sin decir nada. Corre en `bun run lint` (guardarraíles): en el CI y antes de cada push.
//
// Cada entrada de `packages` es `[ "nombre@versión", registro, { dependencias }, "sha512-…" ]`. Se exige que la versión
// sea semver (no `github:`, `git+`, `file:`, `link:` ni una URL), que el nombre coincida con el final de la clave (la
// clave de una copia anidada es `padre/…/nombre`), que el registro sea el de siempre (vacío o el de npm) y que el hash
// sea sha512. La única excepción son los paquetes del propio repo (`nombre@workspace:carpeta`): la carpeta tiene que
// ser uno de los `workspaces` del mismo lockfile, con ese nombre.
//
// Uso: node scripts/lint/check-bun-lock.mjs bun.lock [site/bun.lock …]
import { readFileSync } from 'node:fs';

const NPM_REGISTRY = 'https://registry.npmjs.org/';
const SEMVER = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
const SHA512 = /^sha512-[A-Za-z0-9+/]+=*$/;

/** bun.lock es JSON con comas al final de objetos y listas. */
export function parseBunLock(text) {
  return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'));
}

/** Los problemas de un bun.lock ya leído, uno por texto. Vacío si está bien. */
export function findBunLockProblems(lock) {
  if (typeof lock?.packages !== 'object' || lock.packages === null) return ['no tiene "packages"'];

  return Object.entries(lock.packages).flatMap(([key, entry]) => entryProblems(key, entry, lock.workspaces ?? {}));
}

/** `nombre@workspace:carpeta` vale solo si la carpeta es un workspace del lockfile con ese nombre. */
function workspaceProblems(key, spec, workspaces) {
  const [name, folder] = spec.split('@workspace:');

  if (key !== name || workspaces[folder]?.name !== name) {
    return [`${key}: "${spec}" no es un workspace de este repo`];
  }

  return [];
}

function entryProblems(key, entry, workspaces) {
  if (!Array.isArray(entry) || typeof entry[0] !== 'string') return [`${key}: la entrada no tiene "nombre@versión"`];

  const [spec, registry, , integrity] = entry;

  if (spec.includes('@workspace:')) return workspaceProblems(key, spec, workspaces);

  const at = spec.lastIndexOf('@');
  const name = spec.slice(0, at);
  const version = spec.slice(at + 1);
  const problems = [];

  if (at <= 0 || !SEMVER.test(version)) problems.push(`${key}: "${spec}" no es una versión del registro`);
  if (key !== name && !key.endsWith(`/${name}`)) problems.push(`${key}: el nombre "${name}" no coincide con la clave`);
  if (registry !== '' && registry !== NPM_REGISTRY) problems.push(`${key}: se baja de ${registry}`);
  if (typeof integrity !== 'string' || !SHA512.test(integrity)) problems.push(`${key}: no tiene hash sha512`);

  return problems;
}

function main() {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('Uso: node scripts/lint/check-bun-lock.mjs bun.lock [otro/bun.lock …]');
    process.exit(2);
  }

  let failed = false;
  for (const file of files) {
    const problems = findBunLockProblems(parseBunLock(readFileSync(file, 'utf8')));
    if (problems.length === 0) continue;

    failed = true;
    console.error(`${file}:\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
  }

  if (failed) process.exit(1);
  console.log(`✓ ${files.join(', ')}: todos los paquetes salen del registro de npm con sha512`);
}

if (import.meta.main) main();
