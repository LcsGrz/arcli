import { LocalDataError } from '../../modules/local-data/local-data-error';
import type { StoredVoucherRecord, VoucherRecord } from '../../modules/vouchers/voucher-record-store';

import type { SqliteConnection } from './sqlite-driver';
import { insertDocuments } from './voucher-record-documents';
import { mergeExtras } from './voucher-record-extras';

/**
 * Las filas de un comprobante en comprobantes.db v1 (LIBRO-1): qué campo de `VoucherRecord` va en qué columna, y
 * leer, escribir y completar el encabezado y las tablas hijas. La validación está en voucher-record-validation.ts, los
 * documentos en voucher-record-documents.ts y las reglas de guardar (reemplazo, conflicto) en
 * sqlite-voucher-record-store.ts.
 */

type ColumnKind = 'bool' | 'int' | 'json' | 'text';
type Stored = number | string | null;

/**
 * Quién manda en un dato al completar uno ya guardado. `arca`: si ARCA informa otro valor, vale el de ARCA (decisión 2
 * del esquema). `arcli`: solo lo tiene ARCLI y nunca se pisa. `arcli-en-wsfe`: en A/B/C solo lo tiene ARCLI (FECompConsultar
 * no lo devuelve) y en la E lo informa ARCA (FEXGetCMP).
 */
type Owner = 'arca' | 'arcli' | 'arcli-en-wsfe';

interface ScalarColumn {
  readonly column: string;
  readonly field: keyof VoucherRecord;
  readonly kind: ColumnKind;
  readonly owner: Owner;
}

const scalar = (field: keyof VoucherRecord, column: string, kind: ColumnKind, owner: Owner = 'arca'): ScalarColumn => ({
  column,
  field,
  kind,
  owner,
});

/** Las columnas de `comprobantes` que se completan; las de identidad (CAE, número, servicio, fuente) no cambian. */
const SCALAR_COLUMNS: readonly ScalarColumn[] = [
  scalar('fecha', 'fecha', 'text'),
  scalar('totalCentavos', 'total_centavos', 'int'),
  scalar('caeVencimiento', 'cae_vencimiento', 'text'),
  scalar('resultado', 'resultado', 'text'),
  scalar('observacionesArca', 'observaciones_arca', 'json'),
  scalar('concepto', 'concepto', 'int'),
  scalar('servicioDesde', 'servicio_desde', 'text'),
  scalar('servicioHasta', 'servicio_hasta', 'text'),
  scalar('vencimientoPago', 'vencimiento_pago', 'text'),
  scalar('periodoAsociadoDesde', 'periodo_asociado_desde', 'text'),
  scalar('periodoAsociadoHasta', 'periodo_asociado_hasta', 'text'),
  scalar('receptorTipoDocumento', 'receptor_tipo_documento', 'int'),
  scalar('receptorNumeroDocumento', 'receptor_numero_documento', 'text'),
  scalar('receptorCondicionIva', 'receptor_condicion_iva', 'int'),
  scalar('receptorNombre', 'receptor_nombre', 'text', 'arcli-en-wsfe'),
  scalar('receptorDomicilio', 'receptor_domicilio', 'text', 'arcli-en-wsfe'),
  scalar('receptorPais', 'receptor_pais', 'int'),
  scalar('receptorCuitPais', 'receptor_cuit_pais', 'text'),
  scalar('receptorIdImpositivo', 'receptor_id_impositivo', 'text'),
  scalar('moneda', 'moneda', 'text'),
  scalar('cotizacion', 'cotizacion', 'text'),
  scalar('cotizacionFecha', 'cotizacion_fecha', 'text'),
  scalar('mismaMoneda', 'misma_moneda', 'bool'),
  scalar('netoCentavos', 'neto_centavos', 'int'),
  scalar('noGravadoCentavos', 'no_gravado_centavos', 'int'),
  scalar('exentoCentavos', 'exento_centavos', 'int'),
  scalar('ivaCentavos', 'iva_centavos', 'int'),
  scalar('tributosCentavos', 'tributos_centavos', 'int'),
  scalar('descripcion', 'descripcion', 'text', 'arcli'),
  scalar('actividades', 'actividades', 'json'),
  scalar('loteId', 'lote_id', 'text', 'arcli'),
  scalar('clienteId', 'cliente_id', 'text', 'arcli'),
];

/** Una tabla hija: sus columnas (sin `cae` ni `orden`) y el campo de `VoucherRecord` con la lista. */
export interface ChildTable {
  readonly table: string;
  readonly field: 'alicuotasIva' | 'asociados' | 'exportacion' | 'items' | 'opcionales' | 'permisos' | 'tributos';
  /** `exportacion` es una fila por comprobante, sin `orden`. */
  readonly single?: true;
  /**
   * Si la lista es de un solo servicio (las alícuotas, los tributos y los opcionales de A/B/C; los permisos de la E): con
   * el detalle completo, en el otro servicio no aparece vacía, porque no aplica.
   */
  readonly service?: 'wsfe' | 'wsfex';
  readonly columns: ReadonlyArray<readonly [field: string, column: string, kind: ColumnKind]>;
}

