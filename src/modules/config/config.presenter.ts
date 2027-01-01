import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { formatCuit } from '../../lib/identity/format-cuit';
import { deleteAtPath } from '../../lib/json/object-path';
import { formatArgentinePercentage, formatExchangeRate } from '../../lib/numbers/argentine-amount';
import { maskPath } from '../../lib/paths/mask-path';
import { DEFAULT_THEME } from '../../lib/themes/themes';
import { attentionNoticesPanel, checklistPanel, sheetPanel } from '../../ui/components';
import {
  bold,
  colorize,
  pathLink,
  renderKeyValueRows,
  renderKeyValueSections,
  resolveKeyValueLabelWidth,
  toneText,
  uiSymbol,
} from '../../ui/primitives';
import { conceptCode, conceptLabel, ivaConditionCode, ivaConditionLabel } from '../catalog/arca-codes';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { DEFAULT_EXCHANGE_RATE } from '../catalog/currency-defaults';
import { formatMoneyLabel } from '../catalog/labels';
import { SALE_CONDITION_LABELS, type SaleConditionKey } from '../catalog/sale-condition';
import { DEFAULT_IVA_RATE, FACTURA_A_LABELS } from '../catalog/voucher-values';
import { DEFAULT_EMAIL_PORT } from '../email/email-provider';
import { RECENT_VOUCHERS_LIMIT } from '../vouchers/voucher-history';

import {
  type BankAccount,
  formatBankAccount,
  formatSavedAccount,
  listBankAccounts,
  type PublicBankAccount,
  serializeBankAccounts,
} from './bank-accounts';
import type { ArcliConfig, McpConfirmation } from './config.schemas';
import {
  areBackupsEnabled,
  areMonotributoRemindersEnabled,
  CONFIG_DEFAULTS,
  DEFAULT_MCP_CONFIRMATION,
  formatEnvironmentLabel,
  isEquivalentCommandShown,
  isPadronLookupEnabled,
  isSaveClientOffered,
  resolveConfiguredRowsPerList,
} from './config.schemas';
import { CONFIG_LABELS, CONFIG_SECTIONS } from './config.sections';
import { CONFIG_DOCTOR_SECTIONS, type ConfigDoctorReport } from './config-doctor';
import type { ConfigPublicKey } from './config-key-table';
import { findDeprecatedConfigKey } from './config-keys';
import type { PendingConfigProblems } from './config-problems';
import { PDF_ACCOUNT_NONE } from './pdf-account';

/** El `--json` de `arcli config`. */
export interface PublicConfigSnapshot {
  readonly alicuota?: ArcliConfig['alicuotaPorDefecto'];
  readonly aliasCbu?: string;
  /** Siempre con el valor resuelto: sin nada guardado, `comandoEquivalente` y `ofrecerGuardarCliente` son true. */
  readonly asistente: {
    readonly comandoEquivalente: boolean;
    readonly ofrecerGuardarCliente: boolean;
  };
  /** Deprecada hasta la 3.0.0: el mismo valor que `filasPorLista`, para quien ya la leia. */
  readonly comprobantesPorLista?: number;
  readonly cbu?: string;
  readonly cert: {
    readonly produccion?: string;
    readonly testing?: string;
  };
  readonly concepto?: ArcliConfig['conceptoPorDefecto'];
  readonly condicionVenta?: string;
  readonly copias: boolean;
  readonly cotizacion?: number;
  readonly cuit?: string;
  /** Solo si hay alguna cuenta bancaria (`serializeBankAccounts`). */
  readonly cuentas?: readonly PublicBankAccount[];
  /** Solo si la respuesta trae una clave deprecada (`comprobantesPorLista`). */
  readonly deprecado?: readonly string[];
  /** Solo si hay algo del email. `claveArchivo` es la ruta del archivo; la contraseña no sale nunca. */
  readonly email?: ArcliConfig['email'];
  readonly whatsapp?: ArcliConfig['whatsapp'];
  readonly emisor: ArcliConfig['emisor'];
  readonly emitir: boolean;
  readonly entorno: 'produccion' | 'testing';
  readonly exportacion: {
    readonly actividad?: number;
    readonly cert: {
      readonly produccion?: string;
      readonly testing?: string;
    };
    readonly key: {
      readonly produccion?: string;
      readonly testing?: string;
    };
  };
  readonly filasPorLista?: number;
  readonly ivaReceptor?: ArcliConfig['ivaReceptorPorDefecto'];
  readonly json: boolean;
  readonly key: {
    readonly produccion?: string;
    readonly testing?: string;
  };
  /** Solo si hay `mcp.confirmacion`. */
  readonly mcp?: { readonly confirmacion: McpConfirmation };
  readonly moneda?: string;
  /** Solo si hay algo del monotributo guardado. */
  readonly monotributo?: {
    readonly avisos?: boolean;
    readonly tope?: number;
  };
  readonly pdf: NonNullable<ArcliConfig['pdf']>;
  readonly pdfCarpeta: string;
  /** Solo si hay `pdfCuenta` guardada. */
  readonly pdfCuenta?: string;
  readonly pdfNavegador?: string;
  readonly puntoVenta?: number;
  /** Solo si hay `tema` guardado. */
  readonly tema?: string;
  readonly bruto: boolean;
  readonly ticketPath: string;
  readonly verificarFce?: boolean;
  readonly consultarPadron: boolean;
}

