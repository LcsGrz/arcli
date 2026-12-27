import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';

import { ConfigurationError } from '../lib/errors/app-error';
import { type NamedIssuer, setRunIssuer } from '../lib/identity/run-issuer';
import { getAtPath } from '../lib/json/object-path';
import {
  type ArcliConfig,
  DEFAULT_MCP_CONFIRMATION,
  type McpConfirmation,
  mcpConfirmationSchema,
  MISSING_CUIT_MESSAGE,
} from '../modules/config/config.schemas';
import { ConfigService } from '../modules/config/config.service';
import { storedKeyOf } from '../modules/config/config-key-table';
import {
  businessName,
  IssuerConfigStore,
  type IssuerSelection,
  readRootConfig,
} from '../modules/config/issuer-config-store';
import { configuredIssuers, findIssuer } from '../modules/config/issuers';
import { useIssuer } from '../modules/config/use-issuer';
import { openConfigFiles } from '../services/files/config-files';
import { nodeLocalFiles } from '../services/files/local-files';

import { dataDirectory } from './data-directory';

/** El CUIT de una corrida: se elige al abrir la config por primera vez y no cambia, aunque otro ARCLI use otro. */
interface IssuerRun {
  /** Si se eligió con `--emisor` o `ARCLI_EMISOR`. */
  chosen: boolean;
  /** Solo la cambian `switchIssuer` y `continueWithIssuer`. */
  selection: IssuerSelection;
}

const processRun: IssuerRun = { chosen: false, selection: {} };

/** Los que corren adentro de este proceso con el suyo (`withOwnIssuer`), a la vez y sin mezclarse. */
const ownRuns = new AsyncLocalStorage<IssuerRun>();

const currentRun = (): IssuerRun => ownRuns.getStore() ?? processRun;

// Lo que se muestra (y los comandos para copiar) dice el CUIT de esta corrida, no el que esté en uso después.
setRunIssuer(() => {
  const { alias, cuit, hasOthers = false, name } = currentRun().selection;

  return cuit === undefined ? undefined : { alias, cuit, hasOthers, name };
});

/** Al empezar cada comando: `requested` es `--emisor` o `ARCLI_EMISOR`; sin él, el CUIT en uso. */
export function selectIssuer(requested: string | undefined): void {
  Object.assign(currentRun(), { chosen: requested !== undefined, selection: { requested } });
}

/**
 * Corre algo con su propio CUIT, hasta que termina lo que espera, sin tocar el del proceso ni el de otro que corra a la vez.
 * Lo usa cada pedido de `arcli mcp` que elige uno.
 */
export function withOwnIssuer<T>(requested: string | undefined, run: () => T): T {
  return ownRuns.run({ chosen: requested !== undefined, selection: { requested } }, run);
}

/** Con el CUIT del proceso, también si se lo llama desde algo que corre con el suyo. */
export const withProcessIssuer = <T>(run: () => T): T => ownRuns.run(processRun, run);

/** El CUIT configurado de `<alias|CUIT>`. `source`: qué revisar si no está. */
export function configuredCuit(ref: string, source: string): string {
  const files = openConfigFiles(dataDirectory());

  return findIssuer(configuredIssuers(readRootConfig(files), files.root.path)?.issuers ?? [], ref, source).cuit;
}

/**
 * Cambia el CUIT de una corrida que sigue (el asistente). Queda en uso también para las próximas, como
 * `arcli emisores usar`, salvo que se haya abierto con `--emisor` o `ARCLI_EMISOR`: ahí devuelve `true` y vale solo para
 * esta. Lo que quien llama tenga cargado del anterior, lo tiene que soltar.
 */
export function switchIssuer(cuit: string): boolean {
  const run = currentRun();

  if (!run.chosen) {
    useIssuer(openConfigFiles(dataDirectory()), cuit);
  }

  moveTo(cuit);

  return run.chosen;
}

/**
 * La única forma de seguir la corrida con otro CUIT. Si ya se leyó la lista, queda anotado cuál es: si después la lista
 * no está, `IssuerConfigStore` frena en vez de usar el de la raíz.
 */
function moveTo(cuit: string): void {
  const run = currentRun();
  const { cuit: previous, hasOthers, listed } = run.selection;

  run.selection = listed
    ? { cuit, hasOthers: hasOthers === true || cuit !== previous, listed, requested: cuit }
    : { requested: cuit };
}

