import { InputValidationError } from '../../lib/errors/app-error';
import { resolveCuit } from '../../modules/config/arca-profile';
import { isEquivalentCommandShown } from '../../modules/config/config.schemas';
import { BACK } from '../../modules/interactive/wizard';
import type { OwnerArca } from '../../modules/vouchers/voucher-import.owner';
import { importVouchersCommand } from '../../modules/vouchers/voucher-import.report';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { writeTerminalOutput } from '../../ui';
import { confirmBelow } from '../confirm-below';
import {
  formatImportAsText,
  formatImportInstructions,
  importCancelledPanel,
  nothingToImportPanel,
} from '../import-vouchers-output';
import { OWNER_CHECK_TEXT, planImport, readImportFile } from '../import-vouchers-run';
import { LOCAL_RECORDS_BUSY_TEXT, LOCAL_RECORDS_WAITING_TEXT, writeLocalDataNotices } from '../local-records';

import { actionChoice } from './action-choice';
import { waitForArca, waitForLocalSaves } from './arca-wait';
import { equivalentCommandPanel } from './equivalent-command-panel';
import { askPathStep, chooseOne, isPromptCancellation } from './prompts';
import type { InteractiveSession } from './session';
import { showAssistantError } from './show-assistant-error';

/*
 * "Importar de ARCA", en "Mis comprobantes": lo mismo que `arcli comprobantes importar`, con los pasos para bajar el
 * archivo y el selector de "Cargar un archivo". No emite nada.
 */

const FILE_QUESTION = '¿Qué archivo importamos?';
const FILE_EXTENSIONS = ['.csv'] as const;

/** Lo que se le pregunta a ARCA para saber de quién es el archivo, con las conexiones de la sesión. */
function openArca(session: InteractiveSession, service: string): OwnerArca {
  if (service === 'wsfex') {
    const gateway = new ArcaClientFactory().createExportGateway(session.runtime);

    return {
      pointsOfSale: async () => (await gateway.getSalesPoints()).map(({ number }) => number),
      query: async ({ numero, puntoVenta, tipo }) =>
        (await gateway.getVoucher({ arcaType: tipo, number: numero, pointOfSale: puntoVenta })) ?? undefined,
    };
  }

  return {
    pointsOfSale: async () =>
      (await new ArcaParametersGateway(session.arca).getSalesPoints()).map(({ number }) => number),
    query: ({ numero, puntoVenta, tipo }) => session.historyGateway.getVoucher(numero, puntoVenta, tipo),
  };
}

/** La vista previa del archivo. Con la base tomada por otro ARCLI, el spinner lo dice. */
function plan(session: InteractiveSession, path: string) {
  const { runtime } = session;
  const file = readImportFile(path);
  let busy: () => void = () => undefined;

  if (file.archivo === 'recibidos') {
    throw new InputValidationError(
      'Es el archivo de comprobantes recibidos: acá se importan los emitidos.',
      undefined,
      `Los recibidos se importan con \`${importVouchersCommand(path, 'produccion', process.platform)}\`.`,
    );
  }

  return planImport(runtime, resolveCuit(runtime.config), file, {
    assistant: true,
    checkingOwner: (check) => waitForArca(OWNER_CHECK_TEXT, check, { query: true }),
    onWaiting: () => busy(),
    openArca: (service) => openArca(session, service),
    waiting: (step, run) =>
      // Guardando, Ctrl+C no deja de esperar: diría "cancelado" de algo que se guarda igual.
      step === 'guardar'
        ? waitForLocalSaves('Guardando en esta computadora...', (setText) => {
            busy = () => setText(LOCAL_RECORDS_WAITING_TEXT);

            return run();
          })
        : waitForArca(
            'Leyendo lo guardado en esta computadora...',
            (_signal, setText) => {
              busy = () => setText(LOCAL_RECORDS_BUSY_TEXT);

              return run();
            },
            { pending: true },
          ),
  });
}

function writeCommand({ runtime }: InteractiveSession, path: string, commandEnvironment?: 'produccion'): void {
  if (isEquivalentCommandShown(runtime.config)) {
    writeTerminalOutput(equivalentCommandPanel(importVouchersCommand(path, commandEnvironment, process.platform)));
  }
}

/** La lista de Mis comprobantes ocupa la pantalla entera: el resultado queda a la vista hasta que se pida volver. */
async function waitBeforeLeaving(backLabel: string): Promise<void> {
  await chooseOne('¿Y ahora?', [actionChoice('back', backLabel, true)], true, {
    escapeValue: true,
    filter: false,
  });
}

/** Lo que se haría y, si se confirma, lo que se hizo. Devuelve si guardó algo. */
async function confirmAndSave(
  session: InteractiveSession,
  path: string,
  { hasChanges, planned, preview, save }: Awaited<ReturnType<typeof plan>>,
  backLabel: string,
): Promise<boolean> {
  const shown = formatImportAsText({ ...preview, assistant: true });

  if (!hasChanges) {
    writeTerminalOutput([shown, nothingToImportPanel(planned)].join('\n\n'));
    writeCommand(session, path, preview.commandEnvironment);
    await waitBeforeLeaving(backLabel);

    return false;
  }

  let confirmed: boolean;

  try {
    confirmed = await confirmBelow(shown, '¿Los importamos?', 'Sí, importar', 'No, dejarlo');
  } catch (error) {
    if (isPromptCancellation(error)) {
      writeTerminalOutput(importCancelledPanel());
    }

    throw error;
  }

  if (!confirmed) {
    writeTerminalOutput(importCancelledPanel());

    return false;
  }

  const { notices, result } = await save();

  writeTerminalOutput(formatImportAsText({ ...result, assistant: true }));
  writeLocalDataNotices(notices);
  writeCommand(session, path, preview.commandEnvironment);
  await waitBeforeLeaving(backLabel);

  return true;
}

/**
 * Explica cómo bajar el archivo, lo pide hasta que sirva uno y lo importa; Esc vuelve sin guardar. `backLabel` es a
 * dónde se vuelve después. Devuelve si guardó algo.
 */
export async function runImportVouchersFlow(
  session: InteractiveSession,
  backLabel = 'Volver a Mis comprobantes',
): Promise<boolean> {
  writeTerminalOutput(formatImportInstructions());

  for (;;) {
    const path = await askPathStep(FILE_QUESTION, { extensions: FILE_EXTENSIONS });

    if (path === BACK) {
      return false;
    }

    let planned: Awaited<ReturnType<typeof plan>>;

    try {
      planned = await plan(session, path);
    } catch (error) {
      // Lo que está mal es el archivo (no es el de emitidos, o es de otro CUIT): se elige otro.
      if (!(error instanceof InputValidationError)) {
        throw error;
      }

      await showAssistantError(error);
      continue;
    }

    return confirmAndSave(session, path, planned, backLabel);
  }
}