export interface ConfigPathSnapshot {
  /** Donde `arcli certificado` guarda claves y certificados; solo se muestra en el texto. */
  readonly certificatesFolder?: string;
  readonly pdfFolder: string;
  readonly ticketPath: string;
}

function publicEmail(email: ArcliConfig['email']): ArcliConfig['email'] {
  return email && Object.values(email).some((value) => value !== undefined)
    ? { ...email, claveArchivo: email.claveArchivo && maskPath(email.claveArchivo) }
    : undefined;
}

function publicMonotributo(monotributo: ArcliConfig['monotributo']): PublicConfigSnapshot['monotributo'] {
  return monotributo && Object.values(monotributo).some((value) => value !== undefined) ? monotributo : undefined;
}

function toPublicSnapshot(config: ArcliConfig, paths: ConfigPathSnapshot): PublicConfigSnapshot {
  const dedicated = config.exportacion;
  const rowsPerList = resolveConfiguredRowsPerList(config);

  return {
    alicuota: config.alicuotaPorDefecto,
    aliasCbu: config.aliasCbu,
    asistente: {
      comandoEquivalente: isEquivalentCommandShown(config),
      ofrecerGuardarCliente: isSaveClientOffered(config),
    },
    comprobantesPorLista: rowsPerList,
    cbu: config.cbu,
    cert: {
      produccion: config.cert.produccion ? maskPath(config.cert.produccion) : undefined,
      testing: config.cert.testing ? maskPath(config.cert.testing) : undefined,
    },
    concepto: config.conceptoPorDefecto,
    condicionVenta: config.condicionVenta,
    copias: areBackupsEnabled(config),
    cotizacion: config.cotizacionPorDefecto,
    cuit: config.cuit,
    cuentas: serializeBankAccounts(config),
    email: publicEmail(config.email),
    whatsapp: config.whatsapp?.mensaje === undefined ? undefined : { mensaje: config.whatsapp.mensaje },
    emisor: { ...config.emisor, logo: config.emisor.logo ? maskPath(config.emisor.logo) : undefined },
    emitir: config.output.emitirPorDefecto,
    entorno: config.entornoPorDefecto,
    exportacion: {
      actividad: dedicated?.actividad,
      cert: {
        produccion: dedicated?.cert.produccion ? maskPath(dedicated.cert.produccion) : undefined,
        testing: dedicated?.cert.testing ? maskPath(dedicated.cert.testing) : undefined,
      },
      key: {
        produccion: dedicated?.key.produccion ? maskPath(dedicated.key.produccion) : undefined,
        testing: dedicated?.key.testing ? maskPath(dedicated.key.testing) : undefined,
      },
    },
    filasPorLista: rowsPerList,
    ivaReceptor: config.ivaReceptorPorDefecto,
    json: config.output.jsonPorDefecto,
    key: {
      produccion: config.key.produccion ? maskPath(config.key.produccion) : undefined,
      testing: config.key.testing ? maskPath(config.key.testing) : undefined,
    },
    mcp: config.mcp?.confirmacion && { confirmacion: config.mcp.confirmacion },
    moneda: config.monedaPorDefecto,
    monotributo: publicMonotributo(config.monotributo),
    pdf: config.pdf ?? 'preguntar',
    pdfCarpeta: maskPath(paths.pdfFolder),
    pdfCuenta: config.pdfCuenta,
    pdfNavegador: config.pdfNavegador ? maskPath(config.pdfNavegador) : undefined,
    puntoVenta: config.puntoVentaPorDefecto,
    bruto: config.output.brutoPorDefecto,
    tema: config.tema,
    ticketPath: maskPath(paths.ticketPath),
    verificarFce: config.verificarFce,
    consultarPadron: isPadronLookupEnabled(config),
    deprecado: rowsPerList === undefined ? undefined : [ROWS_PER_LIST_JSON_DEPRECATION],
  };
}

