import type { Command } from 'commander';

import { onceUntilFailure } from '../../lib/concurrency/once';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { buildBilledSummary, monotributoStatusOf } from '../../modules/billed-summary/billed-summary';
import { confirmationRange } from '../../modules/billed-summary/billed-summary.period';
import { OUTSIDE_SOURCES, serializeSummary } from '../../modules/billed-summary/billed-summary.presenter';
import type {
  ImportConfirmation,
  MonotributoStatus,
  SummaryArca,
} from '../../modules/billed-summary/billed-summary.types';
import { isExportVoucherType } from '../../modules/catalog/voucher-types';
import { resolveCuit } from '../../modules/config/arca-profile';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import { padronFailureParts } from '../../modules/padron/padron';
import { ArcaPadronGateway } from '../../services/arca/arca-padron.gateway';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { systemClock } from '../../services/time/system-clock';
import { createArcaQuery, createExportQuery, withQuerySpinner, writeQueryOutput } from '../arca-query';
import { type CliLocalRuntime, loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createSummaryHelp } from '../help';
import { actionChoice } from '../interactive/action-choice';
import { chooseOne } from '../interactive/prompts';
import { isInteractiveTerminal } from '../interactive-terminal';
import { openLocalVoucherRecords } from '../local-records';
import { loadCategoriesTable } from '../monotributo-report';
import { formatSummaryAsText } from '../summary-output';
import { waitingSpinner } from '../voucher-query';

interface SummaryOptions {
  readonly anterior?: boolean;
  readonly todoImportado?: boolean;
}

/**
 * `arcli resumen`: cuánto facturaste en los 12 meses que ARCA mira en la recategorización y, solo si se comprobó que no
 * falta ningún comprobante, cuánto te queda del tope. No escribe en la base ni emite.
 */
export function registerSummaryCommand(program: Command): void {
  const command = program
    .command('resumen')
    .description('ver cuánto facturaste en los 12 meses del monotributo y cuánto te queda del tope (experimental)')
    .option('--anterior', 'el período que cerró con el último semestre, en lugar del que está en curso')
    .option(
      '--todo-importado',
      `afirmar que ya está guardado todo lo que no emitiste con ARCLI en esta computadora (${OUTSIDE_SOURCES}), sin que se pregunte`,
    )
    .addHelpText('after', createSummaryHelp());

  registerQueryOptions(command);
  configureSpanishHelp(command);

  command.action(async ({ anterior = false, todoImportado = false }: SummaryOptions, self: Command) => {
    const now = systemClock.now();
    const runtime = loadLocalRuntime(getGlobalOptions(self));
    const { config, environment } = runtime;
    const cuit = resolveCuit(config);
    // En testing no se le pregunta nada a ARCA ni a la persona: nunca se puede comprobar.
    const ports = environment === 'testing' ? undefined : openPorts(self, cuit);
    const confirmation = todoImportado
      ? 'todo-importado'
      : ports && !runtime.outputJson && isInteractiveTerminal()
        ? await askConfirmation(now, anterior)
        : 'sin-preguntar';
    const waiting = waitingSpinner(runtime);
    const summary = await withQuerySpinner(runtime, (spinner) => {
      waiting.follow(spinner);

      return buildBilledSummary({
        anterior,
        arca: ports?.arca ?? NO_ARCA,
        ...(environment === config.entornoPorDefecto ? {} : { commandEnvironment: environment }),
        ...(config.monotributo?.tope === undefined ? {} : { configuredLimit: config.monotributo.tope }),
        confirmation,
        environment,
        loadTable: () => loadCategoriesTable(now),
        now,
        status: ports?.status ?? (async () => ({ kind: 'desconocida' })),
        store: openLocalVoucherRecords({ config, cuit, environment }, { onWaiting: waiting.onWaiting }),
      });
    })
      .catch((error: unknown) => {
        throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment });
      })
      .finally(() => waiting.stop());

    writeQueryOutput(runtime satisfies Pick<CliLocalRuntime, 'outputJson'>, {
      json: () => serializeSummary(summary, { cuit, environment }),
      text: () => formatSummaryAsText(summary),
    });
  });
}

const notInTesting = async (): Promise<never> => {
  throw new Error('En testing el resumen no consulta ARCA.');
};
const NO_ARCA: SummaryArca = {
  exportPointsOfSale: notInTesting,
  lastNumber: notInTesting,
  pointsOfSale: notInTesting,
};

interface SummaryPorts {
  readonly arca: SummaryArca;
  readonly status: () => Promise<MonotributoStatus>;
}

function openPorts(command: Command, cuit: number): SummaryPorts {
  const { gateway } = createArcaQuery(command, (arca) => ({
    history: new ArcaVoucherHistoryGateway(arca),
    padron: new ArcaPadronGateway(arca),
    parameters: new ArcaParametersGateway(arca),
  }));
  // Puede usar otro certificado: si no se puede abrir, falla la consulta y no el resumen.
  const exportGateway = onceUntilFailure(async () => createExportQuery(command).gateway);

  return {
    arca: {
      exportPointsOfSale: async () => (await (await exportGateway()).getSalesPoints()).map(({ number }) => number),
      lastNumber: async ({ puntoVenta, tipo }) =>
        isExportVoucherType(tipo)
          ? (await exportGateway()).getLastVoucherNumber(tipo, puntoVenta)
          : gateway.history.getLastNumber(puntoVenta, tipo),
      pointsOfSale: async () => (await gateway.parameters.getSalesPoints()).map(({ number }) => number),
    },
    status: () =>
      gateway.padron
        .getTaxpayer(cuit)
        .then(monotributoStatusOf)
        .catch((error: unknown) => ({ detalle: padronFailureParts(error).reason, kind: 'desconocida' })),
  };
}

/**
 * Lo que no se emitió con ARCLI en esta computadora no se ve: se pregunta cada vez. Un Enter de más no afirma que está
 * todo (la primera arranca en "Sí" y la segunda en "No") y Esc tampoco: queda sin confirmar.
 */
async function askConfirmation(now: Date, anterior: boolean): Promise<ImportConfirmation> {
  const { desde, hasta } = confirmationRange(now, anterior);
  const sources = { description: `Por ejemplo: ${OUTSIDE_SOURCES}.` };
  const escape = { escapeLabel: 'no contestar', escapeValue: 'sin-preguntar' } as const;
  const answer = await chooseOne<'por-fuera' | ImportConfirmation>(
    `¿Tenés comprobantes del ${formatArgentineDate(desde)} al ${formatArgentineDate(hasta)} que no emitiste con ARCLI en esta computadora?`,
    [
      actionChoice('check', 'Sí, también por fuera', 'por-fuera', sources),
      actionChoice('cross', 'No, todos salieron de acá', 'todo-importado', sources),
    ],
    'por-fuera',
    escape,
  );

  if (answer !== 'por-fuera') {
    return answer;
  }

  const left = { description: 'Los que la importación dejó afuera (por ejemplo, en moneda extranjera) no cuentan.' };

  return chooseOne<ImportConfirmation>(
    '¿Ya están todos guardados en ARCLI?',
    [
      actionChoice('check', 'Sí, están todos', 'todo-importado', left),
      actionChoice('cross', 'No, o no estoy seguro', 'falta-importar', left),
    ],
    'falta-importar',
    escape,
  );
}
