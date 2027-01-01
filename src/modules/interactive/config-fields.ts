import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { THEME_NAMES } from '../../lib/themes/themes';
import { ivaConditionCode, ivaConditionLabel } from '../catalog/arca-codes';
import { SALE_CONDITION_KEYS, SALE_CONDITION_LABELS } from '../catalog/sale-condition';
import { FACTURA_A_LABELS, facturaASchema } from '../catalog/voucher-values';
import { formatBankAccount, formatSavedAccount, listBankAccounts } from '../config/bank-accounts';
import {
  type ArcliConfig,
  arcliDefaultConceptSchema,
  arcliDefaultIvaConditionSchema,
  type ArcliEnvironment,
  arcliEnvironmentSchema,
  type ArcliPdfMode,
  arcliPdfModeSchema,
  formatEnvironmentLabel,
  type McpConfirmation,
  mcpConfirmationSchema,
  resolveConfiguredRowsPerList,
} from '../config/config.schemas';
import { CONFIG_LABELS } from '../config/config.sections';
import type { ConfigPublicKey } from '../config/config-key-table';
import { PDF_ACCOUNT_DEFAULT, PDF_ACCOUNT_NONE, pdfAccountRef } from '../config/pdf-account';
import { MAX_RECENT_VOUCHERS, RECENT_VOUCHERS_LIMIT } from '../vouchers/voucher-history';

import { conceptChoices, ivaRateChoices } from './choices';

function labelsOf(choices: ReadonlyArray<{ readonly name: string; readonly value: string }>): Record<string, string> {
  return Object.fromEntries(choices.map((choice) => [choice.value, choice.name]));
}

const IVA_CONDITION_LABELS = Object.fromEntries(
  arcliDefaultIvaConditionSchema.options.map((key) => [key, ivaConditionLabel(ivaConditionCode(key))]),
);

const YES_NO_LABELS = { no: 'No', si: 'Sí' };

/** Un sí o no guardado como el valor de su lista; sin guardar, `undefined`. */
const yesNoValue = (value: boolean | undefined): string | undefined =>
  value === undefined ? undefined : value ? 'si' : 'no';

const PDF_MODE_LABELS: Readonly<Record<ArcliPdfMode, string>> = {
  nunca: 'Nunca',
  preguntar: 'Preguntar',
  siempre: 'Siempre',
};

const MCP_CONFIRMATION_LABELS: Readonly<Record<McpConfirmation, string>> = {
  chat: 'En el chat, contestándole a la IA',
  comando: 'Con el comando, que corrés vos en la terminal',
  dialogo: 'En un cuadro, con aceptar o cancelar',
};

/** Un dato de la config que se puede cambiar desde el modo interactivo. */
export interface ConfigField {
  /** Valores posibles para elegir de una lista; sin esto se escribe. */
  readonly choices?: readonly string[];
  /** Etiquetas amigables para los valores de `choices`. */
  readonly choiceLabels?: Readonly<Record<string, string>>;
  /** Ademas de `choices`, acepta un texto propio, como la condicion de venta: se elige de la lista o se escribe. */
  readonly freeText?: boolean;
  readonly hint?: string;
  readonly key: ConfigPublicKey;
  /** El mismo nombre que en `arcli config` (ver CONFIG_LABELS). */
  readonly label: string;
  /** Una ruta: se puede arrastrar el archivo o la carpeta a la terminal. */
  readonly path?: 'archivo' | 'carpeta';
  readonly read: (config: ArcliConfig) => string | undefined;
}

const date = (value: string | undefined) => (value ? formatArcaDateAsArgentineDate(value) : undefined);

/**
 * Datos editables desde el asistente. El orden y las secciones salen de CONFIG_SECTIONS; emitir, json y bruto
 * no estan porque solo cambian el CLI con flags, no el asistente.
 */
