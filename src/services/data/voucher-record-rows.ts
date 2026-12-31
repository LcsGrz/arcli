import { isArcaRewrite } from '../../lib/text/arca-rewrite';
import { LocalDataError } from '../../modules/local-data/local-data-error';
import type { VoucherRecord } from '../../modules/vouchers/voucher-record-store';

import type { SqliteConnection } from './sqlite-driver';
import { insertDocuments } from './voucher-record-documents';
import { mergeExtras } from './voucher-record-extras';

/**
 * Las filas de un comprobante en comprobantes.db v1 (LIBRO-1): qué campo de `VoucherRecord` va en qué columna, y
 * escribir y completar el encabezado y las tablas hijas. Leer está en voucher-record-read.ts, la validación está en voucher-record-validation.ts, los
 * documentos en voucher-record-documents.ts y las reglas de guardar (reemplazo, conflicto) en
 * sqlite-voucher-record-store.ts.
 */

/** @internal Exportados para voucher-record-read.ts. */
export type ColumnKind = 'bool' | 'int' | 'json' | 'text';
export type Stored = number | string | null;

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

/**
 * Las columnas de `comprobantes` que se completan; las de identidad (CAE, número, servicio, fuente) no cambian.
 *
 * @internal Exportada para voucher-record-read.ts.
 */
export const SCALAR_COLUMNS: readonly ScalarColumn[] = [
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
  scalar('condicionVenta', 'condicion_venta', 'text', 'arcli'),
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
  /** Si la trae el archivo de emitidos de ARCA: en un importado sin el detalle completo, vale la que da ARCA. */
  readonly importable?: true;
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
    importable: true,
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
      // eslint-disable-next-line @typescript-eslint/no-base-to-string -- una columna de texto guarda un texto o un número
      return String(value);
  }
}

/** @internal Exportada para voucher-record-period.ts y voucher-record-read.ts. */
export function damaged(what: string): LocalDataError {
  return new LocalDataError('damaged', `${what} no tiene la forma esperada.`);
}

/**
 * @internal Exportada para voucher-record-period.ts, voucher-record-read.ts y voucher-record-receivers.ts. Lee una columna; un tipo que no es el de la columna es una base
 * dañada. NULL es `undefined`.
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

  // Hasta la 2.10, una E sin CUIT del país traída de ARCA se guardaba con el 0 de `FEXGetCMP`.
  if (column === 'receptor_cuit_pais' && value === '0') {
    return undefined;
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

/**
 * Solo las claves con valor: lo que no se sabe no aparece (ni en `undefined`).
 *
 * @internal Exportada para voucher-record-read.ts.
 */
