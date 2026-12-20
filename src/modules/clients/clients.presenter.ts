import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatCuit } from '../../lib/identity/format-cuit';
import { formatArgentinePercentage } from '../../lib/numbers/argentine-amount';
import { centsInPesos } from '../../lib/numbers/pesos';
import { findSearchMatches } from '../../lib/text/search';
import { titleCaseName, upperFirst } from '../../lib/text/title-case';
import { attentionPanel, listingPanel, noticePanel, sheetPanel, withLegend } from '../../ui/components';
import {
  bold,
  colorize,
  type KeyValueRow,
  type KeyValueSection,
  padEndVisible,
  panelContentWidth,
  renderKeyValueSections,
  uiSymbol,
  visibleWidth,
} from '../../ui/primitives';
import {
  conceptCode,
  conceptLabel,
  documentTypeFromCode,
  documentTypeLabel,
  ivaConditionFromCode,
  ivaConditionLabel,
} from '../billing/arca-codes';
import { formatCurrencyLabel, formatMoneyLabel } from '../billing/billing.labels';
import type { BillingConcept } from '../billing/billing.schemas';
import { ARCA_LOCAL_CURRENCY_CODE } from '../billing/currency-codes';
import { formatSaleCondition } from '../billing/sale-condition';
import { getVoucherKindByArcaType } from '../billing/voucher-kind-map';
import { type BankAccount, findBankAccount } from '../config/bank-accounts';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';
import { getExportVoucherKindByArcaType } from '../export/export.kinds';
import { EXPORT_LANGUAGES, EXPORT_TYPES } from '../export/export.types';
import { formatVoucherTableLines } from '../vouchers/voucher-list.presenter';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { fromCents } from '../vouchers/voucher-record.values';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

import { clientCountryName } from './client-country';
import {
  type BillingHabitual,
  billingHabitualOf,
  type ExportHabitual,
  exportHabitualOf,
  HABITUAL_KEYS,
  type HabitualKey,
} from './client-habitual';
import { clientDisplayName, formatClientDocument, formatClientDocumentNumber } from './client-rules';
import type { ClientData, StoredClient } from './client-store';

/**
 * Cómo se ven los clientes guardados (CLIENTES-1 PR 2): el `Cliente` del `--json` y los textos de `arcli clientes`,
 * `clientes ver`, `agregar`, `editar` y `eliminar`. Devuelve datos y texto, sin saber quién lo llama.
 */

/** El documento en el `--json`: `cuit`, `cuil` o `dni`. */
type ClientDocumentKind = 'cuil' | 'cuit' | 'dni';

/**
 * Un comprobante de `ultimosComprobantes` en `clientes ver --json`.
 *
 * @internal Exportado para los tests.
 */
export interface SerializedClientVoucher {
  readonly cae: string;
  /** `Factura C`. */
  readonly comprobante: string;
  /** `YYYY-MM-DD`. */
  readonly fecha: string;
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipoArca: number;
  /** En pesos; en otra moneda, con la cotización guardada (sin ella, `null`). */
  readonly total: number | null;
}

/** Lo que `clientes ver` muestra además del cliente: sus últimos comprobantes de esta computadora, en ese entorno. */
interface ClientVouchersView {
  readonly environment: ArcliEnvironment;
  readonly vouchers: readonly StoredVoucherRecord[];
}

/** Lo vacío en `null`: el `Cliente` tiene forma fija. */
const orNull = <T>(value: T | undefined): T | null => value ?? null;

function documentKindOf(client: StoredClient): ClientDocumentKind | undefined {
  const kind = client.tipoDocumento === undefined ? undefined : documentTypeFromCode(client.tipoDocumento);

  return kind === 'cuit' || kind === 'cuil' || kind === 'dni' ? kind : undefined;
}

