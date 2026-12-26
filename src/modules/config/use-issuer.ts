import { ConfigurationError } from '../../lib/errors/app-error';

import { MISSING_CUIT_MESSAGE } from './config.schemas';
import type { ConfigFiles } from './issuer-config-store';
import { configuredIssuers, findIssuer, type Issuer } from './issuers';

/** Cuál se usa cuando no se elige otro, en todas las terminales. Con uno solo no hay nada que guardar. */
export function useIssuer(files: ConfigFiles, ref: string): { readonly changed: boolean; readonly issuer: Issuer } {
  let used: { readonly changed: boolean; readonly issuer: Issuer } | undefined;

  files.root.update((root) => {
    const configured = configuredIssuers(root, files.root.path);

    if (!configured) {
      throw new ConfigurationError(MISSING_CUIT_MESSAGE);
    }

    const issuer = findIssuer(configured.issuers, ref, '');

    used = { changed: issuer.cuit !== configured.inUse, issuer };

    return used.changed ? { ...root, emisorEnUso: issuer.cuit } : undefined;
  });

  if (!used) {
    throw new Error('No se leyó la lista de CUIT.');
  }

  return used;
}
