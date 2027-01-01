import { buildSummaryCommand } from '../../modules/billed-summary/billed-summary.command-line';
import { summaryFile } from '../../modules/billed-summary/billed-summary.export';
import { confirmationRange } from '../../modules/billed-summary/billed-summary.period';
import type { BilledSummary } from '../../modules/billed-summary/billed-summary.types';
import { resolveCuit } from '../../modules/config/arca-profile';
import { isEquivalentCommandShown } from '../../modules/config/config.schemas';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { IMPORT_COMMAND } from '../../modules/vouchers/voucher-series';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalOutput } from '../../ui';
import { LOCAL_RECORDS_BUSY_TEXT } from '../local-records';
import { formatExportedSummary, formatSummaryAsText, summaryHeadline } from '../summary-output';
import { askImportConfirmation, openSummaryPorts, readSummary, type SummaryPorts } from '../summary-run';

import { actionChoice } from './action-choice';
import { waitForArca } from './arca-wait';
import { copyCommandKey } from './copy-command-key';
import { equivalentCommandPanel } from './equivalent-command-panel';
import { exportFileFlow } from './export-file.flow';
import { runImportVouchersFlow } from './import-vouchers.flow';
import { BACK_CHOICE, chooseOne } from './prompts';
import type { InteractiveSession } from './session';
import { showingErrors } from './show-assistant-error';

/** Lo que está en pantalla. */
interface Shown {
  readonly anterior: boolean;
  readonly command: string;
  readonly summary: BilledSummary;
}

/** Las preguntas y el resumen, como el comando; `BACK` si se volvió desde la primera pregunta. */
async function showSummary(
  session: InteractiveSession,
  cuit: number,
  ports: SummaryPorts | undefined,
  anterior: boolean,
): Promise<Back | Shown> {
  const { runtime } = session;
  const now = systemClock.now();
  // En testing no se pregunta: nunca se puede comprobar.
  const confirmation = ports
    ? await askImportConfirmation(confirmationRange(now, anterior), { back: true })
    : 'sin-preguntar';

  if (confirmation === BACK) {
    return BACK;
  }

  const summary = await waitForArca(
    ports ? 'Consultando ARCA...' : 'Leyendo lo guardado en esta computadora...',
    (signal, setText) =>
      readSummary({
        anterior,
        confirmation,
        cuit,
        now,
        onWaiting: () => setText(LOCAL_RECORDS_BUSY_TEXT),
        ports,
        runtime,
        signal,
      }),
    { pending: !ports },
  );
  const command = buildSummaryCommand({
    anterior,
    environment: runtime.environment === runtime.config.entornoPorDefecto ? undefined : runtime.environment,
    todoImportado: confirmation === 'todo-importado',
  });

  writeTerminalOutput(formatSummaryAsText(summary));

  if (isEquivalentCommandShown(runtime.config)) {
    writeTerminalOutput(equivalentCommandPanel(command));
  }

  return { anterior, command, summary };
}

type Action = 'exportar' | 'importar' | 'periodo';

/**
 * "Cuánto te queda del tope del monotributo", como `arcli resumen`: las mismas preguntas y el mismo texto. Después se
 * puede exportar, ver el otro período y, si falta algo que se trae del archivo de ARCA, importarlo y volver a calcular.
 */
export async function runSummaryQuery(session: InteractiveSession): Promise<void> {
  const { runtime } = session;
  const cuit = resolveCuit(runtime.config);
  const ports =
    runtime.environment === 'testing'
      ? undefined
      : openSummaryPorts(session.arca, { cuit, environment: runtime.environment }, () =>
          new ArcaClientFactory().createExportGateway(runtime),
        );
  let shown = await showSummary(session, cuit, ports, false);
  let last: Action | undefined;

  while (shown !== BACK) {
    const { anterior, command, summary } = shown;
    // Los faltantes de testing no se arreglan importando: solo hay archivo en producción.
    const importable =
      runtime.environment === 'produccion' &&
      summary.faltantes.some(({ comando }) => comando.startsWith(IMPORT_COMMAND));
    const action = await chooseOne<Action | Back>(
      // El número principal se repite: en una terminal de 24 filas la ficha queda arriba.
      `${summaryHeadline(summary)} ¿Y ahora?`,
      [
        ...(importable ? [actionChoice('add', 'Importar de ARCA', 'importar' as const)] : []),
        actionChoice('arrow', anterior ? 'Ver el período en curso' : 'Ver el período anterior', 'periodo' as const),
        actionChoice('download', 'Exportar', 'exportar' as const),
      ],
      last,
      {
        back: { label: BACK_CHOICE.name, value: BACK },
        escapeValue: BACK,
        filter: false,
        ...(isEquivalentCommandShown(runtime.config) ? { keys: [copyCommandKey(() => command)] } : {}),
      },
    );

    if (action === BACK) {
      return;
    }

    last = action;

    // Un error al ver el otro período o al importar se muestra y deja el resumen.
    await showingErrors(async () => {
      if (action === 'periodo') {
        const next = await showSummary(session, cuit, ports, !anterior);

        // Volver desde las preguntas deja el resumen que ya estaba.
        if (next !== BACK) {
          shown = next;
        }
      } else if (action === 'exportar') {
        const exported = await exportFileFlow({
          command,
          config: runtime.config,
          content: summaryFile(summary, { cuit, environment: runtime.environment }),
          name: 'resumen',
          range: summary.periodo,
          text: formatExportedSummary,
        });

        shown = { anterior, command: exported ?? command, summary };
      } else if (await runImportVouchersFlow(session, 'Volver al resumen')) {
        // Con lo importado, el resumen de antes ya no vale: volver desde las preguntas vuelve a Consultas.
        shown = await showSummary(session, cuit, ports, anterior);
      }
    });
  }
}