/** Una familia de los valores habituales: sus claves de `--cargar`, o `null` sin ninguna. */
const habitualOrNull = (values: BillingHabitual | ExportHabitual) =>
  Object.keys(values).length === 0 ? null : { ...values };

/**
 * El `Cliente` del `--json`: todas las claves siempre, lo vacío en `null` y los emails en `[]`. `valoresHabituales`
 * tiene siempre `abc` y `e`, cada una con las claves de `--cargar` de su familia o en `null`.
 *
 * @internal Exportado para los tests.
 */
export function serializeClient(client: StoredClient) {
  const kind = documentKindOf(client);

  return {
    actualizadoEl: client.updatedAt,
    alias: orNull(client.alias),
    condicionIva: orNull(ivaConditionFromCode(client.condicionIva)),
    contacto: orNull(client.contacto),
    creadoEl: client.createdAt,
    documento: kind && client.numeroDocumento ? { numero: client.numeroDocumento, tipo: kind } : null,
    domicilio: orNull(client.domicilio),
    emails: [...(client.emails ?? [])],
    exterior:
      client.pais === undefined
        ? null
        : {
            cuitPais: orNull(client.cuitPais),
            idImpositivo: orNull(client.idImpositivo),
            pais: client.pais,
            // Como lo informa ARCA; `null` si se cargó por código sin consultar la tabla.
            paisNombre: orNull(clientCountryName(client)),
          },
    id: client.id,
    nombre: orNull(client.nombre),
    nombreFantasia: orNull(client.nombreFantasia),
    notas: orNull(client.notas),
    padronConsultadoEl: orNull(client.padronConsultadoEl),
    telefono: orNull(client.telefono),
    ultimoUsoEl: orNull(client.lastUsedAt),
    valoresHabituales: { abc: habitualOrNull(billingHabitualOf(client)), e: habitualOrNull(exportHabitualOf(client)) },
  };
}

/** `arcli clientes --json`: en el orden recibido (el store ya ordena). */
export function serializeClientList(clients: readonly StoredClient[]) {
  return { clientes: clients.map(serializeClient) };
}

/** El total en pesos: en otra moneda, por la cotización guardada; sin ella no se sabe. */
function totalInPesos(record: StoredVoucherRecord): number | null {
  if (record.moneda === undefined || record.moneda === ARCA_LOCAL_CURRENCY_CODE) {
    return fromCents(record.totalCentavos);
  }

  if (record.cotizacion === undefined) {
    return null;
  }

  return fromCents(centsInPesos(record.totalCentavos, record.cotizacion));
}

/** `Factura C`, `Factura de exportación E`; un tipo que ARCLI no emite, con su código. */
export function clientVoucherName(tipo: number): string {
  return (
    getVoucherKindByArcaType(tipo)?.displayName ??
    getExportVoucherKindByArcaType(tipo)?.displayName ??
    `Comprobante tipo ${tipo}`
  );
}

/** @internal Exportado para los tests. */
export function serializeClientVoucher(record: StoredVoucherRecord): SerializedClientVoucher {
  return {
    cae: record.cae,
    comprobante: clientVoucherName(record.tipo),
    fecha: record.fecha,
    numero: record.numero,
    puntoVenta: record.puntoVenta,
    tipoArca: record.tipo,
    total: totalInPesos(record),
  };
}

/** `clientes ver --json`: el `Cliente`, `ultimosComprobantes` y `avisos` siempre (la base de comprobantes que falló). */
export function serializeClientDetail(
  client: StoredClient,
  vouchers: readonly StoredVoucherRecord[],
  warnings: readonly string[] = [],
) {
  return {
    ...serializeClient(client),
    avisos: [...warnings],
    ultimosComprobantes: vouchers.map(serializeClientVoucher),
  };
}

/** `agregar` y `editar --json`: el `Cliente` y `avisos`, siempre (vacío si no hay nada que avisar). */
export function serializeClientResult(result: { readonly client: StoredClient; readonly warnings: readonly string[] }) {
  return { ...serializeClient(result.client), avisos: [...result.warnings] };
}