const openStore = (): IssuerConfigStore =>
  new IssuerConfigStore(openConfigFiles(dataDirectory()), currentRun().selection);

/**
 * Las variables para los comandos que corre `arcli mcp`: con varios CUIT, el de esta corrida. Se llama al empezar, que lo
 * deja elegido, y en cada comando. Con uno solo no hace falta decirlo, salvo que se haya pedido (`requested`).
 */
export function issuerEnvironment(): Readonly<Record<string, string>> {
  const store = openStore();
  const { selection } = currentRun();
  let isSingle = false;

  try {
    store.read();
    isSingle = store.issuerPath === undefined;
  } catch {
    // El error de la config lo dice el comando que se corra, con el mismo CUIT: nunca con otro.
  }

  const issuer = isSingle ? selection.requested : (selection.cuit ?? selection.requested);

  return issuer === undefined ? {} : { ARCLI_EMISOR: issuer };
}

/**
 * Cómo se confirma ahora lo que hace `arcli mcp`. Es de quien usa ARCLI: está en el config.json de la raíz, y se lee solo eso
 * para que un problema en otra clave no lo cambie. Si no se puede leer o no se entiende, el de por defecto.
 */
export function mcpConfirmation(): McpConfirmation {
  try {
    const root = readRootConfig(openConfigFiles(dataDirectory()));

    return mcpConfirmationSchema.parse(getAtPath(root, storedKeyOf('mcp.confirmacion')));
  } catch {
    return DEFAULT_MCP_CONFIRMATION;
  }
}

/** La config del CUIT elegido (`IssuerConfigStore`). No queda nada abierto entre operaciones: no hay que cerrarla. */
export function openConfigService(): ConfigService {
  return new ConfigService({ files: nodeLocalFiles, store: openStore() });
}

/** La config de otro de los CUIT, sin cambiar el elegido: solo para `arcli emisores`. */
export function openIssuerConfig(cuit: string): ConfigService {
  return new ConfigService({
    files: nodeLocalFiles,
    store: new IssuerConfigStore(openConfigFiles(dataDirectory()), { requested: cuit }),
  });
}

/** La de uno de los CUIT, que puede estar rota o ya no estar: para lo que sirve igual sin ella. */
export function readIssuerConfigIfPossible(cuit: string): ArcliConfig | undefined {
  try {
    return openIssuerConfig(cuit).getConfig();
  } catch {
    return undefined;
  }
}

/**
 * Los CUIT de un comando que los recorre: el que se pidió o, sin pedir ninguno, todos. Cambiar de CUIT en el asistente no
 * cuenta como pedirlo (`chosen`).
 */
export const issuersOfRun = (): readonly NamedIssuer[] => {
  const { chosen, selection } = currentRun();

  return listIssuers(chosen ? selection.requested : undefined);
};

/** Todos, también con `--emisor`. */
export const allIssuers = (): readonly NamedIssuer[] => listIssuers(undefined);

function listIssuers(requested: string | undefined): readonly NamedIssuer[] {
  const files = openConfigFiles(dataDirectory());
  const configured = configuredIssuers(readRootConfig(files), files.root.path);

  if (!configured) {
    throw new ConfigurationError(MISSING_CUIT_MESSAGE);
  }

  const issuers = requested === undefined ? configured.issuers : [findIssuer(configured.issuers, requested)];

  return issuers.map((issuer) => {
    try {
      return { ...issuer, name: businessName(new IssuerConfigStore(files, { requested: issuer.cuit }).read()) };
    } catch {
      // Como está guardada, aunque no sirva para emitir; si no se puede leer, alcanza con el CUIT.
      return issuer;
    }
  });
}

/** Sigue con otro de `issuersOfRun`, como con su `--emisor`: también los comandos de los textos. */
export function continueWithIssuer(cuit: string): void {
  moveTo(cuit);

  try {
    openStore().read();
  } catch {
    // Si su config está rota lo dice quien la necesite: para mirar sus pendientes no hace falta.
  }
}

/** Una operacion sobre esa config. */
export function withConfigService<T>(run: (service: ConfigService) => T): T {
  return run(openConfigService());
}

/** Donde las versiones anteriores instalaban el plugin de PDF. */
export function oldPdfPluginPath(service: Pick<ConfigService, 'getPluginsPath'>): string {
  return join(service.getPluginsPath(), 'pdf');
}
