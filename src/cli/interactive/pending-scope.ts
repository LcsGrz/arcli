import { resolveCuit, resolveEnvironment } from '../../modules/config/arca-profile';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import { type CliArcaRuntime, loadArcaRuntime } from '../arca-runtime';
import { withConfigService } from '../config-service';
import { type LocalPendings, openLocalPendings } from '../local-records';
import type { GlobalCliOptions } from '../types';

/** La cola de pendientes que mira el asistente ahora: la del CUIT y el entorno activos. */
export interface PendingScope {
  readonly config: ArcliConfig;
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
  readonly pendings: LocalPendings;
}

/** Se lee cada vez: con lo que se haga en Configuración cambian. Sin CUIT falla. */
export function openPendingScope(options: GlobalCliOptions): PendingScope {
  const config = withConfigService((service) => service.getConfig());
  const environment = resolveEnvironment(options, config);
  const cuit = resolveCuit(config);

  return { config, cuit, environment, pendings: openLocalPendings({ cuit, environment }) };
}

/**
 * El perfil de ARCA para lo que se mostró. Si desde entonces cambió el entorno o el CUIT (otra terminal), nada: lo
 * confirmado para uno no puede ir al otro.
 */
export function loadScopeRuntime(
  options: GlobalCliOptions,
  { cuit, environment }: PendingScope,
): CliArcaRuntime | undefined {
  const runtime = loadArcaRuntime(options);

  return runtime.environment === environment && resolveCuit(runtime.config) === cuit ? runtime : undefined;
}