const FIELD_DEFINITIONS: ReadonlyArray<Omit<ConfigField, 'label'>> = [
  { key: 'cuit', read: (c) => c.cuit, hint: '11 dígitos' },
  {
    choiceLabels: Object.fromEntries(
      arcliEnvironmentSchema.options.map((environment) => [environment, formatEnvironmentLabel(environment)]),
    ),
    choices: arcliEnvironmentSchema.options,
    key: 'entorno',
    read: (c) => c.entornoPorDefecto,
  },
  {
    key: 'cert.testing',
    path: 'archivo',
    read: (c) => c.cert.testing,
  },
  {
    key: 'key.testing',
    path: 'archivo',
    read: (c) => c.key.testing,
  },
  {
    key: 'cert.produccion',
    path: 'archivo',
    read: (c) => c.cert.produccion,
  },
  {
    key: 'key.produccion',
    path: 'archivo',
    read: (c) => c.key.produccion,
  },
  { key: 'exportacion.cert.testing', path: 'archivo', read: (c) => c.exportacion?.cert.testing },
  { key: 'exportacion.key.testing', path: 'archivo', read: (c) => c.exportacion?.key.testing },
  { key: 'exportacion.cert.produccion', path: 'archivo', read: (c) => c.exportacion?.cert.produccion },
  { key: 'exportacion.key.produccion', path: 'archivo', read: (c) => c.exportacion?.key.produccion },
  {
    hint: 'código de la tabla de WSFEX, por ejemplo 620100',
    key: 'exportacion.actividad',
    read: (c) => c.exportacion?.actividad?.toString(),
  },
  {
    hint: 'número; en testing sirve cualquiera, en producción tiene que ser uno de web service, no el de Factura en línea',
    key: 'puntoVenta',
    read: (c) => c.puntoVentaPorDefecto?.toString(),
  },
  {
    choiceLabels: labelsOf(conceptChoices()),
    choices: arcliDefaultConceptSchema.options,
    key: 'concepto',
    read: (c) => c.conceptoPorDefecto,
  },
  {
    choiceLabels: IVA_CONDITION_LABELS,
    choices: arcliDefaultIvaConditionSchema.options,
    key: 'ivaReceptor',
    read: (c) => c.ivaReceptorPorDefecto,
  },
  {
    choiceLabels: labelsOf(ivaRateChoices()),
    choices: ivaRateChoices().map((choice) => choice.value),
    key: 'alicuota',
    read: (c) => c.alicuotaPorDefecto,
  },
  {
    hint: `1 a ${MAX_RECENT_VOUCHERS}, por defecto ${RECENT_VOUCHERS_LIMIT}`,
    key: 'filasPorLista',
    read: (c) => resolveConfiguredRowsPerList(c)?.toString(),
  },
  // El asistente la cambia en "Cuentas bancarias" (`runBankAccountsMenu`): es una lista.
  { hint: 'CBU de 22 dígitos y alias opcional', key: 'cuenta', read: formatSavedAccount },
  {
    choiceLabels: YES_NO_LABELS,
    choices: ['si', 'no'],
    key: 'consultarPadron',
    read: (c) => yesNoValue(c.consultarPadron),
  },
  {
    choiceLabels: YES_NO_LABELS,
    choices: ['si', 'no'],
    key: 'verificarFce',
    read: (c) => yesNoValue(c.verificarFce),
  },
  {
    choiceLabels: YES_NO_LABELS,
    choices: ['si', 'no'],
    key: 'asistente.comandoEquivalente',
    read: (c) => yesNoValue(c.asistente?.comandoEquivalente),
  },
  {
    choiceLabels: YES_NO_LABELS,
    choices: ['si', 'no'],
    key: 'asistente.ofrecerGuardarCliente',
    read: (c) => yesNoValue(c.asistente?.ofrecerGuardarCliente),
  },
  {
    choiceLabels: YES_NO_LABELS,
    choices: ['si', 'no'],
    key: 'copias',
    read: (c) => yesNoValue(c.copias),
  },
  {
    choiceLabels: PDF_MODE_LABELS,
    choices: arcliPdfModeSchema.options,
    key: 'pdf',
    read: (c) => c.pdf,
  },
  { key: 'pdfCarpeta', path: 'carpeta', read: (c) => c.pdfCarpeta },
  // El asistente la elige de las cuentas guardadas (`withSavedAccounts`).
  {
    hint: 'predeterminada, no, o el nombre, el CBU o el alias de una cuenta guardada; por defecto no',
    key: 'pdfCuenta',
    read: (c) => c.pdfCuenta,
  },
  { key: 'pdfNavegador', path: 'archivo', read: (c) => c.pdfNavegador },
  {
    choices: SALE_CONDITION_KEYS,
    choiceLabels: SALE_CONDITION_LABELS,
    freeText: true,
    key: 'condicionVenta',
    read: (c) => c.condicionVenta,
  },
  { key: 'emisor.razonSocial', read: (c) => c.emisor.razonSocial },
  { key: 'emisor.domicilio', read: (c) => c.emisor.domicilio },
  {
    hint: 'D/MM/YYYY',
    key: 'emisor.inicioActividades',
    read: (c) => date(c.emisor.inicioActividades),
  },
  { hint: 'número, o "Exento" si lo estás', key: 'emisor.iibb', read: (c) => c.emisor.iibb },
  {
    choiceLabels: IVA_CONDITION_LABELS,
    choices: arcliDefaultIvaConditionSchema.options,
    key: 'emisor.condicionIva',
    read: (c) => c.emisor.condicionIva,
  },
  {
    choiceLabels: FACTURA_A_LABELS,
    choices: facturaASchema.options,
    hint: 'La que te habilitó ARCA. Las sujetas a retención salen con otro código y su propia numeración.',
    key: 'emisor.facturaA',
    read: (c) => c.emisor.facturaA,
  },
  { key: 'emisor.logo', path: 'archivo', read: (c) => c.emisor.logo },
  {
    hint: 'código de moneda, por ejemplo PES o USD',
    key: 'moneda',
    read: (c) => c.monedaPorDefecto,
  },
  {
    hint: 'solo para moneda extranjera',
    key: 'cotizacion',
    read: (c) =>
      c.cotizacionPorDefecto === undefined ? undefined : formatArgentineAmountInput(c.cotizacionPorDefecto),
  },
  {
    choiceLabels: MCP_CONFIRMATION_LABELS,
    choices: mcpConfirmationSchema.options,
    key: 'mcp.confirmacion',
    read: (c) => c.mcp?.confirmacion,
  },
  { choices: THEME_NAMES, key: 'tema', read: (c) => c.tema },
  { key: 'ticketPath', path: 'carpeta', read: (c) => c.ticketPath },
  {
    hint: 'acepta variables como {tipo}, {receptor} y {total}',
    key: 'whatsapp.mensaje',
    read: (c) => c.whatsapp?.mensaje,
  },
  {
    hint: 'ingresos anuales en pesos, por ejemplo 30.000.000; por defecto, el de tu categoría',
    key: 'monotributo.tope',
    read: (c) => (c.monotributo?.tope === undefined ? undefined : formatArgentineAmountInput(c.monotributo.tope)),
  },
  {
    choiceLabels: YES_NO_LABELS,
    choices: ['si', 'no'],
    key: 'monotributo.avisos',
    read: (c) => yesNoValue(c.monotributo?.avisos),
  },
];