/** @internal Exportada para voucher-record-lost-tables.ts. */
export const CHILD_TABLES: readonly ChildTable[] = [
  {
    columns: [
      ['alicuotaId', 'alicuota_id', 'int'],
      ['baseCentavos', 'base_centavos', 'int'],
      ['importeCentavos', 'importe_centavos', 'int'],
    ],
    field: 'alicuotasIva',
    service: 'wsfe',
    table: 'alicuotas_iva',
  },
  {
    columns: [
      ['tributoId', 'tributo_id', 'int'],
      ['descripcion', 'descripcion', 'text'],
      ['baseCentavos', 'base_centavos', 'int'],
      ['alicuota', 'alicuota', 'text'],
      ['importeCentavos', 'importe_centavos', 'int'],
    ],
    field: 'tributos',
    service: 'wsfe',
    table: 'tributos',
  },
  {
    columns: [
      ['opcionalId', 'opcional_id', 'text'],
      ['valor', 'valor', 'text'],
    ],
    field: 'opcionales',
    service: 'wsfe',
    table: 'opcionales',
  },
  {
    columns: [
      ['tipo', 'tipo_arca', 'int'],
      ['puntoVenta', 'punto_venta', 'int'],
      ['numero', 'numero', 'int'],
      ['cuit', 'cuit', 'text'],
      ['fecha', 'fecha', 'text'],
    ],
    field: 'asociados',
    table: 'asociados',
  },
  {
    columns: [
      ['codigo', 'codigo', 'text'],
      ['descripcion', 'descripcion', 'text'],
      ['cantidad', 'cantidad', 'text'],
      ['unidad', 'unidad', 'int'],
      ['precioUnitario', 'precio_unitario', 'text'],
      ['bonificacion', 'bonificacion', 'text'],
      ['total', 'total', 'text'],
      ['alicuotaIvaId', 'alicuota_iva_id', 'int'],
      ['enviadoAArca', 'enviado_a_arca', 'bool'],
    ],
    field: 'items',
    table: 'items',
  },
  {
    columns: [
      ['tipoExpo', 'tipo_expo', 'int'],
      ['incoterm', 'incoterm', 'text'],
      ['incotermDescripcion', 'incoterm_descripcion', 'text'],
      ['idioma', 'idioma', 'int'],
      ['formaPago', 'forma_pago', 'text'],
      ['observaciones', 'observaciones', 'text'],
      ['observacionesComerciales', 'observaciones_comerciales', 'text'],
      ['permisoExistente', 'permiso_existente', 'text'],
      ['idSolicitud', 'id_solicitud', 'int'],
    ],
    field: 'exportacion',
    single: true,
    table: 'exportacion',
  },
  {
    columns: [
      ['permiso', 'permiso', 'text'],
      ['destino', 'destino', 'int'],
    ],
    field: 'permisos',
    service: 'wsfex',
    table: 'permisos',
  },
];

/** Las columnas de `comprobantes` que lee el puerto, siempre nombradas. */
export const RECORD_COLUMNS = [
  'cae',
  'servicio',
  'tipo_arca',
  'punto_venta',
  'numero',
  'fuente',
  'detalle_completo',
  'extras',
  'guardado_el',
  ...SCALAR_COLUMNS.filter(({ column }) => column !== 'fecha' && column !== 'total_centavos').map(
    ({ column }) => column,
  ),
  'fecha',
  'total_centavos',
].join(', ');

// --- Valores ----------------------------------------------------------------------------------------------------

function encode(value: unknown, kind: ColumnKind): Stored {
  if (value === undefined || value === null) {
    return null;
  }

  switch (kind) {
    case 'bool':
      return value ? 1 : 0;
    case 'json':
      return JSON.stringify(value);
    case 'int':
      return value as number;
    case 'text':
      return String(value);
  }
}

function damaged(what: string): LocalDataError {
  return new LocalDataError('damaged', `${what} no tiene la forma esperada.`);
}

/**
 * Lee una columna; un tipo que no es el de la columna es una base dañada. NULL es `undefined`. @internal Exportada para
 * voucher-record-period.ts.
 */
export function decode(row: Readonly<Record<string, unknown>>, column: string, kind: ColumnKind): unknown {
  const value = row[column];

  if (value === null || value === undefined) {
    return undefined;
  }

  const ok =
    kind === 'int'
      ? typeof value === 'number' && Number.isInteger(value)
      : kind === 'bool'
        ? value === 0 || value === 1
        : typeof value === 'string';

  if (!ok) {
    throw damaged(`La columna ${column} de un comprobante guardado`);
  }

  if (kind === 'bool') {
    return value === 1;
  }

  if (kind === 'json') {
    try {
      return JSON.parse(value as string) as unknown;
    } catch (error) {
      throw new LocalDataError('damaged', `La columna ${column} de un comprobante guardado no es JSON.`, {
        cause: error,
      });
    }
  }

  return value;
}

