#!/usr/bin/env node

import { debugError } from '../lib/debug/debug-error';
import { COMPLETE_COMMAND } from '../modules/completion/shell-scripts';
import { renderUpdateNoticePanel } from '../modules/update-check/update-check.presenter';
import { OWNER_ONLY_UMASK } from '../services/files/restrict-to-owner';
import { writeTerminalError } from '../ui';

import { exitWhenWritten, settleOutput, watchOutputs } from './closed-output';
import { isSilentExit } from './command-exits';
import { startDebug } from './debug';
import { normalizeHelpArgv } from './help-argv';
import { wasAssistantOpened } from './interactive/output-guard';
import { isInteractiveTerminal } from './interactive-terminal';
import { finishCut } from './interruption';
import { takeLeadingIssuer } from './issuer-option';
import { createProgram } from './program';
import { ReportedError } from './reported-error';
import { applyConfiguredTheme } from './theme';
import { checkCliUpdate } from './update-check';

const outputFailures = watchOutputs();

// Tickets de ARCA, config y PDFs se crean solo para el usuario (el SDK escribe los tickets con permisos por defecto).
process.umask(OWNER_ONLY_UMASK);

// Lo que escribe los errores trae la config y las preguntas: se carga recien al fallar, no en cada Tab ni en la ayuda.
const loadErrorOutput = () => import('./error-output');

let errorsAsJson: boolean | undefined;
let commandError: unknown;
let outputFailureReported = false;
// Se decide recien al fallar: puede leer la config.
// El asistente no tiene salida JSON: una vez abierto, `json=true` de la config no cuenta.
const shouldPrintErrorsAsJson = async (): Promise<boolean> => {
  const { shouldPrintErrorAsJson } = await loadErrorOutput();

  return (errorsAsJson ??= shouldPrintErrorAsJson(process.argv, wasAssistantOpened() ? () => false : undefined));
};
// Antes de armar nada que se pinte.
applyConfiguredTheme();

const program = createProgram();
// El autocompletado corre en cada Tab: recibe las palabras tal cual y no busca actualizaciones.
const isCompletion = process.argv[2] === COMPLETE_COMMAND;
const argv = isCompletion ? process.argv : normalizeHelpArgv(takeLeadingIssuer(process.argv), isInteractiveTerminal());
const useJson = process.argv.includes('--json');
const commandName = argv.slice(2).find((arg) => !arg.startsWith('-'));
// El modo interactivo muestra la actualizacion como primera opcion del menu, no al cerrar.
const isInteractiveMode = commandName === 'interactivo';
// Lo abre un programa de IA: nadie leería el aviso.
const isMcp = commandName === 'mcp';

if (!isCompletion) {
  startDebug({ argv, assistant: isInteractiveMode && isInteractiveTerminal(), env: process.env });
}

// El comando no espera a npm: si al terminar no contesto, se cancela y el proximo reintenta.
const updateCheck = new AbortController();
const updateCheckPromise =
  useJson || isInteractiveMode || isCompletion || isMcp
    ? Promise.resolve(null)
    : checkCliUpdate({ signal: updateCheck.signal }).catch(() => null);

program
  .parseAsync(argv)
  .finally(() => updateCheck.abort())
  .then(async () => {
    await finishCut(reportLostOutput, () => void exitWhenWritten(reportLostOutput));

    const updateResult = await updateCheckPromise;

    if (!updateResult) {
      return;
    }

    await settleOutput('stdout');

    // Si va a ir el JSON de la salida que no se pudo escribir, no va: igual que con cualquier error en JSON.
    if (!outputFailures.has('stdout') || !(await shouldPrintErrorsAsJson())) {
      writeTerminalError(() => renderUpdateNoticePanel(updateResult));
    }
  })
  .catch(async (error: unknown) => {
    commandError = error;

    // Ayuda y versión no son errores.
    if (!isSilentExit(error) || error instanceof ReportedError) {
      debugError(error);
    }

    if (isSilentExit(error)) {
      process.exitCode = error.exitCode;
    } else {
      const json = await shouldPrintErrorsAsJson();

      // Con JSON se espera a saber si stdout fallo, para que stderr siga siendo un solo documento.
      if (json) {
        await settleOutput('stdout');
        outputFailureReported = outputFailures.has('stdout');
      }

      process.exitCode = (await loadErrorOutput()).reportCliError(error, json, outputFailures);
    }

    // Cortado por una señal no hay `beforeExit`.
    await finishCut(reportLostOutput, () => void exitWhenWritten(reportLostOutput));
  });

async function reportLostOutput(): Promise<void> {
  if (outputFailures.size === 0) {
    return;
  }

  process.exitCode ||= 1;

  if (!outputFailureReported) {
    const json = await shouldPrintErrorsAsJson();

    (await loadErrorOutput()).reportOutputFailure(outputFailures, { commandError, json });
  }
}

// Recien aca no queda ninguna escritura pendiente: todo error de las salidas ya se sabe.
process.once('beforeExit', () => void reportLostOutput());
