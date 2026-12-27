import { ConfigurationError, InputValidationError } from '../../lib/errors/app-error';

import { MISSING_CUIT_MESSAGE } from './config.schemas';
import type { ConfigFiles } from './issuer-config-store';
import { assertFreeAlias, configuredIssuers, findIssuer, type Issuer, parseIssuerAlias } from './issuers';

export interface ChangedAlias {
  readonly issuer: Issuer;
  /** El que tenía, si cambió o se sacó. */
  readonly previous?: string;
}

/**
 * Pone, cambia o saca (`raw` en `undefined`) el alias de un CUIT ya configurado. Con uno solo no hay lista donde guardarlo, y no
 * hace falta: el alias es para elegir entre varios.
 */
export function setIssuerAlias(files: ConfigFiles, ref: string, raw: string | undefined): ChangedAlias {
  const alias = raw === undefined ? undefined : parseIssuerAlias(raw);
  let result: ChangedAlias | undefined;

  files.root.update((root) => {
    const configured = configuredIssuers(root, files.root.path);

    if (!configured) {
      throw new ConfigurationError(MISSING_CUIT_MESSAGE);
    }

    const { alias: previous, cuit } = findIssuer(configured.issuers, ref, '');

    if (!Array.isArray(root.emisores)) {
      throw new InputValidationError(
        'Con un solo CUIT no hace falta un alias: sirve para elegir entre varios.',
        undefined,
        'Primero sumá el otro con `arcli emisores agregar <CUIT>` y después ponele el alias a este.',
      );
    }

    if (alias !== undefined) {
      assertFreeAlias(
        configured.issuers.filter((issuer) => issuer.cuit !== cuit),
        alias,
      );
    }

    const issuer = { ...(alias === undefined ? {} : { alias }), cuit };

    if (alias === previous) {
      result = { issuer };

      return undefined;
    }

    result = { issuer, ...(previous === undefined ? {} : { previous }) };

    return {
      ...root,
      // Lo demás de cada uno queda, por si una versión más nueva le sumó datos.
      emisores: (root.emisores as readonly Issuer[]).map((saved) => {
        if (saved.cuit !== cuit) {
          return saved;
        }

        // `alias: undefined` no se escribe en el archivo.
        return { ...saved, alias };
      }),
    };
  });

  if (!result) {
    throw new Error('No se leyó la lista de CUIT.');
  }

  return result;
}