export const CONFIG_FIELDS: readonly ConfigField[] = FIELD_DEFINITIONS.map((field) => ({
  ...field,
  label: CONFIG_LABELS[field.key],
}));

export function getConfigField(key: ConfigPublicKey): ConfigField {
  const field = CONFIG_FIELDS.find((candidate) => candidate.key === key);

  if (!field) {
    throw new Error(`Campo de config desconocido: ${key}`);
  }

  return field;
}

/** `pdfCuenta` con las cuentas de la config para elegir: ahí no se escribe un CBU. Los demás campos quedan como están. */
export function withSavedAccounts(field: ConfigField, config: ArcliConfig): ConfigField {
  if (field.key !== 'pdfCuenta') {
    return field;
  }

  const { accounts, predeterminada } = listBankAccounts(config);
  const options: ReadonlyArray<readonly [value: string, label: string]> = [
    [PDF_ACCOUNT_NONE, 'No, sin cuenta'],
    ...(predeterminada ? [[PDF_ACCOUNT_DEFAULT, `La predeterminada (ahora, ${predeterminada.nombre})`] as const] : []),
    ...accounts.map((account) => [pdfAccountRef(account), formatBankAccount(account)] as const),
  ];

  return {
    ...field,
    choiceLabels: Object.fromEntries(options),
    choices: options.map(([value]) => value),
    hint: 'Sale en facturas y notas de débito, para que te transfieran',
  };
}

/** El entorno en que va a emitir el asistente: el de `--produccion` o `--testing` de `arcli interactivo`, o el de la config. */
export function resolveActiveEnvironment(
  config: Pick<ArcliConfig, 'entornoPorDefecto'>,
  flags: { readonly produccion?: boolean; readonly testing?: boolean } = {},
): ArcliEnvironment {
  if (flags.produccion && !flags.testing) return 'produccion';
  if (flags.testing && !flags.produccion) return 'testing';

  return config.entornoPorDefecto;
}

/**
 * Lo minimo para emitir: sin esto el modo interactivo no puede crear la sesion con ARCA. El certificado es el del
 * entorno activo: quien emite solo en produccion no necesita el de testing.
 */
export function listMissingSetupKeys(
  config: ArcliConfig,
  environment: ArcliEnvironment = config.entornoPorDefecto,
): ConfigPublicKey[] {
  const required: readonly ConfigPublicKey[] = ['cuit', `cert.${environment}`, `key.${environment}`, 'puntoVenta'];

  return required.filter((key) => !getConfigField(key).read(config));
}
