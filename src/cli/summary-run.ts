import { onceUntilFailure } from '../lib/concurrency/once';
import { formatArgentineDate } from '../lib/dates/argentine-date-time';
import { buildBilledSummary, monotributoStatusOf } from '../modules/billed-summary/billed-summary';
import { OUTSIDE_SOURCES } from '../modules/billed-summary/billed-summary.sources';
import type {
  BilledSummary,
  ImportConfirmation,
  MonotributoStatus,
  SummaryArca,
} from '../modules/billed-summary/billed-summary.types';
import { isExportVoucherType } from '../modules/catalog/voucher-types';
import { BACK, type Back } from '../modules/interactive/wizard';
import { toLocalDataAppError } from '../modules/local-data/local-data-app-errors';
import { findMonotributoReminders } from '../modules/monotributo/monotributo.dates';
import { padronFailureParts } from '../modules/padron/padron';
import type { VoucherDateRange } from '../modules/vouchers/voucher-series';
import type { ArcaClient } from '../services/arca/arca-client.factory';
import type { ArcaExportGateway } from '../services/arca/arca-export.gateway';
import { ArcaPadronGateway } from '../services/arca/arca-padron.gateway';
import { ArcaParametersGateway } from '../services/arca/arca-parameters.gateway';
import { ArcaVoucherHistoryGateway } from '../services/arca/arca-voucher-history.gateway';

import type { CliArcaRuntime, CliLocalRuntime } from './arca-runtime';
import { actionChoice } from './interactive/action-choice';
import { BACK_CHOICE, chooseOne } from './interactive/prompts';
import { openLocalClients } from './local-clients';
import { openLocalVoucherRecords } from './local-records';
import { loadCategoriesTable, openMonotributoStore, saveCategoryOf } from './monotributo-report';

/*
 * Lo que comparten `arcli resumen` y "Cuánto te queda del tope" del asistente: las consultas a ARCA, las preguntas sobre
 * lo que ARCLI no ve y el armado del resumen. El texto está en `summary-output.ts`.
 */

export interface SummaryPorts {
  readonly arca: SummaryArca;
  readonly status: () => Promise<MonotributoStatus>;
}

/**
 * Lo que se le consulta a ARCA. `openExport` puede usar otro certificado: si no se puede abrir, falla la consulta y no el
 * resumen. La categoría que contesta el padrón queda guardada: la usa el aviso del tope de la vista previa.
 */
export function openSummaryPorts(
  client: ArcaClient,
  owner: Pick<CliArcaRuntime, 'cuit' | 'environment'>,
  openExport: () => ArcaExportGateway,
): SummaryPorts {
  const history = new ArcaVoucherHistoryGateway(client);
  const padron = new ArcaPadronGateway(client);
  const parameters = new ArcaParametersGateway(client);
  const exportGateway = onceUntilFailure(async () => openExport());

  return {
    arca: {
      exportPointsOfSale: async () => (await (await exportGateway()).getSalesPoints()).map(({ number }) => number),
      lastNumber: async ({ puntoVenta, tipo }) =>
        isExportVoucherType(tipo)
          ? (await exportGateway()).getLastVoucherNumber(tipo, puntoVenta)
          : history.getLastNumber(puntoVenta, tipo),
      pointsOfSale: async () => (await parameters.getSalesPoints()).map(({ number }) => number),
    },
    status: () =>
      padron
        .getTaxpayer(owner.cuit)
        .then((taxpayer) => {
          saveCategoryOf(owner, taxpayer);

          return monotributoStatusOf(taxpayer);
        })
        .catch((error: unknown) => ({ detalle: padronFailureParts(error).reason, kind: 'desconocida' })),
  };
}

const notInTesting = async (): Promise<never> => {
  throw new Error('En testing el resumen no consulta ARCA.');
};
const NO_ARCA: SummaryArca = {
  exportPointsOfSale: notInTesting,
  lastNumber: notInTesting,
  pointsOfSale: notInTesting,
};

