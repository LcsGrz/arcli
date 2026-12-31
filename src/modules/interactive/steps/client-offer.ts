import { clientDisplayName, proposeClientAlias } from '../../clients/client-rules';
import type { ClientData } from '../../clients/client-store';
import type { ClientOfferLookup } from '../../clients/client-to-save';
import { clientDocumentType } from '../../clients/saved-client';

/**
 * "¿Guardamos a … como cliente para la próxima?" después de emitir (CLIENTES-1 PR 5, diseño §1, criterios 11 y 13):
 * qué se ofrece guardar, sin preguntar nada. Como `bankAccountToSave` (config-offer.ts): solo lo que ARCA autorizó.
 */

/** Lo que se ofrece guardar: la pregunta, el alias propuesto y los datos (sin alias). */
export interface ClientOffer {
  /** Los datos del receptor que se guardan; el alias y el nombre que se elijan van encima. */
  readonly data: ClientData;
  readonly message: string;
  /**
   * Sin nombre (un DNI sin PDF): antes del alias se pide "Nombre del cliente (Enter para omitir)". Con nombre, no está.
   */
  readonly needsName: boolean;
  /** El alias propuesto desde el nombre (`ACME S.A.` → `acme-sa`); editable, y vacío lo omite. */
  readonly proposedAlias?: string;
}

export interface ClientToSaveOptions {
  /** `isAuthorized`: con CAE. */
  readonly authorized: boolean;
  /**
   * Los datos del receptor de lo emitido (`clientDataFromBillingInput` o `clientDataFromExportResult`, con el nombre y
   * el domicilio escritos en el PDF). Sin ellos no aplica: Repetir o una nota sobre una factura.
   */
  readonly data: ClientData | undefined;
  /** El receptor salió de un cliente guardado (de la lista, o "Sí, usar sus datos"). */
  readonly fromSavedClient: boolean;
  /** `lookupClientToOffer`: si el documento ya está guardado, o si la base no se puede leer. */
  readonly lookup: ClientOfferLookup;
  /** `isSaveClientOffered(config)`: `asistente.ofrecerGuardarCliente`. */
  readonly offered: boolean;
}

/**
 * Qué ofrecer guardar, o nada: no sin CAE, no si el receptor era un cliente guardado, no si su documento ya está, no
 * para un consumidor final sin documento (ni la E sin país) o con uno que no se guarda (pasaporte), no con la clave en
 * `false` y no si la base no se puede leer (no se avisa de nuevo: ya avisó al facturar).
 */
export function clientToSave(options: ClientToSaveOptions): ClientOffer | undefined {
  const { data, lookup } = options;

  if (!options.authorized || !options.offered || options.fromSavedClient || data === undefined) {
    return undefined;
  }

  if (data.numeroDocumento === undefined && data.pais === undefined) {
    return undefined;
  }

  if (data.tipoDocumento !== undefined && clientDocumentType(data) === undefined) {
    return undefined;
  }

  if (lookup.kind === 'unreadable' || lookup.saved !== undefined) {
    return undefined;
  }

  const withoutAlias: ClientData = Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'alias'));
  const name = withoutAlias.nombre;
  const proposedAlias = proposeClientAlias(name);

  return {
    data: withoutAlias,
    message: `¿Guardamos a ${clientDisplayName(withoutAlias)} como cliente para la próxima?`,
    needsName: name === undefined,
    ...(proposedAlias === undefined ? {} : { proposedAlias }),
  };
}

/**
 * Después de "No volver a preguntar" (criterio 14): ya no se pregunta y cómo volver a activarlo, con la opción de
 * Modificar configuración. `arrow`, el símbolo de la ruta de un menú (`uiSymbol('arrow')`).
 */
export function clientOfferOffNotice(arrow: string): string {
  return `No te preguntamos más si guardamos el cliente. Para volver a activarlo: Configuración ${arrow} Modificar configuración ${arrow} Ofrecer guardar clientes nuevos.`;
}