export function serializeConfig(
  config: ArcliConfig,
  paths: ConfigPathSnapshot,
  pending?: PendingConfigProblems,
  warnings: readonly string[] = [],
) {
  const snapshot = toPublicSnapshot(config, paths);

  if (!pending) {
    return warnings.length > 0 ? { ...snapshot, avisos: warnings } : snapshot;
  }

  const visible = structuredClone(snapshot) as unknown as Record<string, unknown>;

  for (const key of pending.keys) {
    deleteAtPath(visible, key);
  }

  // El aviso nombra las dos: sin una en la respuesta, no tiene a que mandar.
  if (pending.keys.some((key) => key === 'comprobantesPorLista' || key === 'filasPorLista')) {
    delete visible.deprecado;
  }

  return { ...visible, avisos: [...warnings, ...pending.warnings] };
}

/** Lo que hizo de mas y lo que sigue mal despues de `config establecer` o `config eliminar`, para stderr. */
export function formatConfigChangeWarnings(
  pending: PendingConfigProblems | undefined,
  warnings: readonly string[] = [],
): string | undefined {
  const all = [...warnings, ...(pending?.warnings ?? [])];

  return all.length > 0 ? attentionNoticesPanel('Avisos', all) : undefined;
}

/** Una parte de lo que guarda `key`: `cbu` y `aliasCbu`, de `cuenta`. */
function isPartOf(name: string, key: ConfigPublicKey): boolean {
  const deprecated = findDeprecatedConfigKey(name);

  return deprecated?.storedAs !== undefined && deprecated.replacement === key;
}

function isPending(key: ConfigPublicKey, config: ArcliConfig, pending: PendingConfigProblems | undefined): boolean {
  return (
    pending?.keys.some(
      (name) =>
        key === name ||
        key.startsWith(`${name}.`) ||
        isPartOf(name, key) ||
        (name === 'cuentas' && key === 'cuenta') ||
        (name === 'comprobantesPorLista' && key === 'filasPorLista' && config.filasPorLista === undefined),
    ) ?? false
  );
}

/** `{ "ruta": "..." }`, como `ruta` en el JSON de `pdf desinstalar`. */
export function serializeConfigPath(configPath: string) {
  return { ruta: configPath };
}

const ROWS_PER_LIST_JSON_DEPRECATION =
  '`comprobantesPorLista` se saca en la 3.0.0: usá `filasPorLista`, que trae el mismo valor.';

const NOT_SET = 'sin configurar';
const INVALID = 'dato inválido';
const BY_DEFAULT = '(por defecto)';

/** Lo guardado, como se muestra; `undefined` si no hay nada guardado. */
type SavedConfigText = (config: PublicConfigSnapshot, raw: ArcliConfig) => number | string | undefined;

const yesNo = (value: boolean): string => (value ? 'sí' : 'no');
const optionalYesNo = (value: boolean | undefined): string | undefined =>
  value === undefined ? undefined : yesNo(value);
const ivaCondition = (value: ArcliConfig['ivaReceptorPorDefecto']): string | undefined =>
  value && ivaConditionLabel(ivaConditionCode(value));
