import { createHash } from 'node:crypto';

import { InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { isoDate, toCents, withoutCredentials } from '../vouchers/voucher-record.values';

import type { PendingRequest, StoredPending } from './pending-store';

/** Lo que un pendiente guarda de su solicitud: qué comprobante es, lo que se lista y la huella. */
type RequestData = Pick<
  StoredPending,
  'fecha' | 'huella' | 'idSolicitud' | 'moneda' | 'numero' | 'solicitud' | 'totalCentavos'
>;

/** Los campos que cambian al mandar la misma venta con otro número: no entran en la huella. */
const NUMBER_FIELDS = new Set(['CbteDesde', 'CbteHasta', 'Cbte_nro', 'Id']);

function fingerprint(request: PendingRequest): string {
  const content = Object.entries(request)
    .filter(([key]) => !NUMBER_FIELDS.has(key))
    .sort(([a], [b]) => (a < b ? -1 : 1));

  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

/**
 * Los datos de la solicitud, sin credenciales (`withoutCredentials`: el tipo no las admite, pero un objeto de más puede
 * traerlas). Tiene que ser del tipo y punto de venta del pendiente: si no, `InputValidationError`.
 */
export function requestData(
  { puntoVenta, tipo }: Pick<StoredPending, 'puntoVenta' | 'tipo'>,
  request: PendingRequest,
): RequestData {
  const solicitud = withoutCredentials(request) as PendingRequest;
  const [requestType, pointOfSale, data] =
    'CbteTipo' in solicitud
      ? ([
          solicitud.CbteTipo,
          solicitud.PtoVta,
          {
            fecha: isoDate(solicitud.CbteFch),
            moneda: solicitud.MonId,
            numero: solicitud.CbteDesde,
            totalCentavos: toCents(solicitud.ImpTotal),
          },
        ] as const)
      : ([
          solicitud.Cbte_Tipo,
          solicitud.Punto_vta,
          {
            fecha: isoDate(solicitud.Fecha_cbte),
            idSolicitud: solicitud.Id,
            moneda: solicitud.Moneda_Id,
            numero: solicitud.Cbte_nro,
            totalCentavos: toCents(solicitud.Imp_total),
          },
        ] as const);

  if (requestType !== tipo || pointOfSale !== puntoVenta) {
    throw new InputValidationError(
      `La solicitud es del tipo ${requestType} y punto de venta ${pointOfSale}, y el pendiente, del ${tipo} y ${puntoVenta}.`,
      { campos: ['solicitud'] },
    );
  }

  return defined({ ...data, huella: fingerprint(solicitud), solicitud });
}
