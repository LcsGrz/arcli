import { ConfigurationError, InputValidationError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import { formatCuit } from '../../lib/identity/format-cuit';

import { MISSING_CUIT_MESSAGE } from './config.schemas';
import { issuerSettings, withUserSettings } from './config-scope';
import type { StoredConfig } from './config-store';
import type { ConfigFiles } from './issuer-config-store';
import { assertFreeAlias, type Issuer, parseIssuerAlias, readIssuers, type SavedIssuers } from './issuers';

/**
 * Suma un CUIT; el que está en uso no cambia. Con el segundo, separa la config, en este orden:
 *
 * 1. Copia el config.json (`CONFIG_COPY_FILE_NAME`).
 * 2. Escribe la config del que ya estaba en `datos/<CUIT>/config.json`.
 * 3. Escribe la del nuevo en la suya. Si ya tenía una (se había sacado sin borrar sus datos), queda esa.
 * 4. Escribe el config.json de la raíz: lo de quien usa ARCLI y la lista.
 *
 * Todo o nada: hasta el paso 4, que es una escritura atómica, el config.json es el de siempre y nadie lee los otros. Si
 * se corta antes, agregarlo de nuevo los reescribe; después, ya está completo. Corre con el turno del config.json.
 */
export function addIssuer(files: ConfigFiles, input: Issuer): Issuer {
  const { alias, cuit } = parseNewIssuer(input);

  files.root.update((root) => {
    const saved = readIssuers(root, files.root.path);
    const { inUse, issuers } = saved ?? onlyIssuer(root);

    assertNew(issuers, { alias, cuit });

    if (!saved) {
      const first = files.issuer(inUse);

      files.keepCopy(files.root.path);
      files.keepCopy(first.path);
      first.update(() => ({ ...issuerSettings(root), cuit: inUse }));
    }

    files.issuer(cuit).update((stored) => (stored.cuit === cuit ? undefined : { cuit }));

    return {
      ...(saved ? root : withUserSettings({}, root)),
      emisorEnUso: inUse,
      // Con lo guardado tal cual, por si una versión más nueva le sumó datos.
      emisores: [
        ...(Array.isArray(root.emisores) ? root.emisores : issuers),
        { ...(alias === undefined ? {} : { alias }), cuit },
      ],
    };
  });

  return { ...(alias === undefined ? {} : { alias }), cuit };
}

function parseNewIssuer(input: Issuer): Issuer {
  const cuit = requireCuit(input.cuit, (message) => new InputValidationError(message));

  return input.alias === undefined ? { cuit } : { alias: parseIssuerAlias(input.alias), cuit };
}

/** Lo mismo que mira `addIssuer`, sin guardar nada: para lo que se hace antes de sumarlo. */
export function checkNewIssuer({ issuers }: SavedIssuers, input: Issuer): Issuer {
  const issuer = parseNewIssuer(input);

  assertNew(issuers, issuer);

  return issuer;
}

function requireCuit(raw: string, error: (message: string) => Error): string {
  const parsed = parseCuit(raw);

  if (!parsed.ok) {
    throw error(`El CUIT "${raw}" no es válido: ${parsed.reason}.`);
  }

  return parsed.value;
}

/** El que ya estaba. Sin ninguno no hay qué separar: el primero se carga en la config. */
function onlyIssuer(root: StoredConfig): SavedIssuers {
  if (typeof root.cuit !== 'string') {
    throw new ConfigurationError(MISSING_CUIT_MESSAGE);
  }

  const cuit = requireCuit(root.cuit, (message) => new ConfigurationError(message));

  return { inUse: cuit, issuers: [{ cuit }] };
}

function assertNew(issuers: readonly Issuer[], { alias, cuit }: Issuer): void {
  if (issuers.some((issuer) => issuer.cuit === cuit)) {
    throw new InputValidationError(`El CUIT ${formatCuit(cuit)} ya está configurado.`);
  }

  if (alias !== undefined) {
    assertFreeAlias(issuers, alias);
  }
}
