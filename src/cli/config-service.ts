import { join } from 'node:path';

import { setRunIssuer } from '../lib/identity/run-issuer';
import type { ArcliConfig } from '../modules/config/config.schemas';
import { ConfigService } from '../modules/config/config.service';
import { IssuerConfigStore, type IssuerSelection } from '../modules/config/issuer-config-store';
import { useIssuer } from '../modules/config/use-issuer';
import { openConfigFiles } from '../services/files/config-files';
import { nodeLocalFiles } from '../services/files/local-files';

import { dataDirectory } from './data-directory';

/**
 * El CUIT de esta corrida: se elige al abrir la config por primera vez y no cambia, aunque otro ARCLI use otro. Solo lo
 * cambia `switchIssuer`.
 */
let selection: IssuerSelection = {};

/** Si la corrida se abrió con `--emisor` o `ARCLI_EMISOR`. */
let chosenForThisRun = false;

// Lo que se muestra (y los comandos para copiar) dice el CUIT de esta corrida, no el que esté en uso después.
setRunIssuer(() => {
  const { alias, cuit, hasOthers = false, name } = selection;

  return cuit === undefined ? undefined : { alias, cuit, hasOthers, name };
});

/** Al empezar cada comando: `requested` es `--emisor` o `ARCLI_EMISOR`; sin él, el CUIT en uso. */
export function selectIssuer(requested: string | undefined): void {
  chosenForThisRun = requested !== undefined;
  selection = { requested };
}

/**
 * Cambia el CUIT de una corrida que sigue (el asistente). Queda en uso también para las próximas, como
 * `arcli emisores usar`, salvo que se haya abierto con `--emisor` o `ARCLI_EMISOR`: ahí devuelve `true` y vale solo para
 * esta. Lo que quien llama tenga cargado del anterior, lo tiene que soltar.
 */
export function switchIssuer(cuit: string): boolean {
  if (!chosenForThisRun) {
    useIssuer(openConfigFiles(dataDirectory()), cuit);
  }

  selection = { requested: cuit };

  return chosenForThisRun;
}

const openStore = (): IssuerConfigStore => new IssuerConfigStore(openConfigFiles(dataDirectory()), selection);

/**
 * Las variables para los comandos que corre `arcli mcp`: con varios CUIT, todos usan el de este proceso. Se llama al
 * empezar, que lo deja elegido, y en cada comando.
 */
export function issuerEnvironment(): Readonly<Record<string, string>> {
  const store = openStore();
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

/** Una operacion sobre esa config. */
export function withConfigService<T>(run: (service: ConfigService) => T): T {
  return run(openConfigService());
}

/** Donde las versiones anteriores instalaban el plugin de PDF. */
export function oldPdfPluginPath(service: Pick<ConfigService, 'getPluginsPath'>): string {
  return join(service.getPluginsPath(), 'pdf');
}
