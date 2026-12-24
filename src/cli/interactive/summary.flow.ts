import { IMPORT_COMMAND } from '../../modules/billed-summary/billed-summary.numbering';
import type { BilledSummary, ImportConfirmation } from '../../modules/billed-summary/billed-summary.types';
import { resolveCuit } from '../../modules/config/arca-profile';
import { isEquivalentCommandShown } from '../../modules/config/config.schemas';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalOutput } from '../../ui';
import { LOCAL_RECORDS_BUSY_TEXT } from '../local-records';
import { formatSummaryAsText } from '../summary-output';
import { askImportConfirmation, openSummaryPorts, readSummary, type SummaryPorts } from '../summary-run';

import { actionChoice } from './action-choice';
import { waitForArca } from './arca-wait';
import { copyCommandKey } from './copy-command-key';
import { equivalentCommandPanel } from './equivalent-command-panel';
import { runImportVouchersFlow } from './import-vouchers.flow';
import { BACK_CHOICE, chooseOne } from './prompts';
import type { InteractiveSession } from './session';

/** Lo que está en pantalla. */
interface Shown {
  readonly anterior: boolean;
  readonly command: string;
  readonly summary: BilledSummary;
}

/** El comando que repite lo que se ve. */
function commandOf({ runtime }: InteractiveSession, anterior: boolean, confirmation: ImportConfirmation): string {
  const { config, environment } = runtime;

  return [
    'arcli resumen',
    ...(anterior ? ['--anterior'] : []),
    ...(confirmation === 'todo-importado' ? ['--todo-importado'] : []),
    ...(environment === config.entornoPorDefecto ? [] : [`--${environment}`]),
  ].join(' ');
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
  const confirmation = ports ? await askImportConfirmation(now, anterior, { back: true }) : 'sin-preguntar';

  if (confirmation === BACK) {
    return BACK;
  }

  const summary = await waitForArca(
    ports ? 'Consultando ARCA...' : 'Leyendo lo guardado en esta computadora...',
    (_signal, setText) =>
      readSummary({
        anterior,
        confirmation,
        cuit,
        now,
        onWaiting: () => setText(LOCAL_RECORDS_BUSY_TEXT),
        ports,
        runtime,
      }),
    { pending: !ports },
  );
  const command = commandOf(session, anterior, confirmation);

  writeTerminalOutput(formatSummaryAsText(summary));

  if (isEquivalentCommandShown(runtime.config)) {
    writeTerminalOutput(equivalentCommandPanel(command));
  }

  return { anterior, command, summary };
}

type Action = 'importar' | 'periodo';

/**
 * "Cuánto te queda del tope del monotributo", como `arcli resumen`: las mismas preguntas y el mismo texto. Después se
 * puede ver el otro período y, si falta algo que se trae del archivo de ARCA, importarlo y volver a calcular.
 */
export async function runSummaryQuery(session: InteractiveSession): Promise<void> {
  const { runtime } = session;
  const cuit = resolveCuit(runtime.config);
  const ports =
    runtime.environment === 'testing'
      ? undefined
      : openSummaryPorts(session.arca, cuit, () => new ArcaClientFactory().createExportGateway(runtime));
  let shown = await showSummary(session, cuit, ports, false);
  let last: Action | undefined;

  while (shown !== BACK) {
    const { anterior, command, summary } = shown;
    // Los faltantes de testing no se arreglan importando: solo hay archivo en producción.
    const importable =
      runtime.environment === 'produccion' &&
      summary.faltantes.some(({ comando }) => comando.startsWith(IMPORT_COMMAND));
    const action = await chooseOne<Action | Back>(
      '¿Y ahora?',
      [
        ...(importable ? [actionChoice('check', 'Importar de ARCA', 'importar' as const)] : []),
        actionChoice('edit', anterior ? 'Ver el período en curso' : 'Ver el período anterior', 'periodo' as const),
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

    if (action === 'importar' && !(await runImportVouchersFlow(session, 'Volver al resumen'))) {
      continue;
    }

    const next = await showSummary(session, cuit, ports, action === 'periodo' ? !anterior : anterior);

    // Volver desde las preguntas deja el resumen que ya estaba.
    if (next !== BACK) {
      shown = next;
    }
  }
}