/** `eliminar --json`: quién era, y `avisos` siempre (vacío si no hay nada que avisar). */
export function serializeRemovedClient(client: StoredClient, warnings: readonly string[] = []) {
  return {
    avisos: [...warnings],
    eliminado: { alias: orNull(client.alias), id: client.id, nombre: orNull(client.nombre) },
  };
}

/**
 * `Estados Unidos (212)`, con el nombre guardado de la tabla de ARCA. Cargado por código sin red no hay nombre: el
 * código solo, o con `fallback` (`212 (código de ARCA)` en la ficha).
 */
export function formatClientCountry(
  client: Pick<ClientData, 'extras' | 'pais'>,
  fallback: (code: number) => string,
): string | undefined {
  if (client.pais === undefined) {
    return undefined;
  }

  const name = clientCountryName(client);

  return name === undefined ? fallback(client.pais) : `${titleCaseName(name)} (${client.pais})`;
}

/**
 * `Exterior · Estados Unidos (212)`, o `Exterior · país 212` sin el nombre: la lista de clientes y "Agregar desde tus
 * comprobantes" del asistente.
 */
export function formatForeign(client: Pick<ClientData, 'extras' | 'pais'>): string | undefined {
  const country = formatClientCountry(client, (code) => `país ${code}`);

  return country === undefined ? undefined : `Exterior ${uiSymbol('separator')} ${country}`;
}

/** Lo que coincide con la búsqueda, en negrita (sin color, igual: el texto no cambia). */
function highlighted(text: string, filter: string | undefined): string {
  if (filter === undefined || text === '') {
    return text;
  }

  const matches = findSearchMatches(text, filter);
  let cursor = 0;
  let out = '';

  for (const { end, start } of matches) {
    out += `${text.slice(cursor, start)}${bold(text.slice(start, end))}`;
    cursor = end;
  }

  return `${out}${text.slice(cursor)}`;
}

function formatIvaCondition(client: StoredClient): string | undefined {
  return client.condicionIva === undefined ? undefined : ivaConditionLabel(client.condicionIva);
}

/** La razón social y, si tiene, el nombre de fantasía entre paréntesis. */
function listName(client: StoredClient): string {
  if (client.nombre && client.nombreFantasia) {
    return `${client.nombre} (${client.nombreFantasia})`;
  }

  return client.nombre ?? client.nombreFantasia ?? '';
}

const GAP = '  ';

/**
 * Las filas de la lista: alias, nombre y documento en la primera línea, y debajo la condición de IVA y el último uso,
 * con una línea en blanco entre clientes. Si la primera no entra en el panel, el documento baja a la segunda. Con
 * `filter`, lo que coincide va en negrita.
 */
function clientListLines(clients: readonly StoredClient[], filter?: string): string[] {
  const aliasWidth = Math.max(0, ...clients.map((client) => visibleWidth(client.alias ?? '')));
  const nameWidth = Math.max(0, ...clients.map((client) => visibleWidth(listName(client))));
  const indent = aliasWidth === 0 ? '' : ' '.repeat(aliasWidth) + GAP;

  return clients.flatMap((client, index) => {
    const identity = formatClientDocument(client) ?? formatForeign(client);
    const alias = aliasWidth === 0 ? '' : padEndVisible(highlighted(client.alias ?? '', filter), aliasWidth) + GAP;
    const name = highlighted(listName(client), filter);
    const shownIdentity = identity === undefined ? undefined : highlighted(identity, filter);
    const fits =
      identity === undefined ||
      visibleWidth(indent) + nameWidth + GAP.length + visibleWidth(identity) <= panelContentWidth('wide');
    const first = fits
      ? `${alias}${padEndVisible(name, nameWidth)}${shownIdentity ? `${GAP}${shownIdentity}` : ''}`
      : `${alias}${name}`;
    const second = [
      fits ? undefined : shownIdentity,
      formatIvaCondition(client),
      client.lastUsedAt ? `usado el ${formatArgentineDate(client.lastUsedAt)}` : undefined,
    ].filter((part) => part !== undefined);
    // La segunda línea empieza en mayúscula aunque falte la condición: `Usado el 15/11/2026`.
    const detail = upperFirst(second.join(` ${uiSymbol('separator')} `));

    return [...(index > 0 ? [''] : []), first.trimEnd(), ...(second.length > 0 ? [`${indent}${detail}`] : [])];
  });
}

