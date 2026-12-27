import { issuerJson } from '../../lib/identity/run-issuer';
import { type SavedClientLink, serializeSavedClientLink } from '../clients/saved-client';
import { missingCharacterNotices } from '../pdf/missing-characters';
import type { PdfOutcome } from '../pdf/pdf.types';

import type { EmissionResponse } from './emission-result';

/** De lo emitido o previsto, lo que va en el encabezado. */
interface EmissionJsonSource<Item> {
  readonly environment: string;
  readonly pdf?: PdfOutcome;
  readonly response: EmissionResponse<Item>;
  /** El cliente guardado al que se facturó (CLIENTES-1 PR 3). */
  readonly savedClient?: SavedClientLink;
  readonly voucherKind: { readonly displayName: string; readonly shortcut: string };
  readonly warnings?: readonly string[];
}

/**
 * El principio del `--json` de un comprobante, de `atajo` a `eventos`, igual en todas las familias. Es contrato público:
 * las claves y su orden no cambian. Lo que sigue lo escribe cada familia.
 */
export function emissionJsonHeader<Item>(
  { environment, pdf, response, savedClient, voucherKind, warnings = [] }: EmissionJsonSource<Item>,
  options: {
    /** El aviso de las claves viejas de `errores` y `eventos`: solo va si hay alguno. */
    readonly deprecatedItemKeys: string;
    /** Otros avisos de `deprecado`, los de la entrada. */
    readonly deprecations?: readonly string[];
    /** Un error o un evento, con `codigo` y `mensaje`. */
    readonly serializeItem: (item: Item) => unknown;
  },
): Record<string, unknown> {
  const { errors, events } = response;
  const deprecated = [
    ...(errors.length + events.length > 0 ? [options.deprecatedItemKeys] : []),
    ...(options.deprecations ?? []),
  ];

  return {
    atajo: voucherKind.shortcut,
    avisos: [...warnings, ...missingCharacterNotices(pdf)],
    cae: response.cae,
    caeVencimiento: response.caeVencimiento,
    // Solo si se facturó a un cliente guardado (aditivo).
    ...(savedClient ? { clienteGuardado: serializeSavedClientLink(savedClient) } : {}),
    comprobante: voucherKind.displayName,
    ...(deprecated.length > 0 ? { deprecado: deprecated } : {}),
    // Solo con más de un CUIT configurado (aditivo).
    ...issuerJson(),
    entorno: environment,
    errores: errors.map(options.serializeItem),
    estado: response.status,
    eventos: events.map(options.serializeItem),
  };
}
