import Big from 'big.js';

import { formatArcaDateAsArgentineDate, formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { formatCuit } from '../../lib/identity/format-cuit';
import { formatTableRows, listingPanel, noticePanel, sheetPanel } from '../../ui/components';
import {
  padEndVisible,
  panelContentWidth,
  renderKeyValueRows,
  resolveKeyValueLabelWidth,
  uiSymbol,
  visibleWidth,
} from '../../ui/primitives';
import {
  documentTypeFromCode,
  documentTypeLabel,
  ivaConditionFromCode,
  ivaConditionLabel,
} from '../billing/arca-codes';
import { formatMoneyLabel } from '../billing/billing.labels';
import { ARCA_LOCAL_CURRENCY_CODE } from '../billing/currency-codes';
import { getVoucherKindByArcaType } from '../billing/voucher-kind-map';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';
import { getExportVoucherKindByArcaType } from '../export/export.kinds';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { fromCents } from '../vouchers/voucher-record.values';
import type { StoredVoucherRecord } from '../vouchers/voucher-record-store';

import { clientDisplayName, formatClientDocument, formatClientDocumentNumber } from './client-rules';
import type { StoredClient } from './client-store';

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
export interface ClientVouchersView {
  readonly environment: ArcliEnvironment;
  readonly vouchers: readonly StoredVoucherRecord[];
}

/** Lo vacío en `null`: el `Cliente` tiene forma fija. */
const orNull = <T>(value: T | undefined): T | null => value ?? null;

function documentKindOf(client: StoredClient): ClientDocumentKind | undefined {
  const kind = client.tipoDocumento === undefined ? undefined : documentTypeFromCode(client.tipoDocumento);

  return kind === 'cuit' || kind === 'cuil' || kind === 'dni' ? kind : undefined;
}

/**
 * El `Cliente` del `--json`: todas las claves siempre, lo vacío en `null` y los emails en `[]`.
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
        : { cuitPais: orNull(client.cuitPais), idImpositivo: orNull(client.idImpositivo), pais: client.pais },
    id: client.id,
    nombre: orNull(client.nombre),
    nombreFantasia: orNull(client.nombreFantasia),
    notas: orNull(client.notas),
    padronConsultadoEl: orNull(client.padronConsultadoEl),
    telefono: orNull(client.telefono),
    ultimoUsoEl: orNull(client.lastUsedAt),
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

  return new Big(record.totalCentavos).times(record.cotizacion).div(100).round(2, Big.roundHalfUp).toNumber();
}

/** `Factura C`, `Factura de exportación E`; un tipo que ARCLI no emite, con su código. */
function voucherName(tipo: number): string {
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
    comprobante: voucherName(record.tipo),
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

/** Un instante ISO como el día en Argentina: `28/11/2026`. */
function formatDay(iso: string): string {
  return formatArcaDateAsArgentineDate(formatDateAsArcaDate(new Date(iso)));
}

/** `Exterior · país 212`: ARCLI no tiene la tabla de países sin ARCA, así que va el código. */
function formatForeign(client: StoredClient): string | undefined {
  return client.pais === undefined ? undefined : `Exterior ${uiSymbol('separator')} país ${client.pais}`;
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
 * Las filas de la lista: alias, nombre y documento en la primera línea, y debajo la condición de IVA y el último uso.
 * Si la primera no entra en el panel, el documento baja a la segunda.
 */
function clientListLines(clients: readonly StoredClient[]): string[] {
  const aliasWidth = Math.max(0, ...clients.map((client) => visibleWidth(client.alias ?? '')));
  const nameWidth = Math.max(0, ...clients.map((client) => visibleWidth(listName(client))));
  const indent = aliasWidth === 0 ? '' : ' '.repeat(aliasWidth) + GAP;

  return clients.flatMap((client) => {
    const identity = formatClientDocument(client) ?? formatForeign(client);
    const alias = aliasWidth === 0 ? '' : padEndVisible(client.alias ?? '', aliasWidth) + GAP;
    const fits =
      identity === undefined ||
      visibleWidth(indent) + nameWidth + GAP.length + visibleWidth(identity) <= panelContentWidth('wide');
    const first = fits
      ? `${alias}${padEndVisible(listName(client), nameWidth)}${identity ? `${GAP}${identity}` : ''}`
      : `${alias}${listName(client)}`;
    const second = [
      fits ? undefined : identity,
      formatIvaCondition(client),
      client.lastUsedAt ? `usado el ${formatDay(client.lastUsedAt)}` : undefined,
    ].filter((part) => part !== undefined);

    return [first.trimEnd(), ...(second.length > 0 ? [`${indent}${second.join(` ${uiSymbol('separator')} `)}`] : [])];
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
        ? 'Todavía no guardaste clientes. Agregá uno con `arcli clientes agregar --cuit …`.'
        : `Ningún cliente guardado coincide con "${searched}". Mirá todos con \`arcli clientes\`.`,
      'info',
    );
  }

  return listingPanel('Clientes', clientListLines(clients), {
    legend: [searched === undefined ? countOf(clients.length) : `${countOf(clients.length)} con "${searched}"`],
  });
}

/** Las filas de la ficha; una sin valor no se muestra. */
function clientRows(client: StoredClient): Array<readonly [string, string | undefined]> {
  const condition = formatIvaCondition(client);
  const emails = client.emails ?? [];

  return [
    ['Alias', client.alias],
    ['Nombre de fantasía', client.nombre ? client.nombreFantasia : undefined],
    [documentTypeLabel(client.tipoDocumento) ?? 'Documento', formatClientDocumentNumber(client)],
    ['País', client.pais === undefined ? undefined : `${client.pais} (código de ARCA)`],
    ['CUIT del país', client.cuitPais ? formatCuit(client.cuitPais) : undefined],
    ['ID impositivo', client.idImpositivo],
    ['Condición de IVA', condition],
    ['Domicilio', client.domicilio],
    [emails.length === 1 ? 'Email' : 'Emails', emails.length > 0 ? emails.join(', ') : undefined],
    ['Teléfono', client.telefono],
    ['Contacto', client.contacto],
    ['Notas', client.notas],
    ['Último uso', client.lastUsedAt ? formatDay(client.lastUsedAt) : undefined],
    // Aparte de la condición: lo escrito gana al padrón, así que la condición puede no ser la del padrón.
    ['Padrón consultado', client.padronConsultadoEl ? formatDay(client.padronConsultadoEl) : undefined],
  ];
}

/** Los últimos comprobantes de la ficha, en una tabla, con de dónde salen en la leyenda. */
function clientVouchersPanel({ environment, vouchers }: ClientVouchersView): string {
  const legend = [
    `Los de esta computadora en ${formatEnvironmentLabel(environment)}: lo emitido por fuera de ARCLI no está.`,
  ];

  if (vouchers.length === 0) {
    return listingPanel('Últimos comprobantes', ['Ninguno guardado con su documento.'], { legend });
  }

  const { header, rows } = formatTableRows(
    ['Número', 'Fecha', 'Comprobante', 'Total'],
    vouchers.map((record) => {
      const total = totalInPesos(record);

      return [
        formatVoucherNumber(record.puntoVenta, record.numero),
        formatArcaDateAsArgentineDate(isoDateToArcaDate(record.fecha)),
        voucherName(record.tipo),
        // Sin cotización, en su moneda: `1.500 USD`.
        total === null ? formatMoneyLabel(fromCents(record.totalCentavos), record.moneda) : formatMoneyLabel(total),
      ];
    }),
  );

  return listingPanel('Últimos comprobantes', [header, ...rows], { legend });
}

/**
 * La ficha de `clientes ver`, `agregar` y `editar`: el título es el nombre y una fila por dato que tiene. Con
 * `latest` (`ver`), debajo sus últimos comprobantes de esta computadora; un cliente sin documento no tiene.
 */
export function formatClientAsText(client: StoredClient, latest?: ClientVouchersView): string {
  const rows = clientRows(client);
  const sheet = sheetPanel(
    clientDisplayName(client),
    renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }),
  );

  if (!latest || client.numeroDocumento === undefined) {
    return sheet;
  }

  return [sheet, clientVouchersPanel(latest)].join('\n\n');
}

/** Lo que se dice antes de eliminar: lo emitido no cambia y las copias diarias lo guardan unos días. */
export const CLIENT_REMOVAL_NOTE = 'Lo emitido no cambia. Las copias de esta computadora lo guardan hasta 7 días.';

/** Después de eliminar, en texto. */
export function formatClientRemovedText(client: StoredClient): string {
  return noticePanel(`Se eliminó ${clientDisplayName(client)}.`, 'success');
}