const countOf = (count: number) => (count === 1 ? '1 cliente' : `${count} clientes`);

/**
 * `arcli clientes [texto]`: la lista, en el orden recibido, con cuántos en la leyenda. Sin ninguno, cómo agregar el
 * primero; con un filtro sin resultados, cuál no encontró.
 */
export function formatClientListAsText(clients: readonly StoredClient[], filter?: string): string {
  const searched = filter?.trim() ? filter.trim() : undefined;

  if (clients.length === 0) {
    return noticePanel(
      searched === undefined
        ? `Todavía no guardaste clientes. Agregá uno con \`arcli clientes agregar --cuit ${uiSymbol('ellipsis')}\`.`
        : `Ningún cliente guardado coincide con "${searched}". Mirá todos con \`arcli clientes\`.`,
      'muted',
    );
  }

  return listingPanel('Clientes', clientListLines(clients, searched), {
    legend: [searched === undefined ? countOf(clients.length) : `${countOf(clients.length)} con "${searched}"`],
  });
}

type ClientRow = KeyValueRow;

const hasValue = ([, value]: ClientRow) => value !== undefined && value !== null && value !== '';

/** `Inglés (2)`; un código que no es de los de `EXPORT_LANGUAGES`, solo. */
const formatLanguage = (code: number) =>
  EXPORT_LANGUAGES[code] ? `${EXPORT_LANGUAGES[code]} (${code})` : String(code);

/** El nombre de cada valor habitual, en la ficha y en "Editar" del asistente. */
export const HABITUAL_LABELS: Readonly<Record<HabitualKey, string>> = {
  alicuotaIva: 'Alícuota',
  codigoMoneda: 'Moneda',
  concepto: 'Concepto',
  condicionVenta: 'Condición de venta',
  cuenta: 'Cuenta bancaria',
  descripcion: 'Descripción',
  formaPago: 'Forma de pago',
  idioma: 'Idioma',
  incoterm: 'Incoterm',
  tipoExpo: 'Tipo de exportación',
};

/** Un valor habitual como se lee: el concepto, la condición de venta, el tipo y el idioma con su nombre, la alícuota con coma. */
export function formatHabitualValue(
  key: HabitualKey,
  value: number | string,
  /** Las cuentas de la config: una cuenta habitual que no está entre ellas lo dice. Sin ellas, el nombre solo. */
  bankAccounts?: readonly BankAccount[],
): string {
  switch (key) {
    case 'cuenta':
      return bankAccounts && !findBankAccount(bankAccounts, String(value))
        ? `${value} (ya no está guardada)`
        : String(value);
    case 'alicuotaIva':
      return formatArgentinePercentage(value);
    case 'concepto':
      return conceptLabel(conceptCode(value as BillingConcept));
    case 'condicionVenta':
      return formatSaleCondition(String(value)) ?? String(value);
    case 'idioma':
      return formatLanguage(Number(value));
    case 'tipoExpo':
      return `${EXPORT_TYPES[value as keyof typeof EXPORT_TYPES]} (${value})`;
    case 'codigoMoneda':
      // Como la vista previa: "Dólares estadounidenses (USD)"; una que no está en la tabla, con su código.
      return formatCurrencyLabel(String(value)) ?? String(value);
    case 'descripcion':
    case 'formaPago':
    case 'incoterm':
      return String(value);
  }
}

