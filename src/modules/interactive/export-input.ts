import type { ExportCountry } from '../catalog/export-country';
import { BILLS_EXPORT_TYPE, type ExportType } from '../catalog/export-values';
import { type ExportHabitual, exportHabitualOf } from '../clients/client-habitual';
import type { StoredClient } from '../clients/client-store';
import { type SavedClientLink, savedClientLink } from '../clients/saved-client';
import type { ExportRuleContext } from '../export/export.rule-types';
import { EXPORT_RULES } from '../export/export.rules';
import type { ExportItemInput, ExportVoucherInput } from '../export/export.types';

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
  /** Sus valores habituales, si tiene: de esto dependen los pasos que los precargan. */
  readonly savedClientHabitual?: ExportHabitual;
  /**
   * Con un cliente guardado, si el destino es su país: con otro, su CUIT del país y su ID impositivo no van (la regla
   * de `--cliente` con otro `--pais-destino`) y se vuelven a preguntar. Sin cliente guardado, no hay.
   */
  readonly savedCountry?: boolean;
}

/**
 * Un cliente guardado del exterior en la E (CLIENTES-1 PR 4): lo que cargó al elegirlo, para el vínculo de lo emitido y
 * el comando equivalente con `--cliente` y solo lo que se cambió a mano (P1 a).
 */
export interface SavedExportClientChoice {
  readonly address?: string;
  /** Su país como está en la tabla de ARCA (`state.country`); sin el país en la tabla, no hay y se pregunta. */
  readonly country?: ExportCountry;
  /** El código de ARCA de su país, esté o no en la tabla. */
  readonly countryCode?: number;
  readonly countryCuit?: number;
  /** Vino de "Emitir una factura a este cliente" del menú Clientes: no se pregunta el nombre. */
  readonly fromMenu?: boolean;
  /** Sus valores habituales de la E, como los ve `--cliente`: para precargarlos y para el comando equivalente. */
  readonly habitual: ExportHabitual;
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
    countryCode: client.pais,
    countryCuit: client.cuitPais === undefined ? undefined : Number(client.cuitPais),
    habitual: exportHabitualOf(client),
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

/** Si el destino elegido es el país del cliente guardado. */
export const isSavedClientCountry = (state: ExportFlowState): boolean =>
  state.savedClient?.countryCode !== undefined && state.country?.code === state.savedClient.countryCode;

/**
 * El cliente del exterior guardado, mientras `--cliente` pueda repetir lo que se emite (decidido en la revisión de
 * #367): cambiar el domicilio, el país, el CUIT del país o el ID impositivo desde "No, editar datos" lo mantiene, y el
 * comando equivalente suma esos flags (otro país descarta el CUIT del país y el ID guardados, como `--cliente` con otro
 * `--pais-destino`). Lo desvincula vaciar un dato guardado, que `--cliente` no puede expresar (también el incoterm
 * habitual); un nombre propio ya lo sacó la pregunta del cliente.
 */
export function activeSavedExportClient(state: ExportFlowState): SavedExportClientChoice | undefined {
  const saved = state.savedClient;

  if (!saved) {
    return undefined;
  }

  const sameCountry = isSavedClientCountry(state);
  const emptied =
    (saved.address !== undefined && !state.clientAddress?.trim()) ||
    // Sin incoterm en bienes, `--cliente` pondría el habitual: no hay flag que lo saque. Fuera de bienes no se pregunta y
    // va el habitual (`incotermOf`).
    (saved.habitual.incoterm !== undefined && state.exportType === BILLS_EXPORT_TYPE && !state.incoterm?.trim()) ||
    (sameCountry && saved.taxId !== undefined && !state.clientTaxId?.trim()) ||
    (sameCountry && saved.countryCuit !== undefined && state.options.clientCountryCuit === undefined);

  return emptied ? undefined : saved;
}

/**
 * El incoterm de la entrada: en bienes, el elegido; fuera de bienes no se pregunta, y con el cliente guardado va su
 * incoterm habitual, como con `--cliente` (que lo manda con cualquier tipo).
 */
function incotermOf(state: ExportFlowState): string | undefined {
  return state.exportType === BILLS_EXPORT_TYPE
    ? state.incoterm
    : (state.incoterm ?? activeSavedExportClient(state)?.habitual.incoterm);
}

/**
 * El destino de la entrada: el escrito o, con el cliente guardado, el código del elegido, como lo pone `--cliente`
 * (así `--pais-destino` va por código, la regla de otro país se aplica igual y pegado da la misma entrada).
 */
function destinationOf(state: ExportFlowState): string | undefined {
  return activeSavedExportClient(state) && state.country ? String(state.country.code) : state.destinationCountry;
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
    incoterm: incotermOf(state),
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