/** Solo las claves con valor: lo que no se sabe no aparece (ni en `undefined`). */
function compact(entries: ReadonlyArray<readonly [string, unknown]>): Record<string, unknown> {
  return Object.fromEntries(entries.filter(([, value]) => value !== undefined));
}

// --- Encabezado ---------------------------------------------------------------------------------------------------

const INSERT_COLUMNS = [
  'cae',
  'servicio',
  'tipo_arca',
  'punto_venta',
  'numero',
  'fuente',
  'detalle_completo',
  'extras',
  ...SCALAR_COLUMNS.map(({ column }) => column),
  'guardado_el',
  'actualizado_el',
  'version_arcli_guardado',
  'version_arcli_actualizado',
  'esquema_guardado',
  'esquema_actualizado',
];

const INSERT_SQL = `INSERT INTO comprobantes (${INSERT_COLUMNS.join(', ')}) VALUES (${INSERT_COLUMNS.map((column) => `:${column}`).join(', ')})`;

export interface RowContext {
  readonly now: string;
  readonly schema: number;
  readonly version: string;
}

const extrasOf = (record: VoucherRecord): Stored =>
  record.extras === undefined || Object.keys(record.extras).length === 0 ? null : JSON.stringify(record.extras);

/** Inserta el comprobante entero: encabezado, hijas y documentos. */
export function insertRecord(connection: SqliteConnection, record: VoucherRecord, context: RowContext): void {
  const values: Record<string, Stored> = {
    actualizado_el: context.now,
    cae: record.cae,
    detalle_completo: record.detalleCompleto ? 1 : 0,
    esquema_actualizado: context.schema,
    esquema_guardado: context.schema,
    extras: extrasOf(record),
    fuente: record.fuente,
    guardado_el: context.now,
    numero: record.numero,
    punto_venta: record.puntoVenta,
    servicio: record.servicio,
    tipo_arca: record.tipo,
    version_arcli_actualizado: context.version,
    version_arcli_guardado: context.version,
  };

  for (const { column, field, kind } of SCALAR_COLUMNS) {
    values[column] = encode(record[field], kind);
  }

  connection.run(INSERT_SQL, values);

  for (const table of CHILD_TABLES) {
    insertChildren(connection, table, record);
  }

  insertDocuments(connection, record, context);
}

/** Lo que cambió al completar uno guardado: columnas llenadas, hijas escritas y diferencias con ARCA. */
export interface Completion {
  readonly completed: readonly string[];
  readonly differences: ReadonlyArray<{
    readonly arca: unknown;
    readonly column: string;
    readonly field: string;
    readonly previous: unknown;
  }>;
}

/**
 * Completa sin pisar un comprobante guardado con el mismo CAE y número (diseño de LIBRO-1, 2.2): lo que estaba NULL se
 * llena; lo que no coincide vale lo de ARCA solo si lo que llega es de ARCA y el dato lo informa ARCA; lo que solo
 * tiene ARCLI no se toca. Las hijas se escriben solo si lo guardado no tenía el detalle completo, y en una tabla sin
 * filas de ese CAE (nunca se borran filas). Los documentos se suman si no estaban.
 */
export function completeRecord(
  connection: SqliteConnection,
  record: VoucherRecord,
  stored: Readonly<Record<string, unknown>>,
  context: RowContext,
): Completion {
  const fromArca = record.fuente === 'arca';
  const updates: Record<string, Stored> = {};
  const completed: string[] = [];
  const differences: Array<Completion['differences'][number]> = [];

  for (const { column, field, kind, owner } of SCALAR_COLUMNS) {
    const incoming = encode(record[field], kind);
    const previous = (stored[column] ?? null) as Stored;

    if (incoming === null || incoming === previous) {
      continue;
    }

    if (previous === null) {
      updates[column] = incoming;
      completed.push(column);
      continue;
    }

    const arcaInforms = owner === 'arca' || (owner === 'arcli-en-wsfe' && stored.servicio === 'wsfex');

    if (fromArca && arcaInforms) {
      updates[column] = incoming;
      differences.push({ arca: record[field], column, field, previous: decode(stored, column, kind) });
    }
  }

  const mergedExtras = mergeExtras(stored.extras, record.extras);

  if (mergedExtras !== undefined) {
    updates.extras = mergedExtras;
    completed.push('extras');
  }

  if (stored.detalle_completo === 0) {
    // Una tabla que ya tenía filas no se toca (no se borran filas): lo que llega para ella queda afuera, así que el
    // detalle sigue incompleto.
    let skipped = false;

    for (const table of CHILD_TABLES) {
      const hasRows = connection.get(`SELECT cae FROM ${table.table} WHERE cae = :cae LIMIT 1`, { cae: record.cae });

      if (hasRows) {
        skipped ||= record[table.field] !== undefined;
      } else if (insertChildren(connection, table, record)) {
        completed.push(table.table);
      }
    }

    if (record.detalleCompleto && !skipped) {
      updates.detalle_completo = 1;
      completed.push('detalle_completo');
    }
  }

  const documents = insertDocuments(connection, record, context);
  const columns = Object.keys(updates);

  if (columns.length > 0 || completed.length > 0 || documents > 0) {
    connection.run(
      `UPDATE comprobantes SET ${[...columns, 'actualizado_el', 'version_arcli_actualizado', 'esquema_actualizado']
        .map((column) => `${column} = :${column}`)
        .join(', ')} WHERE cae = :cae`,
      {
        ...updates,
        actualizado_el: context.now,
        cae: record.cae,
        esquema_actualizado: context.schema,
        version_arcli_actualizado: context.version,
      },
    );
  }

  return { completed, differences };
}