const saleCondition = (value: string | undefined): string | undefined =>
  value && (Object.hasOwn(SALE_CONDITION_LABELS, value) ? SALE_CONDITION_LABELS[value as SaleConditionKey] : value);

/** Como se muestra cada dato guardado, en `arcli config` y en "Modificar configuración" del asistente. */
const SAVED_TEXTS: Record<ConfigPublicKey, SavedConfigText> = {
  alicuota: (c) => c.alicuota && formatArgentinePercentage(c.alicuota),
  // El snapshot trae el valor resuelto: si está guardado lo dice la config.
  'asistente.comandoEquivalente': (_c, raw) => optionalYesNo(raw.asistente?.comandoEquivalente),
  'asistente.ofrecerGuardarCliente': (_c, raw) => optionalYesNo(raw.asistente?.ofrecerGuardarCliente),
  bruto: (c) => yesNo(c.bruto),
  'cert.produccion': (c) => c.cert.produccion,
  'cert.testing': (c) => c.cert.testing,
  concepto: (c) => c.concepto && conceptLabel(conceptCode(c.concepto)),
  condicionVenta: (c) => saleCondition(c.condicionVenta),
  // La config guarda el 1 al crearse, y al facturar es lo mismo que no tenerla (`billingVoucherDefaults`).
  cotizacion: (c) =>
    c.cotizacion === undefined || c.cotizacion === DEFAULT_EXCHANGE_RATE ? undefined : formatExchangeRate(c.cotizacion),
  cuenta: (c, raw) => savedAccountsText(c, raw),
  cuit: (c) => c.cuit && formatCuit(c.cuit),
  'email.asunto': (c) => c.email?.asunto,
  'email.claveArchivo': (c) => c.email?.claveArchivo,
  'email.copia': (c) => optionalYesNo(c.email?.copia),
  'email.cuerpo': (c) => c.email?.cuerpo,
  'email.puerto': (c) => c.email?.puerto,
  'email.remitente': (c) => c.email?.remitente,
  'email.servidor': (c) => c.email?.servidor,
  'email.usuario': (c) => c.email?.usuario,
  'emisor.condicionIva': (c) => ivaCondition(c.emisor.condicionIva),
  'emisor.domicilio': (c) => c.emisor.domicilio,
  'emisor.facturaA': (c) => c.emisor.facturaA && FACTURA_A_LABELS[c.emisor.facturaA],
  'emisor.iibb': (c) => c.emisor.iibb,
  'emisor.inicioActividades': (c) =>
    c.emisor.inicioActividades && formatArcaDateAsArgentineDate(c.emisor.inicioActividades),
  'emisor.logo': (c) => c.emisor.logo,
  'emisor.razonSocial': (c) => c.emisor.razonSocial,
  emitir: (c) => yesNo(c.emitir),
  entorno: (c) => formatEnvironmentLabel(c.entorno),
  'exportacion.actividad': (c) => c.exportacion.actividad,
  'exportacion.cert.produccion': (c) => c.exportacion.cert.produccion,
  'exportacion.cert.testing': (c) => c.exportacion.cert.testing,
  'exportacion.key.produccion': (c) => c.exportacion.key.produccion,
  'exportacion.key.testing': (c) => c.exportacion.key.testing,
  filasPorLista: (c) => c.filasPorLista,
  ivaReceptor: (c) => ivaCondition(c.ivaReceptor),
  json: (c) => yesNo(c.json),
  'key.produccion': (c) => c.key.produccion,
  'key.testing': (c) => c.key.testing,
  'mcp.confirmacion': (c) => c.mcp?.confirmacion,
  moneda: (c) => c.moneda,
  'monotributo.avisos': (c) => optionalYesNo(c.monotributo?.avisos),
  'monotributo.tope': (c) => c.monotributo?.tope && formatMoneyLabel(c.monotributo.tope),
  // El snapshot trae el valor por defecto en su lugar: si está guardado lo dice la config.
  pdf: (_c, raw) => raw.pdf,
  pdfCarpeta: (c, raw) => (raw.pdfCarpeta ? c.pdfCarpeta : undefined),
  pdfCuenta: (c) => c.pdfCuenta,
  pdfNavegador: (c) => c.pdfNavegador,
  puntoVenta: (c) => c.puntoVenta,
  tema: (c) => c.tema,
  ticketPath: (c, raw) => (raw.ticketPath ? c.ticketPath : undefined),
  'whatsapp.mensaje': (c) => c.whatsapp?.mensaje,
  verificarFce: (c) => optionalYesNo(c.verificarFce),
  consultarPadron: (_c, raw) => optionalYesNo(raw.consultarPadron),
  copias: (_c, raw) => optionalYesNo(raw.copias),
};

