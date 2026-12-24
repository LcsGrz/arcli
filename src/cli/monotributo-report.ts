import { findLimitWarning, type LimitWarning } from '../modules/billed-summary/limit-warning';
import type { ArcliConfig, ArcliEnvironment } from '../modules/config/config.schemas';
import type { MonotributoReport } from '../modules/monotributo/monotributo.presenter';
import {
  type LoadedMonotributoTable,
  loadMonotributoTable,
  rememberOwnCategory,
  resolveOwnCategory,
} from '../modules/monotributo/monotributo.service';
import { fetchMonotributoPage } from '../modules/monotributo/monotributo.source';
import { MemoryMonotributoStore, type MonotributoStore } from '../modules/monotributo/monotributo.store';
import type { Taxpayer } from '../modules/padron/padron';
import type { ArcaClient } from '../services/arca/arca-client.factory';
import { ArcaPadronGateway } from '../services/arca/arca-padron.gateway';
import { FileMonotributoStore } from '../services/files/monotributo-file-store';
import { systemClock } from '../services/time/system-clock';

import type { CliArcaRuntime } from './arca-runtime';
import { dataDirectory } from './data-directory';
import { openLocalVoucherRecords } from './local-records';
import { withSpinner } from './spinner';
import { CLI_VERSION } from './version';

export interface LoadMonotributoReportInput {
  /** La config, si se pudo leer: la tabla se muestra igual sin ella, pero sin marcar la categoria propia. */
  readonly config?: ArcliConfig;
  /** El cliente de ARCA para el padron; se pide solo si hace falta consultarlo, y si falla no se marca nada. */
  readonly createArca: () => ArcaClient;
  readonly environment: ArcliEnvironment;
  /** Sin spinner (por ejemplo, con `--json`). */
  readonly quiet: boolean;
  readonly refresh: boolean;
  /** Corta la consulta de la pagina y, abortada, no sigue con el padron (Ctrl+C en el asistente). */
  readonly signal?: AbortSignal;
  /** Solo los tests lo cambian. */
  readonly store?: MonotributoStore;
}

/** La carpeta de datos puede no poder escribirse (permisos, disco lleno): la tabla se muestra igual, sin guardarla. */
function openStore(): MonotributoStore {
  try {
    return new FileMonotributoStore(dataDirectory());
  } catch {
    return new MemoryMonotributoStore();
  }
}

/**
 * El aviso del tope para las vistas previas, con lo guardado. Con la base tomada por otro ARCLI no se espera: queda sin
 * aviso.
 */
export function limitWarningFor(runtime: Pick<CliArcaRuntime, 'config' | 'cuit' | 'environment'>): LimitWarning {
  return (vouchers) =>
    findLimitWarning({
      config: runtime.config,
      cuit: runtime.cuit,
      environment: runtime.environment,
      now: systemClock.now(),
      openCategories: openStore,
      records: openLocalVoucherRecords(runtime, { responsive: true, singleAttempt: true }),
      vouchers,
    });
}

/** La categoria que `arcli resumen` leyo del padron queda guardada, como la de `arcli monotributo`. */
export function saveCategoryOf(
  { cuit, environment }: Pick<CliArcaRuntime, 'cuit' | 'environment'>,
  taxpayer: Taxpayer | null,
): void {
  rememberOwnCategory({
    cuit: String(cuit),
    environment,
    letter: taxpayer?.monotributoCategoryLetter ?? null,
    now: systemClock.now(),
    store: openStore(),
  });
}

/** Solo la tabla, sin spinner propio: la usa `arcli resumen`, que ya muestra uno. */
export function loadCategoriesTable(now: Date, signal?: AbortSignal): Promise<LoadedMonotributoTable> {
  return loadMonotributoTable({
    fetchPage: () => fetchMonotributoPage(undefined, undefined, signal),
    now,
    refresh: false,
    store: openStore(),
    version: CLI_VERSION,
  });
}

/**
 * La tabla de categorias y la categoria propia, para `arcli monotributo` y "Categorías del monotributo". La pagina
 * de ARCA es publica; el padron usa el certificado de la config.
 */
export async function loadMonotributoReport(input: LoadMonotributoReportInput): Promise<MonotributoReport> {
  const store = input.store ?? openStore();
  const now = new Date();
  const spinner = (text: string) => (input.quiet ? null : text);
  const loaded = await loadMonotributoTable({
    fetchPage: () =>
      withSpinner(spinner('Consultando la tabla en ARCA...'), () =>
        fetchMonotributoPage(undefined, undefined, input.signal),
      ),
    now,
    refresh: input.refresh,
    store,
    version: CLI_VERSION,
  });

  input.signal?.throwIfAborted();

  const ownCategory = await resolveOwnCategory({
    cuit: input.config?.cuit,
    environment: input.environment,
    lookup: () =>
      withSpinner(spinner('Consultando tu categoría en el padrón...'), async () => {
        const taxpayer = await new ArcaPadronGateway(input.createArca()).getTaxpayer(Number(input.config?.cuit));

        return taxpayer?.monotributoCategoryLetter ?? null;
      }),
    now,
    refresh: input.refresh,
    store,
  });

  return { ...loaded, configuredLimit: input.config?.monotributo?.tope, ownCategory, version: CLI_VERSION };
}
