import type { Command } from 'commander';
import { join } from 'node:path';

import { DEBUG_PREFIX, debugLog, isDebugging, setDebugOutput } from '../lib/debug/debug-log';
import { isEnvVarOn } from '../lib/env-vars';
import { tildePath } from '../lib/paths/mask-path';
import { openCappedLog } from '../services/files/capped-log';
import type { ScriptResult } from '../services/process/run-node-script';
import { noticePanel, writeTerminalError } from '../ui';

import { commandNames, usedFlagNames } from './command-exits';
import { dataDirectory } from './data-directory';
import type { GlobalCliOptions } from './types';
import { CLI_VERSION } from './version';

const DEBUG_FLAG = '--debug';
/** @internal Exportado para los tests. */
export const DEBUG_FILE = 'debug.log';
const DEBUG_FILE_MAX_BYTES = 2 * 1024 * 1024;

const writeToStderr = (line: string): void => void process.stderr.write(`${line}\n`);

/** En el asistente va a un archivo, que no ensucia la pantalla, y al salir se dice dónde quedó. */
function openAssistantLog(): ((line: string) => void) | undefined {
  const path = join(dataDirectory(), DEBUG_FILE);

  try {
    const write = openCappedLog(path, DEBUG_FILE_MAX_BYTES);

    // Al salir del proceso: el asistente termina por muchos lados.
    process.once('exit', () =>
      writeTerminalError(() => noticePanel(`Lo que hizo ARCLI quedó en ${tildePath(path)}`, 'muted')),
    );

    return write;
  } catch {
    writeTerminalError(() => noticePanel(`No se pudo crear ${tildePath(path)}: se sigue sin \`--debug\`.`, 'warning'));

    return undefined;
  }
}

/** Prende `--debug`, si se pidió con el flag o con `ARCLI_DEBUG=1`. */
export function startDebug({
  argv,
  assistant,
  env,
}: {
  readonly argv: readonly string[];
  readonly assistant: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
}): void {
  if (!argv.includes(DEBUG_FLAG) && !isEnvVarOn(env.ARCLI_DEBUG)) {
    return;
  }

  setDebugOutput(assistant ? openAssistantLog() : writeToStderr);
  debugLog('inicio', {
    arcli: CLI_VERSION,
    node: process.version,
    sistema: `${process.platform}-${process.arch}`,
  });
}

/** El entorno del comando; con la config rota, el error lo da el comando. */
async function environmentOf(options: GlobalCliOptions) {
  const [{ withConfigService }, { resolveEnvironment }] = await Promise.all([
    import('./config-service'),
    import('../modules/config/arca-profile'),
  ]);

  try {
    return withConfigService((service) => resolveEnvironment(options, service.getConfig()));
  } catch {
    return undefined;
  }
}

/** Suma `--debug` a cualquier comando y anota cuál se corrió: de sus flags, solo los nombres. */
export function registerDebugOption(program: Command): void {
  program.option(DEBUG_FLAG, 'mostrar en stderr qué hace ARCLI paso a paso, sin datos privados');
  program.hook('preAction', async (_program, command) => {
    if (isDebugging()) {
      debugLog('comando', {
        comando: commandNames(command).join(' '),
        flags: usedFlagNames(command),
        entorno: await environmentOf(command.optsWithGlobals<GlobalCliOptions>()),
      });
    }
  });
}

/** Los argumentos de un `arcli` que lanza este: con `--debug`, también lo lleva. */
export const withDebugFlag = (args: readonly string[]): readonly string[] =>
  isDebugging() ? [DEBUG_FLAG, ...args] : args;

/** Pasa a este stderr las líneas de `--debug` del `arcli` que se lanzó, y devuelve lo demás como si no estuvieran. */
export function forwardDebug(result: ScriptResult): ScriptResult {
  if (!isDebugging()) {
    return result;
  }

  const lines = result.stderr.split('\n');
  const isDebug = (line: string) => line.startsWith(DEBUG_PREFIX);

  lines.filter(isDebug).forEach(writeToStderr);

  return { ...result, stderr: lines.filter((line) => !isDebug(line)).join('\n') };
}