interface ConfigDefault {
  /** Con "(por defecto)" al lado. Sin marca, el texto ya dice que no hay uno fijo: "automático", "según la letra". */
  readonly marked: boolean;
  /** Las carpetas son las de `paths`, que sin una guardada son las por defecto. */
  readonly text: (paths: ConfigPathSnapshot) => string;
}

const marked = (text: (paths: ConfigPathSnapshot) => string): ConfigDefault => ({ marked: true, text });
const unmarked = (text: string): ConfigDefault => ({ marked: false, text: () => text });

/** Lo que vale un dato sin nada guardado. Un dato que no está acá queda "sin configurar". */
const DEFAULT_TEXTS: Partial<Record<ConfigPublicKey, ConfigDefault>> = {
  alicuota: marked(() => formatArgentinePercentage(DEFAULT_IVA_RATE)),
  'asistente.comandoEquivalente': marked(() => yesNo(isEquivalentCommandShown({}))),
  'asistente.ofrecerGuardarCliente': marked(() => yesNo(isSaveClientOffered({}))),
  consultarPadron: marked(() => yesNo(isPadronLookupEnabled({}))),
  copias: marked(() => yesNo(areBackupsEnabled({}))),
  cotizacion: marked(() => 'la oficial de ARCA'),
  'email.asunto': marked(() => 'el de ARCLI'),
  'email.copia': marked(() => yesNo(false)),
  'email.cuerpo': marked(() => 'el de ARCLI'),
  'whatsapp.mensaje': marked(() => 'el de ARCLI'),
  'email.puerto': marked(() => String(DEFAULT_EMAIL_PORT)),
  'email.remitente': unmarked('el usuario'),
  'emisor.condicionIva': unmarked('según la letra'),
  'emisor.facturaA': marked(() => FACTURA_A_LABELS.comun),
  entorno: marked(() => formatEnvironmentLabel('testing')),
  filasPorLista: marked(() => String(RECENT_VOUCHERS_LIMIT)),
  'mcp.confirmacion': marked(() => DEFAULT_MCP_CONFIRMATION),
  moneda: marked(() => ARCA_LOCAL_CURRENCY_CODE),
  'monotributo.avisos': marked(() => yesNo(areMonotributoRemindersEnabled({}))),
  'monotributo.tope': unmarked('el de tu categoría'),
  pdf: marked(() => 'preguntar'),
  pdfCarpeta: marked((paths) => maskPath(paths.pdfFolder)),
  pdfCuenta: marked(() => PDF_ACCOUNT_NONE),
  pdfNavegador: unmarked('no se usa'),
  tema: marked(() => DEFAULT_THEME),
  ticketPath: marked((paths) => maskPath(paths.ticketPath)),
  verificarFce: marked(() => yesNo(false)),
};

interface ConfigValueText {
  readonly byDefault: boolean;
  /** El dato sin "(por defecto)", que va aparte: en `arcli config` las rutas son links. */
  readonly text: string;
}

function configValueText(
  key: ConfigPublicKey,
  snapshot: PublicConfigSnapshot,
  config: ArcliConfig,
  paths: ConfigPathSnapshot,
): ConfigValueText {
  const saved = SAVED_TEXTS[key](snapshot, config);

  if (saved !== undefined && saved !== '') {
    return { byDefault: false, text: String(saved) };
  }

  const fallback = DEFAULT_TEXTS[key];

  return fallback ? { byDefault: fallback.marked, text: fallback.text(paths) } : { byDefault: false, text: NOT_SET };
}

const withDefaultMark = (text: string, byDefault: boolean): string => (byDefault ? `${text} ${BY_DEFAULT}` : text);

