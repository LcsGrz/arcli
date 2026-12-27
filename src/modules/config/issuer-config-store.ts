import { isDeepStrictEqual } from 'node:util';

import { ConfigurationError, InputValidationError } from '../../lib/errors/app-error';
import { withFilePath } from '../../lib/files/file-error';
import { formatCuit } from '../../lib/identity/format-cuit';

import { invalidConfigFileError } from './config-problems';
import { issuerSettings, withUserSettings } from './config-scope';
import type { ConfigStore, StoredConfig } from './config-store';
import { findIssuer, readIssuers } from './issuers';

/** Los archivos de la config: el de la raíz y, con varios CUIT, el de cada uno. El adaptador está en src/services/files. */
export interface ConfigFiles {
  readonly root: ConfigStore;
  /** La de un CUIT, en `datos/<CUIT>/config.json`. */
  issuer(cuit: string): ConfigStore;
  /** Si el config.json de la raíz tiene la lista de CUIT, aunque no se pueda leer como JSON. */
  hasIssuerList(): boolean;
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
  /** Con más de uno, para mostrarlo. */
  alias?: string;
  cuit?: string;
  /** Si al leer la config había más de uno: ahí se dice cuál es. */
  hasOthers?: boolean;
  /** Si en esta corrida ya se leyó la lista de CUIT. */
  listed?: boolean;
  /** La razón social de su config, para mostrarla. */
  name?: string;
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

    const root = readRootConfig(this.files);
    const issuer = this.openIssuer(root);

    if (!issuer) {
      return root;
    }

    const stored = readIssuerFile(issuer);

    this.selection.name = businessName(stored);

    return withUserSettings(stored, root);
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
          throw fixedCuitError(issuer.cuit, this.selection.hasOthers === true);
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

    if (saved) {
      this.selection.listed = true;
    } else {
      this.assertStillListed(root);
    }

    this.selection.hasOthers = (saved?.issuers.length ?? 1) > 1;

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

    const { alias, cuit } = findIssuer(saved.issuers, this.selection.cuit);
    const store = this.files.issuer(cuit);

    this.issuerPath = store.path;
    this.selection.alias = alias;

    return { cuit, store };
  }

  /**
   * Sin la lista (como al volver a la copia de antes de separar la config), el CUIT de la raíz puede ser otro que el de
   * esta corrida: no se usa en su lugar.
   */
  private assertStillListed(root: StoredConfig): void {
    const { cuit, listed } = this.selection;

    if (listed && cuit !== undefined && root.cuit !== cuit) {
      throw new ConfigurationError(
        `La lista de tus CUIT ya no está en la configuración, y esto se abrió con ${formatCuit(cuit)}: no se usa otro en su lugar.`,
        { ruta: this.path },
        'Cerrá ARCLI y volvé a abrirlo.',
      );
    }
  }
}

/** Como está guardada: la config la valida quien la lee. */
export function businessName({ emisor }: StoredConfig): string | undefined {
  const name: unknown =
    typeof emisor === 'object' && emisor !== null && 'razonSocial' in emisor ? emisor.razonSocial : undefined;

  return typeof name === 'string' && name.trim() !== '' ? name.trim() : undefined;
}

/** También con uno solo, si antes hubo más: lo guardado con ese CUIT sigue en su carpeta. */
function fixedCuitError(cuit: string, hasOthers: boolean): InputValidationError {
  return hasOthers
    ? new InputValidationError(
        `Con varios CUIT configurados, el de cada configuración no se cambia ni se borra: esta es la de ${formatCuit(cuit)}.`,
        undefined,
        'Para sumar otro CUIT, usá `arcli emisores agregar <CUIT>`; para trabajar con otro de los configurados, `--emisor <alias|CUIT>`.',
      )
    : new InputValidationError(
        `El CUIT ${formatCuit(cuit)} no se cambia ni se borra: su configuración y sus comprobantes están guardados con él.`,
        undefined,
        'Para facturar con otro, sumalo con `arcli emisores agregar <CUIT>` y elegilo con `arcli emisores usar <CUIT>`.',
      );
}

/** El config.json de la raíz. Ilegible y con la lista de CUIT, dice cómo rehacerla. */
export function readRootConfig(files: ConfigFiles): StoredConfig {
  try {
    return files.root.read();
  } catch (error) {
    if (error instanceof SyntaxError && files.hasIssuerList()) {
      throw invalidConfigFileError(
        files.root.path,
        'Corregilo a mano o recuperalo de una copia. No lo renombres: tiene la lista de tus CUIT. Si no se puede, dejá solo `{ "emisorEnUso": "<CUIT>", "emisores": [{ "cuit": "<CUIT>" }] }`, con cada CUIT de la carpeta datos. La config de cada uno está ahí y no se pierde.',
      );
    }

    throw error;
  }
}

interface IssuerFile {
  readonly cuit: string;
  readonly store: ConfigStore;
}

function readIssuerFile(issuer: IssuerFile): StoredConfig {
  const { path } = issuer.store;

  try {
    return checkedIssuer(
      withFilePath(path, () => issuer.store.read()),
      issuer,
    );
  } catch (error) {
    throw error instanceof SyntaxError
      ? invalidConfigFileError(path, `Corregilo a mano o recuperalo de una copia. ${startOver(issuer.cuit, path)}`)
      : error;
  }
}

/** Cómo seguir si esa config se perdió: con el archivo así, `config establecer` ya puede escribir. */
function startOver(cuit: string, path: string): string {
  return `Si no tenés una, dejá ${path} solo con \`{ "cuit": "${cuit}" }\` y volvé a cargar los datos con \`arcli config establecer <clave> <valor> --emisor ${cuit}\`.`;
}

/** Lo guardado, si es la config de ese CUIT: un archivo que falta o de otro CUIT no se completa ni se pisa. */
function checkedIssuer(stored: StoredConfig, { cuit, store }: IssuerFile): StoredConfig {
  if (stored.cuit !== cuit) {
    throw new ConfigurationError(
      stored.cuit === undefined
        ? `Falta la configuración del CUIT ${formatCuit(cuit)}.`
        : `La configuración guardada para el CUIT ${formatCuit(cuit)} es de otro.`,
      { ruta: store.path },
      `Recuperá ese archivo de una copia. ${startOver(cuit, store.path)}`,
    );
  }

  return stored;
}

/** `next`, o `undefined` si es lo mismo que ya está: ese archivo no se escribe. */
function changed(next: StoredConfig, stored: StoredConfig): StoredConfig | undefined {
  return isDeepStrictEqual(next, { ...stored }) ? undefined : next;
}