// --- Hijas ------------------------------------------------------------------------------------------------------

/** Escribe las filas de una tabla hija; `false` si el registro no trae nada para ella. */
function insertChildren(connection: SqliteConnection, table: ChildTable, record: VoucherRecord): boolean {
  const value = record[table.field];

  if (value === undefined) {
    return false;
  }

  const rows = (table.single ? [value] : value) as ReadonlyArray<Readonly<Record<string, unknown>>>;
  const columns = ['cae', ...(table.single ? [] : ['orden']), ...table.columns.map(([, column]) => column)];
  const sql = `INSERT INTO ${table.table} (${columns.join(', ')}) VALUES (${columns.map((column) => `:${column}`).join(', ')})`;

  rows.forEach((row, index) => {
    const parameters: Record<string, Stored> = { cae: record.cae, ...(table.single ? {} : { orden: index + 1 }) };

    for (const [field, column, kind] of table.columns) {
      parameters[column] = encode(row[field], kind);
    }

    connection.run(sql, parameters);
  });

  return rows.length > 0;
}

function readChildren(connection: SqliteConnection, table: ChildTable, cae: string): Array<Record<string, unknown>> {
  const columns = table.columns.map(([, column]) => column);
  const rows = connection.all(
    `SELECT ${columns.join(', ')} FROM ${table.table} WHERE cae = :cae${table.single ? '' : ' ORDER BY orden'}`,
    { cae },
  );

  return rows.map((row) => compact(table.columns.map(([field, column, kind]) => [field, decode(row, column, kind)])));
}

// --- Leer -------------------------------------------------------------------------------------------------------

/**
 * Un comprobante guardado con su detalle. Lo NULL no aparece; las listas aparecen si tienen filas o si el detalle está
 * completo (vacía es "no tiene"). Los documentos no se leen.
 */
export function decodeRecord(
  connection: SqliteConnection,
  row: Readonly<Record<string, unknown>>,
): StoredVoucherRecord {
  const required = ['cae', 'servicio', 'fuente', 'guardado_el', 'fecha'].map((column) => decode(row, column, 'text'));
  const numbers = ['tipo_arca', 'punto_venta', 'numero', 'total_centavos'].map((column) => decode(row, column, 'int'));

  if ([...required, ...numbers].some((value) => value === undefined)) {
    throw damaged('Un comprobante guardado');
  }

  const cae = row.cae as string;
  const complete = decode(row, 'detalle_completo', 'bool') === true;
  const extras = decode(row, 'extras', 'json');

  if (extras !== undefined && (typeof extras !== 'object' || extras === null || Array.isArray(extras))) {
    throw damaged('Los extras de un comprobante guardado');
  }

  const children = CHILD_TABLES.map((table): readonly [string, unknown] => {
    const rows = readChildren(connection, table, cae);

    if (table.single) {
      return [table.field, rows[0]];
    }

    const applies = table.service === undefined || table.service === row.servicio;

    return [table.field, rows.length > 0 || (complete && applies) ? rows : undefined];
  });

  return compact([
    ['cae', cae],
    ['servicio', row.servicio],
    ['tipo', row.tipo_arca],
    ['puntoVenta', row.punto_venta],
    ['numero', row.numero],
    ['fuente', row.fuente],
    ['savedAt', row.guardado_el],
    ['detalleCompleto', complete ? true : undefined],
    ['extras', extras],
    ...SCALAR_COLUMNS.map(({ column, field, kind }): readonly [string, unknown] => [field, decode(row, column, kind)]),
    ...children,
  ]) as unknown as StoredVoucherRecord;
}
