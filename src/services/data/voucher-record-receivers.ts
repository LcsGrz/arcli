import { documentTypeCode } from '../../modules/billing/arca-codes';
import type { ReceiverVoucher, VoucherReceiver } from '../../modules/vouchers/voucher-record-store';

import type { SqliteConnection } from './sqlite-driver';
import { decodeRequired } from './voucher-record-read';
import { decode } from './voucher-record-rows';

/**
 * La lectura de "Agregar desde tus comprobantes" (Clientes en el asistente) sobre comprobantes.db v1: los receptores de
 * los vigentes, con cuántos tiene cada uno y su último, en una sola consulta. Las reglas están en el puerto
 * (`VoucherRecordStore.listReceivers`).
 */

/** Las columnas del receptor y de qué clase son: lo que trae `ReceiverVoucher`. */
const RECEIVER_FIELDS = [
  ['receptorCondicionIva', 'receptor_condicion_iva', 'int'],
  ['receptorCuitPais', 'receptor_cuit_pais', 'text'],
  ['receptorDomicilio', 'receptor_domicilio', 'text'],
  ['receptorIdImpositivo', 'receptor_id_impositivo', 'text'],
  ['receptorNombre', 'receptor_nombre', 'text'],
  ['receptorNumeroDocumento', 'receptor_numero_documento', 'text'],
  ['receptorPais', 'receptor_pais', 'int'],
  ['receptorTipoDocumento', 'receptor_tipo_documento', 'int'],
] as const;

/** Lo que se lee del último de cada receptor. */
const LAST_COLUMNS = ['cae', 'fecha', 'numero', 'punto_venta', 'tipo_arca', 'servicio']
  .concat(RECEIVER_FIELDS.map(([, column]) => column))
  .join(', ');

/** Los tipos de documento que acepta la base de clientes: CUIT, CUIL y DNI. */
const CLIENT_DOCUMENT_TYPES = [documentTypeCode('cuit'), documentTypeCode('cuil'), documentTypeCode('dni')].join(', ');

/**
 * Quién es cada receptor (`receptor`): su número de documento o, sin documento, su país con su ID impositivo (sin
 * espacios ni guiones, en mayúsculas) o con su nombre (en minúsculas) y su CUIT del país. Solo cuentan los que se
 * pueden guardar como cliente: con CUIT, CUIL o DNI (no el consumidor final sin identificar, ni CDI o pasaporte) o, sin
 * documento, con país y nombre. `recientes` elige el último de cada uno como `findByReceiver` ordena, y el orden de los
 * receptores desempata como el de `findByReceiver`: fecha, número, punto de venta y tipo.
 */
const RECEIVERS_SQL = `WITH receptores AS (
  SELECT ${LAST_COLUMNS}, cliente_id,
    CASE
      WHEN receptor_numero_documento IS NOT NULL THEN 'documento:' || receptor_numero_documento
      WHEN receptor_id_impositivo IS NOT NULL THEN 'exterior:' || receptor_pais || ':id:'
        || upper(replace(replace(receptor_id_impositivo, ' ', ''), '-', ''))
      ELSE 'exterior:' || receptor_pais || ':nombre:' || lower(trim(receptor_nombre)) || ':'
        || coalesce(receptor_cuit_pais, '')
    END AS receptor
  FROM comprobantes
  WHERE reemplazado_por IS NULL AND (
    (receptor_numero_documento IS NOT NULL AND receptor_numero_documento <> '0'
      AND receptor_tipo_documento IN (${CLIENT_DOCUMENT_TYPES}))
    OR (receptor_numero_documento IS NULL AND receptor_pais IS NOT NULL AND receptor_nombre IS NOT NULL)
  )
),
grupos AS (
  SELECT receptor, count(*) AS cantidad, group_concat(DISTINCT cliente_id) AS clientes
  FROM receptores
  GROUP BY receptor
),
recientes AS (
  SELECT ${LAST_COLUMNS}, receptor, row_number() OVER (
    PARTITION BY receptor ORDER BY fecha DESC, numero DESC, punto_venta DESC, tipo_arca DESC
  ) AS orden
  FROM receptores
)
SELECT ${LAST_COLUMNS.split(', ')
  .map((column) => `recientes.${column}`)
  .join(', ')}, grupos.cantidad, grupos.clientes
FROM recientes JOIN grupos ON grupos.receptor = recientes.receptor
WHERE recientes.orden = 1
ORDER BY grupos.cantidad DESC, recientes.fecha DESC, recientes.numero DESC, recientes.punto_venta DESC,
  recientes.tipo_arca DESC, recientes.receptor`;

const WHAT = 'Un receptor de los comprobantes guardados';

function receiverVoucher(row: Readonly<Record<string, unknown>>): ReceiverVoucher {
  const receiver = Object.fromEntries(
    RECEIVER_FIELDS.map(([field, column, kind]) => [field, decode(row, column, kind)]).filter(
      ([, value]) => value !== undefined,
    ),
  ) as Partial<ReceiverVoucher>;

  return {
    cae: decodeRequired(row, 'cae', 'text', WHAT),
    fecha: decodeRequired(row, 'fecha', 'text', WHAT),
    numero: decodeRequired(row, 'numero', 'int', WHAT),
    puntoVenta: decodeRequired(row, 'punto_venta', 'int', WHAT),
    servicio: decodeRequired(row, 'servicio', 'text', WHAT),
    tipo: decodeRequired(row, 'tipo_arca', 'int', WHAT),
    ...receiver,
  };
}

export function readReceivers(connection: SqliteConnection): VoucherReceiver[] {
  return connection.all(RECEIVERS_SQL).map((row) => {
    // Un id de cliente es un UUID: no tiene comas.
    const clients = decode(row, 'clientes', 'text') as string | undefined;

    return {
      cantidad: decodeRequired(row, 'cantidad', 'int', WHAT),
      clienteIds: clients === undefined ? [] : clients.split(','),
      ultimo: receiverVoucher(row),
    };
  });
}
