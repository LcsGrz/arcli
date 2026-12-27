import { z } from 'zod';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { describeFileError } from '../../lib/files/file-error';
import { issuerLabel } from '../../lib/identity/run-issuer';
import { withIssuerFlag } from '../../lib/shell/issuer-flag';
import { toLocalDataAppError } from '../local-data/local-data-app-errors';

import type { ArcliEnvironment } from './config.schemas';
import type { StoredConfig } from './config-store';
import { type ConfigFiles, IssuerConfigStore } from './issuer-config-store';
import { configuredIssuers, type Issuer, type SavedIssuers } from './issuers';

/** Algo de las carpetas de un CUIT que no se borra, y por qué. */
export interface LeftFile {
  readonly motivo: 'copia-de-la-config' | 'enlace' | 'fuera-de-arcli' | 'lo-usa-otro-cuit' | 'no-reconocido';
  readonly ruta: string;
}

/** Lo que hay en las carpetas de un CUIT. */
export interface IssuerFilesScan {
  readonly files: readonly string[];
  readonly folders: readonly string[];
  readonly left: readonly LeftFile[];
}

/** Las carpetas de un CUIT en la de datos. El adaptador está en src/services/files. */
export interface IssuerFolders {
  /** `used`: rutas que nombra la config de los otros CUIT, que no se borran. */
  scan(cuit: string, used: readonly string[]): IssuerFilesScan;
  /** Se puede repetir: borra lo que quede. */
  remove(scan: IssuerFilesScan): void;
  /**
   * Corre `work` sin que otro ARCLI pueda sumar un pendiente en el medio. Con alguno sin resolver devuelve cuántos, sin
   * correrlo.
   */
  withoutOpenPendings<T>(
    cuit: string,
    environment: ArcliEnvironment,
    work: () => Promise<T>,
  ): Promise<{ readonly done: T } | { readonly open: number }>;
}

const configuredIn = (root: StoredConfig, files: ConfigFiles): SavedIssuers | undefined =>
  configuredIssuers(root, files.root.path);

const isConfigured = (root: StoredConfig, files: ConfigFiles, cuit: string): boolean =>
  configuredIn(root, files)?.issuers.some((issuer) => issuer.cuit === cuit) ?? false;

/** El que está en uso no se saca: sin elegir otro, el próximo comando facturaría con cualquiera. */
export function assertNotInUse({ inUse, issuers }: SavedIssuers, issuer: Issuer): void {
  if (issuer.cuit !== inUse) {
    return;
  }

  const others = issuers.filter(({ cuit }) => cuit !== issuer.cuit).map(issuerLabel);

  throw others.length === 0
    ? new InputValidationError(
        `${issuerLabel(issuer)} es el único CUIT configurado: no se puede eliminar.`,
        undefined,
        'Si querés trabajar con otro, sumalo con `arcli emisores agregar <CUIT>` y elegilo con `arcli emisores usar <CUIT>`.',
      )
    : new InputValidationError(
        `${issuerLabel(issuer)} es el CUIT que está en uso: no se puede eliminar.`,
        undefined,
        `Elegí otro antes con \`arcli emisores usar <alias|CUIT>\`. ${others.length === 1 ? 'El otro es' : 'Los otros son'} ${others.join(', ')}.`,
      );
}

const savedList = z.array(z.looseObject({ cuit: z.string() }));

/**
 * Lo saca de la lista y no toca ninguno de sus archivos. Es una sola escritura. Si queda uno solo, la config sigue
 * separada (`emisores` con uno): juntarla movería los datos del que queda, y un ARCLI abierto con el que se sacó
 * tomaría el `cuit` de la raíz como el suyo. Con uno en la lista, las pantallas y el JSON son los de un solo CUIT.
 */
export function removeIssuer(files: ConfigFiles, cuit: string): void {
  files.root.update((root) => {
    const configured = configuredIn(root, files);
    const issuer = configured?.issuers.find((candidate) => candidate.cuit === cuit);

    // Ya no estaba: se había cortado una eliminación, o la terminó otro ARCLI.
    if (!configured || !issuer) {
      return undefined;
    }

    assertNotInUse(configured, issuer);

    return {
      ...root,
      // Lo guardado tal cual, por si una versión más nueva le sumó datos a los otros.
      emisores: savedList.parse(root.emisores).filter((saved) => saved.cuit !== cuit),
    };
  });
}