/**
 * Como se muestra un dato: lo guardado o, sin nada guardado, el valor por defecto con "(por defecto)" o "sin
 * configurar". Es el mismo texto en `arcli config` y en "Modificar configuración" del asistente.
 */
export function formatConfigValue(key: ConfigPublicKey, config: ArcliConfig, paths: ConfigPathSnapshot): string {
  const { byDefault, text } = configValueText(key, toPublicSnapshot(config, paths), config, paths);

  return withDefaultMark(text, byDefault);
}

/** Las que el `--json` no alcanza para mostrar: no dice si están guardadas o son el valor por defecto. */
type NotSerializedKey = 'consultarPadron' | 'copias' | 'cuenta' | 'pdfCarpeta' | 'ticketPath';

/**
 * Un dato como lo muestra `formatConfigValue`, desde el `--json` de `arcli config` (`arcli mcp`, que no abre la config).
 * El `--json` trae ya resuelto lo que tiene un valor por defecto (`pdf`, `asistente`): sale sin "(por defecto)".
 */
export function formatSerializedConfigValue(
  key: Exclude<ConfigPublicKey, NotSerializedKey>,
  snapshot: PublicConfigSnapshot,
): string {
  const { asistente, pdf, pdfCarpeta: pdfFolder, ticketPath } = snapshot;
  const saved: ArcliConfig = { ...CONFIG_DEFAULTS, asistente, pdf };
  const { byDefault, text } = configValueText(key, snapshot, saved, { pdfFolder, ticketPath });

  return withDefaultMark(text, byDefault);
}

/**
 * El valor por defecto de un dato como se muestra ("21%", "automático"), o `undefined` si no tiene uno y sin nada
 * guardado queda sin configurar. Las carpetas salen de `paths`: con una guardada, `paths` trae esa.
 */
export function configDefaultText(key: ConfigPublicKey, paths: ConfigPathSnapshot): string | undefined {
  return DEFAULT_TEXTS[key]?.text(paths);
}

/** La ruta completa de cada clave que es una ruta, para el link de `arcli config`. */
const CONFIG_PATHS: Partial<
  Record<ConfigPublicKey, (config: ArcliConfig, paths: ConfigPathSnapshot) => string | undefined>
> = {
  'cert.produccion': (c) => c.cert.produccion,
  'cert.testing': (c) => c.cert.testing,
  'email.claveArchivo': (c) => c.email?.claveArchivo,
  'emisor.logo': (c) => c.emisor.logo,
  'exportacion.cert.produccion': (c) => c.exportacion?.cert.produccion,
  'exportacion.cert.testing': (c) => c.exportacion?.cert.testing,
  'exportacion.key.produccion': (c) => c.exportacion?.key.produccion,
  'exportacion.key.testing': (c) => c.exportacion?.key.testing,
  'key.produccion': (c) => c.key.produccion,
  'key.testing': (c) => c.key.testing,
  pdfCarpeta: (_c, paths) => paths.pdfFolder,
  pdfNavegador: (c) => c.pdfNavegador,
  ticketPath: (_c, paths) => paths.ticketPath,
};

const DEFAULT_MARK = 'predeterminada';

/**
 * Una cuenta como fila de una lista, la misma en `arcli config` y en "Cuentas bancarias" del asistente: `galicia: 0070…
 * (alias)`, con "• predeterminada" si lo es.
 */
export function formatBankAccountLine(account: BankAccount, isDefault: boolean): string {
  return isDefault
    ? `${formatBankAccount(account)} ${uiSymbol('bullet')} ${bold(DEFAULT_MARK)}`
    : formatBankAccount(account);
}

/**
 * La ficha de una cuenta guardada (la pantalla de "Cuentas bancarias" del asistente): CBU, alias y si es la
 * predeterminada, con el nombre de título. Como la ficha de un cliente, sin pie `GUARDADO`: lo que cambia se avisa en
 * un `noticePanel`.
 */
export function formatBankAccountSheet(account: BankAccount, isDefault: boolean): string {
  return sheetPanel(
    account.nombre,
    renderKeyValueSections(
      [
        [
          ['CBU', account.cbu],
          ['Alias', account.alias ?? colorize('sin alias', 'muted')],
          ['Predeterminada', isDefault ? 'Sí, va en las FCE si no elegís otra' : 'No'],
        ],
      ],
      { preset: 'standard' },
    ),
  );
}

