import { isDeepStrictEqual } from 'node:util';

import { ConfigurationError, InputValidationError } from '../../lib/errors/app-error';
import { withFilePath } from '../../lib/files/file-error';
import { formatCuit } from '../../lib/identity/format-cuit';

import { issuerSettings, withUserSettings } from './config-scope';
import type { ConfigStore, StoredConfig } from './config-store';
import { findIssuer, readIssuers } from './issuers';

/** Los archivos de la config: el de la raíz y, con varios CUIT, el de cada uno. El adaptador está en src/services/files. */
export interface ConfigFiles {
  readonly root: ConfigStore;
  /** La de un CUIT, en `datos/<CUIT>/config.json`. */
  issuer(cuit: string): ConfigStore;
  /** Copia ese archivo al lado, como `CONFIG_COPY_FILE_NAME`; si no existe, no hace nada. */
  keepCopy(path: string): void;
}

/** La copia que se guarda al pasar de un CUIT a varios. */
export const CONFIG_COPY_FILE_NAME = 'config.antes-de-varios-cuit.json';

/**
 * El CUIT de una corrida. Lo comparten todas las veces que se abre la config: el primero con el que se la lee queda hasta
 * el final, aunque otro proceso cambie cuál está en uso.
 */
export interface IssuerSelection {
  cuit?: string;
  /** `--emisor` o `ARCLI_EMISOR`; sin definir, el que está en uso. */
  readonly requested?: string;
}

/**
 * La config del CUIT elegido como si fuera un solo archivo, para que nadie más sepa cuántos hay. Con uno solo es el
 * config.json tal cual. Con varios, `read` junta lo de quien usa ARCLI (raíz) con lo del CUIT y `update` lo reparte y
 * escribe solo el archivo que cambió. Cuál de los dos casos es se mira en cada operación: otro proceso puede sumar el
 * segundo CUIT en el medio.
 */
export class IssuerConfigStore implements ConfigStore {
  public issuerPath?: string;

  public constructor(
    private readonly files: ConfigFiles,
    private readonly selection: IssuerSelection,
  ) {}

  public get path(): string {
    return this.files.root.path;
  }

  public read(): StoredConfig {
    this.issuerPath = undefined;

    const root = this.files.root.read();
    const issuer = this.openIssuer(root);

    return issuer ? withUserSettings(readIssuerFile(issuer), root) : root;
  }

  /** Siempre con el turno del config.json de la raíz: nadie suma un CUIT ni cambia la lista en el medio. */
  public update(
    change: (saved: StoredConfig) => StoredConfig | undefined,
    options?: { readonly ifBusy?: 'skip' | 'wait' },
  ): void {
    this.issuerPath = undefined;
    this.files.root.update((root) => {
      const issuer = this.openIssuer(root);

      if (!issuer) {
        return change(root);
      }

      let nextRoot: StoredConfig | undefined;

      issuer.store.update((stored) => {
        const next = change(withUserSettings(checkedIssuer(stored, issuer), root));

        if (next === undefined) {
          return undefined;
        }

        // La carpeta es de ese CUIT: con otro adentro, sus comprobantes y su config quedarían mezclados.
        if (next.cuit !== issuer.cuit) {
          throw new InputValidationError(
            `Con varios CUIT configurados, el de cada configuración no se cambia ni se borra: esta es la de ${formatCuit(issuer.cuit)}.`,
            undefined,
            'Para trabajar con otro de los configurados, usá `--emisor <alias|CUIT>`.',
          );
        }

        nextRoot = changed(withUserSettings(root, next), root);

        return changed(issuerSettings(next), stored);
      }, options);

      return nextRoot;
    }, options);
  }

  /** El archivo del CUIT de esta corrida, o `undefined` si hay uno solo. */
  private openIssuer(root: StoredConfig): IssuerFile | undefined {
    const { requested } = this.selection;
    const saved = readIssuers(root, this.path);

    if (!saved) {
      const only = typeof root.cuit === 'string' ? root.cuit.trim() : undefined;

      // Una vez alcanza: después, esta misma corrida puede cambiar el CUIT (`config establecer cuit`).
      if (requested !== undefined && this.selection.cuit === undefined) {
        findIssuer(only === undefined ? [] : [{ cuit: only }], requested);
      }

      this.selection.cuit = only;

      return undefined;
    }

    this.selection.cuit ??= requested === undefined ? saved.inUse : findIssuer(saved.issuers, requested).cuit;

    const { cuit } = findIssuer(saved.issuers, this.selection.cuit);
    const store = this.files.issuer(cuit);

    this.issuerPath = store.path;

    return { cuit, store };
  }
}

interface IssuerFile {
  readonly cuit: string;
  readonly store: ConfigStore;
}

function readIssuerFile(issuer: IssuerFile): StoredConfig {
  return checkedIssuer(
    withFilePath(issuer.store.path, () => issuer.store.read()),
    issuer,
  );
}

/** Lo guardado, si es la config de ese CUIT: un archivo que falta o de otro CUIT no se completa ni se pisa. */
function checkedIssuer(stored: StoredConfig, { cuit, store }: IssuerFile): StoredConfig {
  if (stored.cuit !== cuit) {
    throw new ConfigurationError(
      stored.cuit === undefined
        ? `Falta la configuración del CUIT ${formatCuit(cuit)}.`
        : `La configuración guardada para el CUIT ${formatCuit(cuit)} es de otro.`,
      { ruta: store.path },
      `Tiene que estar en ${store.path}: recuperala de una copia. La de antes de tener varios CUIT quedó en ${CONFIG_COPY_FILE_NAME}, junto al config.json.`,
    );
  }

  return stored;
}

/** `next`, o `undefined` si es lo mismo que ya está: ese archivo no se escribe. */
function changed(next: StoredConfig, stored: StoredConfig): StoredConfig | undefined {
  return isDeepStrictEqual(next, { ...stored }) ? undefined : next;
}