/** Todos los textos guardados en la config de los otros: si alguno es la ruta de un archivo de este CUIT, no se borra. */
export function filesUsedByOthers(files: ConfigFiles, cuit: string): string[] {
  const textsIn = (value: unknown): string[] => {
    if (typeof value === 'string') {
      return [value];
    }

    return value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];
  };

  return (configuredIn(files.root.read(), files)?.issuers ?? [])
    .filter((issuer) => issuer.cuit !== cuit)
    .flatMap((issuer) => textsIn(new IssuerConfigStore(files, { requested: issuer.cuit }).read()));
}

/** Con un comprobante sin resolver no se borra nada: puede estar emitido, y lo único que lo dice es lo guardado. */
export class OpenPendingsError extends InputValidationError {
  public constructor({
    cuit,
    environment,
    listed,
    open,
  }: {
    readonly cuit: string;
    readonly environment: ArcliEnvironment;
    /** Si sigue configurado: uno ya sacado no se puede elegir con `--emisor`. */
    readonly listed: boolean;
    readonly open: number;
  }) {
    const command = withIssuerFlag(`arcli pendientes --${environment}`, cuit);

    super(
      `${open === 1 ? 'Hay un comprobante pendiente o programado' : `Hay ${open} comprobantes pendientes o programados`} de ese CUIT en ${environment === 'produccion' ? 'producción' : 'testing'}: no se borró nada.`,
      undefined,
      listed
        ? `Resolvelos primero: los ves con \`${command}\` y \`arcli programadas\`. Si solo querés dejar de usar el CUIT, elegí \`--conservar-datos\`.`
        : `Para resolverlos, volvé a agregar el CUIT con \`arcli emisores agregar ${cuit}\`: después los ves con \`${command}\` y \`arcli programadas\`.`,
    );
    this.name = 'OpenPendingsError';
  }
}

/** Ya no está en la lista, pero quedaron archivos: qué pasó y cómo se termina. Otro error (un bug) sale como vino. */
function removalCutError(cause: unknown, cuit: string): unknown {
  const reason = describeFileError(cause);

  return reason
    ? new AppError(`El CUIT ya no está configurado, pero no se pudieron borrar todos sus datos. ${reason.message}`, {
        cause,
        code: 'UNEXPECTED_ERROR',
        suggestion: `Cerrá los otros ARCLI y corré de nuevo \`arcli emisores eliminar ${cuit} --con-datos\`: borra lo que falta.`,
      })
    : cause;
}

/**
 * Lo saca de la lista y borra lo suyo, en este orden:
 *
 * 1. Se fija que no haya pendientes sin resolver, en los dos entornos, y deja sus bases tomadas hasta el final.
 * 2. Lo saca de la lista. Hasta acá, un corte deja el CUIT como estaba.
 * 3. Borra sus archivos, con el turno del config.json: nadie lo agrega de nuevo en el medio. La config, al final.
 *
 * Cortado en el paso 3 queda como uno sacado con parte de sus datos: volver a correrlo termina de borrar.
 */
export async function removeIssuerAndData(
  files: ConfigFiles,
  folders: IssuerFolders,
  cuit: string,
): Promise<IssuerFilesScan> {
  const environments: readonly ArcliEnvironment[] = ['produccion', 'testing'];

  const remove = async (): Promise<IssuerFilesScan> => {
    // Antes de sacarlo: si la config de otro no se puede leer, no se sabe qué usa y no se borra nada.
    const used = filesUsedByOthers(files, cuit);
    let scan: IssuerFilesScan = folders.scan(cuit, used);

    removeIssuer(files, cuit);
    files.root.update((root) => {
      if (isConfigured(root, files, cuit)) {
        throw new InputValidationError('Ese CUIT se volvió a agregar mientras se eliminaba: no se borró nada.');
      }

      scan = folders.scan(cuit, used);

      try {
        folders.remove(scan);
      } catch (error) {
        throw removalCutError(error, cuit);
      }

      return undefined;
    });

    return scan;
  };

  const guarded = environments.reduce<() => Promise<IssuerFilesScan>>(
    (work, environment) => async () => {
      const result = await folders.withoutOpenPendings(cuit, environment, work).catch((error: unknown) => {
        throw toLocalDataAppError(error, 'read', { base: 'pendientes', environment });
      });

      if ('open' in result) {
        throw new OpenPendingsError({
          cuit,
          environment,
          listed: isConfigured(files.root.read(), files, cuit),
          open: result.open,
        });
      }

      return result.done;
    },
    remove,
  );

  return guarded();
}