/**
 * Una cuenta como opción de "¿En qué cuenta te pagan?" al emitir una FCE: `galicia — 0170… (alias) · predeterminada`.
 * El valor de "Cuenta bancaria" en "¿Qué datos cambiamos?" es `formatBankAccountLine`, sin otro `—`.
 */
export function formatBankAccountOption(account: BankAccount, isDefault: boolean): string {
  const alias = account.alias ? ` (${account.alias})` : '';
  const mark = isDefault ? ` ${uiSymbol('separator')} ${DEFAULT_MARK}` : '';

  return `${account.nombre} ${uiSymbol('dash')} ${account.cbu}${alias}${mark}`;
}

/**
 * El valor de `cuenta` en una sola línea (la fila de "Modificar configuración"; en `arcli config`, con una cuenta o
 * ninguna): la predeterminada como en la 2.7, cuántas más hay y, sin predeterminada, que falta elegirla.
 */
function savedAccountsText(snapshot: PublicConfigSnapshot, config: ArcliConfig): string | undefined {
  const { accounts, predeterminada } = listBankAccounts(config);
  const others = accounts.length - (predeterminada ? 1 : 0);

  if (!predeterminada) {
    return others === 0
      ? formatSavedAccount(snapshot)
      : `${others === 1 ? '1 cuenta guardada' : `${others} cuentas guardadas`}, sin predeterminada`;
  }

  const text = formatSavedAccount(snapshot);

  return others === 0 ? text : `${text} y ${others === 1 ? '1 cuenta más' : `${others} cuentas más`}`;
}

/**
 * Con dos cuentas o más, una fila por cuenta (`galicia: 0070… (alias) • predeterminada`), bajo la misma etiqueta. Con
 * una o ninguna, la fila de siempre (`0070… (alias)`), como en la 2.7.
 */
function bankAccountRows(
  config: ArcliConfig,
  row: readonly [string, string],
): ReadonlyArray<readonly [string, string]> {
  const { accounts, predeterminada } = listBankAccounts(config);

  if (accounts.length < 2) {
    return [row];
  }

  return accounts.map(
    (account, index) =>
      [index === 0 ? 'Cuentas bancarias' : '', formatBankAccountLine(account, account === predeterminada)] as const,
  );
}

/** Lo que acompaña a la config en texto. */
export interface ConfigSheetOptions {
  /** Lo que no se pudo leer: se marca en su fila en vez de mostrar el default. */
  readonly pending?: PendingConfigProblems;
  /** Se acaba de guardar (`establecer`, `eliminar`, `agregar cuenta`): la ficha lleva el pie `GUARDADO`. */
  readonly saved?: boolean;
}

/**
 * La configuracion por secciones, en el mismo orden que "Modificar configuracion" del modo interactivo.
 * El peso esta en los valores: titulos en celeste, etiquetas y datos sin cargar atenuados.
 */
