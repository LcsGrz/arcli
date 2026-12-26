#!/usr/bin/env node
// `bun run dev` y `bun run dev:prod`: corren el CLI desde src/ con tsx. Solo desarrollo; el CLI publicado no pasa por acá.
//
// `bun run dev` usa una carpeta de datos propia (la del sistema con el nombre `arcli-dev`) salvo que ARCLI_CONFIG_DIR
// ya venga definida, y es solo testing: si la carpeta tiene el entorno en producción o un certificado de producción,
// o el comando pide producción, frena antes de correr. `bun run dev:prod` usa la carpeta real, a propósito, y lo avisa.
// Detalle: docs/development.md#config-de-desarrollo.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { writeNotice } from './aviso.mjs';

export const DEV_APP_NAME = 'arcli-dev';
const VARIABLE = 'ARCLI_CONFIG_DIR';
// Sus `paths` llevan `@arcli/pdf` al fuente de packages/pdf: así `dev` anda sin compilar el paquete.
const TSCONFIG = fileURLToPath(new URL('../../tsconfig.typecheck.json', import.meta.url));
const CLI_ENTRY = fileURLToPath(new URL('../../src/cli/index.ts', import.meta.url));

/** Claves de la config que apuntan a producción. Con alguna, la carpeta de dev deja de ser solo testing. */
const PRODUCTION_CREDENTIALS = [
  ['cert', 'produccion'],
  ['key', 'produccion'],
  ['exportacion', 'cert', 'produccion'],
  ['exportacion', 'key', 'produccion'],
];

/** Comandos que no hablan con ARCA: andan aunque la carpeta apunte a producción, para poder arreglarla. */
const SAFE_COMMANDS = new Set(['config', 'storybook']);

/**
 * El entorno con que corre el CLI. En `dev`, ARCLI_CONFIG_DIR explícita se respeta y si no, la carpeta `arcli-dev`.
 * En `prod`, sin ARCLI_CONFIG_DIR (aunque venga heredada), así el CLI resuelve la de siempre (la real).
 */
export function resolveDevEnvironment({ env, mode, devDirectory }) {
  const next = { ...env };

  if (mode === 'prod') {
    delete next[VARIABLE];
    return { directory: undefined, env: next };
  }

  const custom = env[VARIABLE]?.trim();
  const directory = custom ? resolve(custom) : devDirectory();
  next[VARIABLE] = directory;

  return { directory, env: next };
}

function valueAt(object, path) {
  return path.reduce((current, key) => (current && typeof current === 'object' ? current[key] : undefined), object);
}

/** Lee el config.json de la carpeta; si no existe o está roto, `{}` (el CLI dirá qué pasa con un JSON inválido). */
export function readDevConfig(directory, read = readFileSync) {
  try {
    const parsed = JSON.parse(read(join(directory, 'config.json'), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** La config de cada CUIT, si la carpeta tiene varios: ahí van su entorno y sus credenciales, no en la raíz. */
export function readDevIssuers(directory, config) {
  return Array.isArray(config.emisores)
    ? config.emisores.map(({ cuit }) => ({ config: readDevConfig(join(directory, 'datos', String(cuit))), cuit }))
    : [];
}

function asksForProduction(args) {
  const [command, subcommand] = args;
  // `config eliminar cert.produccion` es justamente cómo se arregla la carpeta.
  if (command === 'config' && subcommand === 'eliminar') return false;

  return args.some((arg) => arg === '--produccion' || arg === 'produccion' || arg.endsWith('.produccion'));
}

/**
 * Por qué `bun run dev` no puede correr este comando, o `undefined` si puede. Frena si el comando pide producción
 * (`--produccion`, `config establecer entorno produccion`, `cert.produccion`) o si la carpeta tiene el entorno en
 * producción o un certificado de producción, para cualquiera de sus CUIT (`issuers`); `config` y `storybook` pasan
 * igual, para poder revisarla y arreglarla.
 */
export function productionBlock({ args, config, issuers = [] }) {
  if (asksForProduction(args)) {
    return 'bun run dev es solo testing: este comando usa producción.';
  }

  if (SAFE_COMMANDS.has(args[0])) return undefined;

  // Con varios CUIT, lo de la raíz no se usa: ver docs/configuration.md#varios-cuit.
  const configs = issuers.length > 0 ? issuers : [{ config }];

  return configs.map(productionInConfig).find(Boolean);
}

function productionInConfig({ config, cuit }) {
  const flag = cuit ? ` --emisor ${cuit}` : '';

  if (config.entornoPorDefecto === 'produccion') {
    return `bun run dev es solo testing y la carpeta de desarrollo tiene \`entorno produccion\`. Volvé a testing con \`bun run dev config establecer entorno testing${flag}\`.`;
  }

  const credential = PRODUCTION_CREDENTIALS.find((path) => valueAt(config, path));
  if (credential) {
    return `bun run dev es solo testing y la carpeta de desarrollo tiene \`${credential.join('.')}\`. Sacalo con \`bun run dev config eliminar ${credential.join('.')}${flag}\`.`;
  }

  return undefined;
}

/** Los avisos del wrapper, para `writeNotice`: el uso, la carpeta real con `prod` y el frenado de `dev`. */
export const NOTICES = {
  blocked: (reason, directory) => ({
    lines: [reason, '', `Carpeta: ${directory}`, 'Para usar tu configuración real, a propósito: `bun run dev:prod`.'],
    title: 'Solo testing',
    tone: 'danger',
  }),
  prod: {
    lines: ['`bun run dev:prod` usa tu configuración real de ARCLI.'],
    title: 'Configuración real',
    tone: 'warning',
  },
  usage: { lines: ['Uso: `node scripts/dev/dev.mjs <dev|prod> [comando de arcli]`.'], title: 'Error', tone: 'danger' },
};

async function defaultDevDirectory() {
  const { default: envPaths } = await import('env-paths');
  return resolve(envPaths(DEV_APP_NAME, { suffix: '' }).config);
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode !== 'dev' && mode !== 'prod') {
    writeNotice(NOTICES.usage);
    process.exit(2);
  }

  const fallback = mode === 'dev' ? await defaultDevDirectory() : undefined;
  const { directory, env } = resolveDevEnvironment({ devDirectory: () => fallback, env: process.env, mode });

  if (mode === 'prod') {
    writeNotice(NOTICES.prod);
  } else {
    const config = readDevConfig(directory);
    const reason = productionBlock({ args, config, issuers: readDevIssuers(directory, config) });
    if (reason) {
      writeNotice(NOTICES.blocked(reason, directory));
      process.exit(1);
    }
  }

  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), CLI_ENTRY, ...args], {
    env: { ...env, TSX_TSCONFIG_PATH: TSCONFIG },
    stdio: 'inherit',
  });
  // Ctrl+C en la terminal le llega también al CLI, que decide cómo cerrar: acá solo se espera a que termine. Un
  // SIGTERM a este proceso se le pasa.
  const ignore = () => {};
  const forward = () => child.kill('SIGTERM');
  process.on('SIGINT', ignore);
  process.on('SIGTERM', forward);
  child.on('exit', (code, signal) => {
    process.off('SIGINT', ignore);
    process.off('SIGTERM', forward);
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