/** Las filas de los valores habituales: los de A, B y C y los de la E, cada uno con su etiqueta. */
function habitualRows(client: StoredClient, bankAccounts: readonly BankAccount[] | undefined): ClientRow[] {
  type Values = Readonly<Partial<Record<HabitualKey, number | string>>>;
  const abc: Values = billingHabitualOf(client);
  const e: Values = exportHabitualOf(client);
  const both = Object.keys(abc).length > 0 && Object.keys(e).length > 0;
  // Con las dos familias (un cliente que pasó a ser del exterior), las de la E dicen de qué son.
  const row = (values: typeof abc, key: HabitualKey, ofE = false): ClientRow => {
    const value = values[key];

    return [
      ofE && both ? `${HABITUAL_LABELS[key]} (E)` : HABITUAL_LABELS[key],
      value === undefined ? undefined : formatHabitualValue(key, value, bankAccounts),
    ];
  };

  return [...HABITUAL_KEYS.abc.map((key) => row(abc, key)), ...HABITUAL_KEYS.e.map((key) => row(e, key, true))];
}

/**
 * La ficha por partes (decidido el 4/12 en la galería de la 2.7): Identificación, Exterior (país con su nombre, CUIT
 * del país e ID impositivo), Contacto y Valores habituales, y al final el último uso. Una fila sin valor no va, y tampoco la que repite el
 * título (un cliente sin nombre se titula con su alias o su documento): en su lugar, que no tiene nombre.
 */
function clientBlocks(
  client: StoredClient,
  bankAccounts: readonly BankAccount[] | undefined,
): Array<KeyValueSection | readonly ClientRow[]> {
  const title = clientDisplayName(client);
  const notTitle = (value: string | undefined) => (value === title ? undefined : value);
  const emails = client.emails ?? [];
  const document = formatClientDocument(client) === title ? undefined : formatClientDocumentNumber(client);

  return [
    {
      rows: [
        ['Alias', notTitle(client.alias)],
        ['Nombre', client.nombre || client.nombreFantasia ? undefined : colorize('sin cargar', 'muted')],
        ['Nombre de fantasía', client.nombre ? client.nombreFantasia : undefined],
        [documentTypeLabel(client.tipoDocumento) ?? 'Documento', document],
        ['Condición de IVA', formatIvaCondition(client)],
        ['Domicilio', client.domicilio],
      ],
      title: 'Identificación',
    },
    {
      rows: [
        ['País', formatClientCountry(client, (code) => `${code} (código de ARCA)`)],
        ['CUIT del país', client.cuitPais ? formatCuit(client.cuitPais) : undefined],
        ['ID impositivo', client.idImpositivo],
      ],
      title: 'Exterior',
    },
    {
      rows: [
        [emails.length === 1 ? 'Email' : 'Emails', emails.length > 0 ? emails.join(', ') : undefined],
        ['Teléfono', client.telefono],
        ['Persona', client.contacto],
        ['Notas', client.notas],
      ],
      title: 'Contacto',
    },
    { rows: habitualRows(client, bankAccounts), title: 'Valores habituales' },
    [
      ['Último uso', client.lastUsedAt ? formatArgentineDate(client.lastUsedAt) : undefined],
      // Aparte de la condición: lo escrito gana al padrón, así que la condición puede no ser la del padrón.
      ['Padrón consultado', client.padronConsultadoEl ? formatArgentineDate(client.padronConsultadoEl) : undefined],
    ],
  ];
}

/** Las líneas de la ficha. Con una sola sección con datos, sin títulos: una ficha corta no necesita partes. */
function clientSheetLines(client: StoredClient, bankAccounts: readonly BankAccount[] | undefined): string[] {
  const blocks = clientBlocks(client, bankAccounts);
  const sections = blocks.filter((block): block is KeyValueSection => 'title' in block && block.rows.some(hasValue));
  const shown =
    sections.length > 1
      ? blocks
      : [blocks.flatMap((block) => ('title' in block ? block.rows : block)).filter(hasValue)];

  return renderKeyValueSections(shown, { preset: 'standard' });
}

