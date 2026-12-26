import { z } from 'zod';

import { ConfigurationError, InputValidationError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import { formatCuit } from '../../lib/identity/format-cuit';
import { normalizeClientAlias, parseClientRef } from '../clients/client-rules';

import type { StoredConfig } from './config-store';

/**
 * Los CUIT de la instalación (los emisores). Con uno solo no hay lista: es el `cuit` del config.json. Con varios, el
 * config.json de la raíz guarda la lista (`emisores`, con el alias de cada uno) y cuál está en uso (`emisorEnUso`), y la
 * config de cada uno está en `datos/<CUIT>/config.json`.
 */
export interface Issuer {
  readonly alias?: string;
  readonly cuit: string;
}

export interface SavedIssuers {
  readonly inUse: string;
  readonly issuers: readonly Issuer[];
}

const savedIssuersSchema = z.object({
  emisorEnUso: z.string(),
  emisores: z
    .array(z.object({ alias: z.string().optional(), cuit: z.string().refine((cuit) => parseCuit(cuit).ok) }))
    .min(1),
});

/** La lista guardada en el config.json de la raíz, o `undefined` con un solo CUIT. Rota no se toma como un solo CUIT. */
export function readIssuers(root: StoredConfig, rootPath: string): SavedIssuers | undefined {
  if (root.emisores === undefined) {
    return undefined;
  }

  const result = savedIssuersSchema.safeParse(root);

  if (!result.success || !result.data.emisores.some(({ cuit }) => cuit === result.data.emisorEnUso)) {
    throw new ConfigurationError(
      'La lista de CUIT guardada en la configuración no se puede leer.',
      { ruta: rootPath },
      `Corregí \`emisores\` y \`emisorEnUso\` a mano en ${rootPath}: cada uno con su \`cuit\`, y en uso, uno de la lista.`,
    );
  }

  return { inUse: result.data.emisorEnUso, issuers: result.data.emisores };
}

/**
 * El alias como se guarda: con las reglas del de un cliente.
 *
 * @internal Lo usa `addIssuer`, que todavía no tiene comando.
 */
export function parseIssuerAlias(raw: string): string {
  const alias = normalizeClientAlias(raw, 'un CUIT');

  if (!alias.ok) {
    throw new InputValidationError(
      `El alias ${alias.reason}.`,
      undefined,
      'Usá un nombre corto para reconocerlo, como `estudio`.',
    );
  }

  return alias.value;
}

/** `--emisor` o `ARCLI_EMISOR` con uno que no está. */
export class UnknownIssuerError extends InputValidationError {
  public constructor(ref: string, issuers: readonly Issuer[]) {
    const names = issuers.map(({ alias, cuit }) =>
      alias === undefined ? formatCuit(cuit) : `${alias} (${formatCuit(cuit)})`,
    );

    super(
      `No tenés configurado el emisor "${ref.trim()}".`,
      undefined,
      names.length === 0
        ? 'Todavía no hay ningún CUIT configurado: sacá `--emisor` (o la variable `ARCLI_EMISOR`) y cargalo con `arcli config establecer cuit <valor>`.'
        : `Revisá \`--emisor\` o la variable \`ARCLI_EMISOR\`. ${names.length === 1 ? 'El configurado es' : 'Los configurados son'} ${names.join(', ')}.`,
    );
    this.name = 'UnknownIssuerError';
  }
}

/** El de `<alias|CUIT>`: el CUIT, con guiones o sin ellos. */
export function findIssuer(issuers: readonly Issuer[], ref: string): Issuer {
  const { kind, value } = parseClientRef(ref);
  const found = issuers.find((issuer) =>
    kind === 'document' ? issuer.cuit === value : issuer.alias !== undefined && issuer.alias === value,
  );

  if (!found) {
    throw new UnknownIssuerError(ref, issuers);
  }

  return found;
}