/** El resumen con lo guardado y, si hay `ports` (no en testing), con lo que dice ARCA ahora. */
export async function readSummary({
  anterior,
  confirmation,
  cuit,
  now,
  onWaiting,
  ports,
  runtime: { config, environment },
  signal,
}: {
  readonly anterior: boolean;
  readonly confirmation: ImportConfirmation;
  readonly cuit: number;
  readonly now: Date;
  /** La base está tomada por otro ARCLI. */
  readonly onWaiting: () => void;
  readonly ports: SummaryPorts | undefined;
  readonly runtime: Pick<CliLocalRuntime, 'config' | 'environment'>;
  /** Corta la consulta de la tabla de categorías (Ctrl+C en el asistente). */
  readonly signal?: AbortSignal;
}): Promise<BilledSummary> {
  try {
    return await buildBilledSummary({
      anterior,
      arca: ports?.arca ?? NO_ARCA,
      ...(environment === config.entornoPorDefecto ? {} : { commandEnvironment: environment }),
      ...(config.monotributo?.tope === undefined ? {} : { configuredLimit: config.monotributo.tope }),
      confirmation,
      dueDates: (isMonotributista) =>
        findMonotributoReminders({
          config,
          cuit,
          environment,
          isMonotributista,
          now,
          openCategories: openMonotributoStore,
        }),
      environment,
      facturaA: config.emisor.facturaA,
      findClient: (document) => openLocalClients(config, { quiet: true }).store.findByDocument(document),
      loadTable: () => loadCategoriesTable(now, signal),
      now,
      status: ports?.status ?? (async () => ({ kind: 'desconocida' })),
      store: openLocalVoucherRecords({ config, cuit, environment }, { onWaiting }),
    });
  } catch (error) {
    throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment });
  }
}

/**
 * Lo que no se emitió con ARCLI en esta computadora no se ve: se pregunta cada vez. Un Enter de más no afirma que está
 * todo (la primera arranca en "Sí" y la segunda en "No") y Esc tampoco. En el comando, Esc queda sin confirmar; con
 * `back` (el asistente), vuelve: de la segunda pregunta a la primera, y de la primera devuelve `BACK`.
 */
export function askImportConfirmation(range: VoucherDateRange): Promise<ImportConfirmation>;
export function askImportConfirmation(
  range: VoucherDateRange,
  options: { readonly back: true },
): Promise<Back | ImportConfirmation>;
export async function askImportConfirmation(
  { desde, hasta }: VoucherDateRange,
  { back = false }: { readonly back?: boolean } = {},
): Promise<Back | ImportConfirmation> {
  const sources = { description: `Por ejemplo: ${OUTSIDE_SOURCES}.` };
  const left = { description: 'Los que la importación dejó afuera (por ejemplo, en moneda extranjera) no cuentan.' };
  const escape = back
    ? ({ back: { label: BACK_CHOICE.name, value: BACK }, escapeValue: BACK } as const)
    : ({ escapeLabel: 'no contestar', escapeValue: 'sin-preguntar' } as const);

  for (;;) {
    const first = await chooseOne<'por-fuera' | Back | ImportConfirmation>(
      `¿Tenés comprobantes del ${formatArgentineDate(desde)} al ${formatArgentineDate(hasta)} que no emitiste con ARCLI en esta computadora?`,
      [
        actionChoice('check', 'Sí, también por fuera', 'por-fuera', sources),
        actionChoice('cross', 'No, todos salieron de acá', 'todo-importado', sources),
      ],
      'por-fuera',
      escape,
    );

    if (first !== 'por-fuera') {
      return first;
    }

    const second = await chooseOne<Back | ImportConfirmation>(
      '¿Ya están todos guardados en ARCLI?',
      [
        actionChoice('check', 'Sí, están todos', 'todo-importado', left),
        actionChoice('cross', 'No, o no estoy seguro', 'falta-importar', left),
      ],
      'falta-importar',
      escape,
    );

    if (second !== BACK) {
      return second;
    }
  }
}