/** Los últimos comprobantes de la ficha, en una tabla, con de dónde salen en la leyenda. */
function clientVouchersPanel({ environment, vouchers }: ClientVouchersView): string {
  const legend = [
    `Los de esta computadora en ${formatEnvironmentLabel(environment)}: lo emitido por fuera de ARCLI no está.`,
  ];

  // Vacío: el aviso gris de toda lista vacía, con el título de la tabla y la misma leyenda debajo.
  if (vouchers.length === 0) {
    return withLegend(
      noticePanel('Ninguno guardado para este cliente.', 'muted', 'note', 'Últimos comprobantes'),
      legend,
    );
  }

  const rows = vouchers.map((record) => {
    const total = totalInPesos(record);

    return {
      date: formatArgentineDate(record.fecha),
      detail: clientVoucherName(record.tipo),
      number: formatVoucherNumber(record.puntoVenta, record.numero),
      // Sin cotización, en su moneda: `1.500 USD`.
      total:
        total === null ? formatMoneyLabel(fromCents(record.totalCentavos), record.moneda) : formatMoneyLabel(total),
    };
  });

  // La misma tabla que `ultimos`: en una terminal angosta, cada comprobante en dos líneas.
  return listingPanel('Últimos comprobantes', formatVoucherTableLines(rows, 'Comprobante'), { legend });
}

/** Lo que acompaña a la ficha. */
export interface ClientSheetOptions {
  /** Las cuentas de la config: la cuenta habitual que ya no está entre ellas sale marcada. */
  readonly bankAccounts?: readonly BankAccount[];
  /** `ver`: debajo, sus últimos comprobantes de esta computadora; un cliente sin documento no tiene. */
  readonly latest?: ClientVouchersView;
  /** `agregar`: el pie verde "Guardado", así se lee que quedó guardado. */
  readonly saved?: boolean;
}

/**
 * La ficha de `clientes ver`, `agregar`, `editar` y `eliminar`: el título es el nombre y una fila por dato que tiene,
 * por partes. Con `latest` (`ver`), debajo sus últimos comprobantes de esta computadora (por su documento o por el
 * vínculo).
 */
export function formatClientAsText(
  client: StoredClient,
  { bankAccounts, latest, saved = false }: ClientSheetOptions = {},
): string {
  const sheet = sheetPanel(
    clientDisplayName(client),
    clientSheetLines(client, bankAccounts),
    saved ? { footer: 'GUARDADO', footerTone: 'success' } : undefined,
  );

  if (!latest) {
    return sheet;
  }

  return [sheet, clientVouchersPanel(latest)].join('\n\n');
}

/**
 * Lo que se dice antes de eliminar: lo emitido no cambia y las copias diarias lo guardan unos días. También lo dice
 * el asistente (CLIENTES-1 PR 4), debajo de la ficha que ya mostró.
 */
export const CLIENT_REMOVAL_NOTE = 'Lo emitido no cambia. Las copias de esta computadora lo guardan hasta 7 días.';

/** Antes de eliminar (la pregunta la hace quien llama): la ficha y qué pasa con lo emitido y con las copias. */
export function formatClientRemovalAsText(client: StoredClient): string {
  return [
    formatClientAsText(client),
    attentionPanel(
      'Eliminar cliente',
      `Se elimina ${clientDisplayName(client)} de esta computadora. ${CLIENT_REMOVAL_NOTE}`,
    ),
  ].join('\n\n');
}

/** Después de eliminar, en texto. */
export function formatClientRemovedText(client: StoredClient): string {
  return noticePanel(`Se eliminó ${clientDisplayName(client)}.`, 'success');
}