export function compact(entries: ReadonlyArray<readonly [string, unknown]>): Record<string, unknown> {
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
 * tiene ARCLI no se toca. Las hijas se escriben solo si lo guardado no tenía el detalle completo (los ítems que ARCA no tiene, siempre), y en una tabla sin
 * filas de ese CAE (nunca se borran filas), salvo las alícuotas de un importado, donde valen las de ARCA; de la de una
 * sola fila (`exportacion`), si vino de ARCA, se llena lo que estaba NULL: una versión anterior no leía todo. Los documentos se suman si no estaban.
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

    // Las letras que ARCA cambió por `¿` no son otro dato: vale lo que se mandó.
    const rewritten = typeof previous === 'string' && typeof incoming === 'string' && isArcaRewrite(previous, incoming);

    if (fromArca && arcaInforms && !rewritten) {
      updates[column] = incoming;
      differences.push({ arca: record[field], column, field, previous: decode(stored, column, kind) });
    }
  }

  const mergedExtras = mergeExtras(stored.extras, record.extras);

  if (mergedExtras !== undefined) {
    updates.extras = mergedExtras;
    completed.push('extras');
  }

  // Lo emitido ya tiene todo lo que se mandó: lo que falta no se informó.
  if (fromArca && stored.fuente !== 'emitido') {
    for (const table of CHILD_TABLES.filter(({ single }) => single)) {
      if (fillSingleRow(connection, table, record)) {
        completed.push(table.table);
      }
    }
  }

  if (stored.detalle_completo === 0) {
    // Una tabla que ya tenía filas no se toca (no se borran filas), salvo que la haya traído un archivo (`importable`). Si lo
    // que llega para ella dice lo mismo que esas filas, ya está entera (lo de una tabla repuesta o de la migración 1001,
    // que perdió otra lista); si dice otra cosa, queda afuera y el detalle sigue incompleto.
    let skipped = false;

    for (const table of CHILD_TABLES) {
      if (hasRows(connection, table, record.cae)) {
        const matches = record[table.field] === undefined || matchesStoredRows(connection, table, record);

        if (!matches && fromArca && stored.fuente === 'importado' && table.importable) {
          const previous = storedRows(connection, table, record.cae);

          if (overwriteRows(connection, table, record, previous.length)) {
            differences.push({ arca: record[table.field], column: table.table, field: table.field, previous });
          } else {
            skipped = true;
          }
        } else {
          skipped ||= !matches;
        }
      } else if (insertChildren(connection, table, record)) {
        completed.push(table.table);
      }
    }

    if (record.detalleCompleto && !skipped) {
      updates.detalle_completo = 1;
      completed.push('detalle_completo');
    }
  } else if (record.items?.some(({ enviadoAArca }) => !enviadoAArca)) {
    // Completo es con todo lo de ARCA, que no tiene los ítems de un A, B o C: si no estaban, se agregan.
    for (const table of CHILD_TABLES.filter(({ field }) => field === 'items')) {
      if (!hasRows(connection, table, record.cae) && insertChildren(connection, table, record)) {
        completed.push(table.table);
      }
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

/**
 * Si `completeRecord` le llenaría algo a uno guardado con lo que trae un archivo: una columna vacía o las alícuotas, que
 * es la única lista que trae. No escribe.
 */
export function lacksFromImport(
  connection: SqliteConnection,
  stored: Readonly<Record<string, unknown>>,
  record: VoucherRecord,
): boolean {
  return (
    SCALAR_COLUMNS.some(({ column, field }) => stored[column] === null && record[field] !== undefined) ||
    (stored.detalle_completo === 0 &&
      (record.alicuotasIva ?? []).length > 0 &&
      connection.get('SELECT cae FROM alicuotas_iva WHERE cae = :cae LIMIT 1', { cae: record.cae }) === undefined)
  );
}

// --- Hijas ------------------------------------------------------------------------------------------------------

/** Las filas de una tabla hija como se escriben (`encode`), en el orden de `orden`. */
function encodedRows(table: ChildTable, record: VoucherRecord): Array<Record<string, Stored>> {
  const value = record[table.field];
  const rows = (table.single ? [value] : (value ?? [])) as ReadonlyArray<Readonly<Record<string, unknown>>>;

  return rows.map((row) =>
    Object.fromEntries(table.columns.map(([field, column, kind]) => [column, encode(row[field], kind)])),
  );
}

const hasRows = (connection: SqliteConnection, table: ChildTable, cae: string): boolean =>
  connection.get(`SELECT cae FROM ${table.table} WHERE cae = :cae LIMIT 1`, { cae }) !== undefined;

const storedRows = (connection: SqliteConnection, table: ChildTable, cae: string) =>
  connection.all(
    `SELECT ${table.columns.map(([, column]) => column).join(', ')} FROM ${table.table} WHERE cae = :cae${
      table.single ? '' : ' ORDER BY orden'
    }`,
    { cae },
  );

/**
 * Pone las filas que llegan en lugar de las `count` guardadas. Como no se borran filas, si llegan menos no toca nada y da
 * `false`.
 */
function overwriteRows(connection: SqliteConnection, table: ChildTable, record: VoucherRecord, count: number): boolean {
  const rows = encodedRows(table, record);

  if (rows.length < count) {
    return false;
  }

  rows.slice(0, count).forEach((row, index) => {
    connection.run(
      `UPDATE ${table.table} SET ${Object.keys(row)
        .map((column) => `${column} = :${column}`)
        .join(', ')} WHERE cae = :cae AND orden = :orden`,
      { ...row, cae: record.cae, orden: index + 1 },
    );
  });
  insertChildren(connection, table, record, count);

  return true;
}

/**
 * Si lo que llega para una tabla que ya tiene filas dice lo mismo: las mismas filas, en el mismo orden, y en cada una lo
 * que informa (no NULL) igual a lo guardado. Lo que no informa no cuenta: lo que solo guarda ARCLI (como el ID de la
 * solicitud de la E) no lo trae ARCA.
 */
function matchesStoredRows(connection: SqliteConnection, table: ChildTable, record: VoucherRecord): boolean {
  const incoming = encodedRows(table, record);
  const stored = storedRows(connection, table, record.cae);

  return (
    incoming.length === stored.length &&
    incoming.every((row, index) =>
      Object.entries(row).every(([column, value]) => value === null || stored[index]?.[column] === value),
    )
  );
}

/** Llena lo que está NULL en la fila de una tabla de una sola; `false` si no hay fila o nada para llenar. */
function fillSingleRow(connection: SqliteConnection, table: ChildTable, record: VoucherRecord): boolean {
  if (record[table.field] === undefined) {
    return false;
  }

  const stored = connection.get(
    `SELECT ${table.columns.map(([, column]) => column).join(', ')} FROM ${table.table} WHERE cae = :cae`,
    { cae: record.cae },
  );
  const [incoming] = encodedRows(table, record);
  const missing = Object.entries(incoming ?? {}).filter(
    ([column, value]) => value !== null && stored?.[column] === null,
  );

  if (missing.length === 0) {
    return false;
  }

  connection.run(
    `UPDATE ${table.table} SET ${missing.map(([column]) => `${column} = :${column}`).join(', ')} WHERE cae = :cae`,
    { ...Object.fromEntries(missing), cae: record.cae },
  );

  return true;
}

/** Escribe las filas de una tabla hija, desde la `from`; `false` si el registro no trae nada para ella. */
function insertChildren(connection: SqliteConnection, table: ChildTable, record: VoucherRecord, from = 0): boolean {
  const value = record[table.field];

  if (value === undefined) {
    return false;
  }

  const rows = (table.single ? [value] : value) as ReadonlyArray<Readonly<Record<string, unknown>>>;
  const columns = ['cae', ...(table.single ? [] : ['orden']), ...table.columns.map(([, column]) => column)];
  const sql = `INSERT INTO ${table.table} (${columns.join(', ')}) VALUES (${columns.map((column) => `:${column}`).join(', ')})`;

  rows.slice(from).forEach((row, index) => {
    const parameters: Record<string, Stored> = {
      cae: record.cae,
      ...(table.single ? {} : { orden: from + index + 1 }),
    };

    for (const [field, column, kind] of table.columns) {
      parameters[column] = encode(row[field], kind);
    }

    connection.run(sql, parameters);
  });

  return rows.length > 0;
}
