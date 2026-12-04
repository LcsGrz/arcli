import type { StoredClient } from '../clients/client-store';
import { type SavedClientLink, savedClientLink } from '../clients/saved-client';
import type { ExportRuleContext } from '../export/export.rule-types';
import { EXPORT_RULES } from '../export/export.rules';
import type { ExportCountry, ExportItemInput, ExportType, ExportVoucherInput } from '../export/export.types';

import { exportItemsEntry } from './export-items';
import type { ExportOptions, ExportRuleScope } from './export-optionals';
import { rulesFinalize } from './rule-validator';
import type { WizardFinalize } from './wizard';

/** Lo que responde quien emite una factura E con "Emitir factura". */
export interface ExportFlowState {
  readonly activity?: number;
  readonly clientAddress?: string;
  readonly clientName?: string;
  readonly clientTaxId?: string;
  /** El destino como esta en la tabla de ARCA, para el CUIT del pais. */
  readonly country?: ExportCountry;
  /** ARCA no publica un CUIT para el destino: hay que pedirlo (`--cuit-pais`). */
  readonly countryCuitMissing?: boolean;
  /** El codigo de ARCA (`DOL`, `060`, `PES`). */
  readonly currencyCode?: string;
  readonly destinationCountry?: string;
  /** La cotizacion escrita a mano; sin ella, la de aduana de ARCA, como el CLI sin `--cm`. */
  readonly exchangeRate?: number;
  readonly exportType?: ExportType;
  readonly incoterm?: string;
  /** Nombre del incoterm en la tabla de ARCA: la descripcion que va si no se escribe otra. */
  readonly incotermName?: string;
  /** Siempre al menos uno (ARCA lo exige): el total de la factura es su suma (NAV-10). */
  readonly items?: readonly ExportItemInput[];
  readonly options: ExportOptions;
  readonly paymentDate?: string;
  readonly paymentTerms?: string;
  readonly permits?: readonly string[];
  readonly sameCurrency?: boolean;
  /** El cliente del exterior elegido de la lista (CLIENTES-1 PR 4); escribir otro nombre lo saca. */
  readonly savedClient?: SavedExportClientChoice;
}

/**
 * Un cliente guardado del exterior en la E (CLIENTES-1 PR 4): lo que cargó al elegirlo, para el vínculo de lo emitido y
 * el comando equivalente con `--cliente` y solo lo que se cambió a mano (P1 a).
 */
export interface SavedExportClientChoice {
  readonly address?: string;
  /** Su país como está en la tabla de ARCA (`state.country`); sin el país en la tabla, no hay y se pregunta. */
  readonly country?: ExportCountry;
  readonly countryCuit?: number;
  /** Vino de "Emitir una factura a este cliente" del menú Clientes: no se pregunta el nombre. */
  readonly fromMenu?: boolean;
  readonly link: SavedClientLink;
  readonly name?: string;
  /** Su alias o su id: un cliente del exterior no tiene documento. */
  readonly ref: string;
  readonly taxId?: string;
}

export function savedExportClientChoice(client: StoredClient, country?: ExportCountry): SavedExportClientChoice {
  return {
    address: client.domicilio,
    country,
    countryCuit: client.cuitPais === undefined ? undefined : Number(client.cuitPais),
    link: savedClientLink(client),
    name: client.nombre ?? client.nombreFantasia,
    ref: client.alias ?? client.id,
    taxId: client.idImpositivo,
  };
}

/** La actividad de `exportacion.actividad` en la config: va si no se escribio otra. */
export interface ExportInputEnv {
  readonly configuredActivity?: number;
}

/**
 * El cliente del exterior guardado, si lo que se cargó de él sigue igual: domicilio, país, CUIT del país e ID
 * impositivo (el nombre se puede cambiar, como `--receptor-nombre`). Con "No, editar datos" se puede cambiar uno, y
 * entonces lo emitido ya no es de ese cliente: el comando equivalente vuelve a los flags de siempre, porque
 * `--cliente` no puede vaciar un dato guardado.
 */
export function activeSavedExportClient(state: ExportFlowState): SavedExportClientChoice | undefined {
  const saved = state.savedClient;

  if (
    !saved ||
    state.clientAddress !== saved.address ||
    state.clientTaxId !== saved.taxId ||
    state.options.clientCountryCuit !== saved.countryCuit ||
    saved.country === undefined ||
    state.country?.code !== saved.country.code
  ) {
    return undefined;
  }

  return saved;
}

/**
 * El destino de la entrada: el escrito o, con el cliente guardado, su código, como lo pone `--cliente` (así el comando
 * equivalente no lo repite y pegado da la misma entrada).
 */
function destinationOf(state: ExportFlowState): string | undefined {
  const saved = activeSavedExportClient(state)?.country;

  return saved ? String(saved.code) : state.destinationCountry;
}

/**
 * La entrada de `arcli fe` con lo que respondio el usuario: de ella salen el comando equivalente y, con
 * `ExportService.resolve`, la solicitud a ARCA.
 */
export function buildExportInput(state: ExportFlowState, env: ExportInputEnv): ExportVoucherInput {
  return {
    ...state.options,
    activity: state.activity ?? env.configuredActivity,
    // El total es la suma de los items (1610 por construccion), en la forma rapida si es un solo renglon (NAV-10).
    ...exportItemsEntry(state.items),
    clientAddress: state.clientAddress,
    clientName: state.clientName,
    clientTaxId: state.clientTaxId,
    currencyCode: state.currencyCode,
    destinationCountry: destinationOf(state),
    emit: false,
    exchangeRate: state.exchangeRate,
    exportType: state.exportType,
    incoterm: state.incoterm,
    paymentDate: state.paymentDate,
    paymentTerms: state.paymentTerms,
    permits: state.permits,
    permitsExisting: state.permits ? true : undefined,
    sameCurrency: state.sameCurrency,
    savedClient: activeSavedExportClient(state)?.link,
  };
}

/** Lo que las reglas de la E toman de la sesion: la actividad de la config y hoy (yyyymmdd). */
export type ExportRuleEnv = ExportInputEnv & { readonly today: string };

/** Las reglas de la E desde una pregunta de la factura: la entrada con lo respondido y hoy. */
export function exportRuleScope(state: ExportFlowState, env: () => ExportRuleEnv): ExportRuleScope {
  return {
    context: () => ({ today: env().today }),
    draft: (patch) => ({ ...buildExportInput(state, env()), ...patch }),
  };
}

/** `finalize` de la factura E: las reglas sobre la entrada final; si una falla, vuelve a la pregunta dueña. */
export function exportFinalize(env: () => ExportRuleEnv): WizardFinalize<ExportFlowState> {
  return rulesFinalize<ExportFlowState, ExportVoucherInput, ExportRuleContext>({
    context: () => ({ today: env().today }),
    draft: (state) => buildExportInput(state, env()),
    rules: EXPORT_RULES,
  });
}
