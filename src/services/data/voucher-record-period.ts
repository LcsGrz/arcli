import { LocalDataError } from '../../modules/local-data/local-data-error';
import type { LastNumber, PeriodBoundary, StoredVoucherRecord } from '../../modules/vouchers/voucher-record-store';

import type { SqliteConnection } from './sqlite-driver';
import { decode, decodeRecord, RECORD_COLUMNS } from './voucher-record-rows';

/**
 * Las lecturas del Libro IVA Digital (su diseño, sección 6) sobre comprobantes.db v1: los vigentes de un período, los
 * vecinos de cada tipo y punto de venta fuera de él y `ultimos_numeros`. Cada una recibe la conexión ya abierta por
 * `readExistingDatabase`, que se encarga de la base que falta, dañada o tomada. El período ya viene validado
 * (voucher-record-validation.ts).
 */

/** Los vigentes del período con su detalle, por tipo, punto de venta y número. Usa `comprobantes_por_fecha`. */
export function readPeriodRecords(connection: SqliteConnection, desde: string, hasta: string): StoredVoucherRecord[] {
  return connection
    .all(
      `SELECT ${RECORD_COLUMNS} FROM comprobantes
      WHERE fecha BETWEEN :desde AND :hasta AND reemplazado_por IS NULL
      ORDER BY tipo_arca, punto_venta, numero`,
      { desde, hasta },
    )
    .map((row) => decodeRecord(connection, row));
}

/**
 * Por tipo y punto de venta, el número más alto antes del período y el más bajo después, y la fecha de cada uno (del
 * vigente con ese número: el número es único entre los vigentes). Se elige por número y no por fecha porque el control
 * de bordes compara números contiguos; en WSFE las fechas no bajan con el número (diseño del Libro IVA Digital, 4.2).
 */
const BOUNDARIES_SQL = `WITH vecinos AS (
  SELECT tipo_arca, punto_venta,
    max(CASE WHEN fecha < :desde THEN numero END) AS anterior,
    min(CASE WHEN fecha > :hasta THEN numero END) AS siguiente
  FROM comprobantes
  WHERE reemplazado_por IS NULL
  GROUP BY tipo_arca, punto_venta
)
SELECT vecinos.tipo_arca, vecinos.punto_venta,
  vecinos.anterior, anterior.fecha AS anterior_fecha,
  vecinos.siguiente, siguiente.fecha AS siguiente_fecha
FROM vecinos
LEFT JOIN comprobantes AS anterior ON anterior.tipo_arca = vecinos.tipo_arca
  AND anterior.punto_venta = vecinos.punto_venta AND anterior.numero = vecinos.anterior
  AND anterior.reemplazado_por IS NULL
LEFT JOIN comprobantes AS siguiente ON siguiente.tipo_arca = vecinos.tipo_arca
  AND siguiente.punto_venta = vecinos.punto_venta AND siguiente.numero = vecinos.siguiente
  AND siguiente.reemplazado_por IS NULL
ORDER BY vecinos.tipo_arca, vecinos.punto_venta`;

function damaged(what: string): LocalDataError {
  return new LocalDataError('damaged', `${what} no tiene la forma esperada.`);
}

/** Una columna que no puede faltar: NULL o de otro tipo es una base dañada. */
function required<T>(row: Readonly<Record<string, unknown>>, column: string, kind: 'int' | 'text', what: string): T {
  const value = decode(row, column, kind);

  if (value === undefined) {
    throw damaged(what);
  }

  return value as T;
}

/** Un vecino: número y fecha juntos, o ninguno de los dos. */
function neighbor(
  row: Readonly<Record<string, unknown>>,
  column: 'anterior' | 'siguiente',
): { readonly fecha: string; readonly numero: number } | undefined {
  const numero = decode(row, column, 'int') as number | undefined;
  const fecha = decode(row, `${column}_fecha`, 'text') as string | undefined;

  if ((numero === undefined) !== (fecha === undefined)) {
    throw damaged('Un vecino del período');
  }

  return numero === undefined || fecha === undefined ? undefined : { fecha, numero };
}

export function readPeriodBoundaries(connection: SqliteConnection, desde: string, hasta: string): PeriodBoundary[] {
  return connection.all(BOUNDARIES_SQL, { desde, hasta }).map((row) => {
    const previous = neighbor(row, 'anterior');
    const next = neighbor(row, 'siguiente');

    return {
      puntoVenta: required<number>(row, 'punto_venta', 'int', 'Un tipo y punto de venta guardado'),
      tipo: required<number>(row, 'tipo_arca', 'int', 'Un tipo y punto de venta guardado'),
      ...(previous === undefined ? {} : { previous }),
      ...(next === undefined ? {} : { next }),
    };
  });
}

export function readLastNumbers(connection: SqliteConnection): LastNumber[] {
  return connection
    .all('SELECT tipo_arca, punto_venta, numero, consultado_el FROM ultimos_numeros ORDER BY tipo_arca, punto_venta')
    .map((row) => {
      const what = 'Un último número guardado';

      return {
        consultadoEl: required<string>(row, 'consultado_el', 'text', what),
        numero: required<number>(row, 'numero', 'int', what),
        puntoVenta: required<number>(row, 'punto_venta', 'int', what),
        tipo: required<number>(row, 'tipo_arca', 'int', what),
      };
    });
}