export function formatConfigAsText(
  config: ArcliConfig,
  paths: ConfigPathSnapshot,
  { pending, saved = false }: ConfigSheetOptions = {},
): string {
  const safeConfig = toPublicSnapshot(config, paths);
  const sections = CONFIG_SECTIONS.map((section) => ({
    id: section.id,
    label: section.label,
    rows: section.keys
      .map((key) => {
        // Lo que se leyo no es lo guardado: con un default en su lugar, un `entorno` roto se leeria como testing.
        if (isPending(key, config, pending)) {
          return [CONFIG_LABELS[key], colorize(INVALID, 'warning')] as const;
        }

        const { byDefault, text } = configValueText(key, safeConfig, config, paths);
        const path = CONFIG_PATHS[key]?.(config, paths);

        // Las rutas se abren con un clic; el texto es el mismo que sin link.
        return [CONFIG_LABELS[key], withDefaultMark(path ? pathLink(path, text) : text, byDefault)] as const;
      })
      .flatMap((row) =>
        row[0] === CONFIG_LABELS.cuenta && !isPending('cuenta', config, pending) ? bankAccountRows(config, row) : [row],
      ),
  }));
  // La carpeta de `arcli certificado` no es una clave de config: va al final de Certificados, como la de tickets.
  if (paths.certificatesFolder) {
    sections
      .find((section) => section.id === 'certificados')
      ?.rows.push(['Carpeta de certificados', pathLink(paths.certificatesFolder)] as const);
  }

  // Un solo ancho de etiqueta para todas las secciones, asi los valores quedan en la misma columna.
  const labelWidth = resolveKeyValueLabelWidth(
    'standard',
    sections.flatMap((section) => section.rows),
  );
  const lines = sections.flatMap((section, index) => [
    ...(index > 0 ? [''] : []),
    colorize(section.label, 'info'),
    // Los datos van corridos bajo el titulo, asi la seccion se lee aun sin color (NO_COLOR, pipes).
    ...renderKeyValueRows(
      section.rows.map(([label, value]) => [label, value === NOT_SET ? colorize(value, 'muted') : value] as const),
      { indent: 2, labelWidth },
    ),
  ]);

  return sheetPanel('Configuración', lines, saved ? { footer: 'GUARDADO', footerTone: 'success' } : undefined);
}

export function serializeConfigDoctor(report: ConfigDoctorReport) {
  return {
    chequeos: report.checks.map((check) => ({
      categoria: check.category,
      detalle: check.detail,
      etiqueta: check.label,
    })),
    ok: report.ok,
  };
}

function doctorIcon(category: ConfigDoctorReport['checks'][number]['category']): string {
  return { error: 'x', ok: uiSymbol('check'), warning: '!' }[category];
}

const DOCTOR_TONES = { error: 'danger', ok: 'success', warning: 'warning' } as const;

/** Sin el punto final, con el dato del chequeo (el ultimo que aparece) en negrita. */
function formatDoctorDetail(check: ConfigDoctorReport['checks'][number]): string {
  const detail = check.detail.replace(/\.$/, '');
  const index = check.value ? detail.lastIndexOf(check.value) : -1;

  if (!check.value || index < 0) {
    return detail;
  }

  return `${detail.slice(0, index)}${bold(check.value)}${detail.slice(index + check.value.length)}`;
}

/** Un chequeo que repite a otro no suma una fila: el repetido toma su categoria y su detalle. */
function mergeRepeatedChecks(checks: ConfigDoctorReport['checks']): ConfigDoctorReport['checks'] {
  return checks
    .filter((check) => !check.repeats)
    .map((check) => {
      const repeat = checks.find((other) => other.repeats === check.label);

      return repeat ? { ...check, category: repeat.category, detail: repeat.detail } : check;
    });
}

/** Por seccion, en el orden de `CONFIG_DOCTOR_SECTIONS`: un titulo y un item por chequeo. Lo que falla, en color. */
export function formatConfigDoctorAsText(report: ConfigDoctorReport): string {
  const visibleChecks = mergeRepeatedChecks(report.checks);
  const sections = CONFIG_DOCTOR_SECTIONS.map(([section, title]) => ({
    checks: visibleChecks.filter((check) => check.section === section),
    title,
  })).filter(({ checks }) => checks.length > 0);
  const lines = sections.flatMap(({ checks, title }, index) => [
    ...(index > 0 ? [''] : []),
    colorize(title, 'info'),
    ...checks.map((check) => {
      const tone = DOCTOR_TONES[check.category];
      const detail = formatDoctorDetail(check);

      // Dos espacios despues del icono: una linea larga sigue alineada al texto, no al icono.
      return `  ${toneText(doctorIcon(check.category), tone)}  ${check.category === 'ok' ? detail : colorize(detail, tone)}`;
    }),
  ]);
  const tone = report.ok ? 'success' : report.checks.some((check) => check.category === 'error') ? 'danger' : 'warning';
  const footer = report.ok
    ? 'Configuración lista para usar ARCLI'
    : report.checks.some((check) => check.category === 'error')
      ? 'Hay puntos críticos por corregir antes de emitir'
      : 'Revisá las recomendaciones antes de emitir en serio';

  return checklistPanel('Revisión de configuración', lines, { footer, tone });
}
