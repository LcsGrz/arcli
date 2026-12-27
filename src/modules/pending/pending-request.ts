import { createHash } from 'node:crypto';

import { InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import type { UnnumberedVoucherRequest } from '../billing/voucher-request';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { haveSameShortcut } from '../catalog/voucher-kind-map';
import type { ExportVoucherPayload } from '../export/export.types';
import { isoDate, toCents, withoutCredentials } from '../vouchers/voucher-record.values';

import type { PendingRequest, SaleKey, StoredPending } from './pending-store';

/** Lo que un pendiente guarda de su solicitud: qué comprobante es, lo que se lista y la huella. */
type RequestData = Pick<
  StoredPending,
  'fecha' | 'huella' | 'idSolicitud' | 'moneda' | 'numero' | 'receptor' | 'solicitud' | 'totalCentavos'
>;

/** Una venta, con número o sin él: lo que se está por mandar de A, B, C y FCE todavía no lo tiene. */
export type SaleRequest = ExportVoucherPayload | UnnumberedVoucherRequest;

/** Los campos de una solicitud que dicen qué venta es, sin su número: no cambian al reintentarla. */
function saleOf(request: SaleRequest): readonly unknown[] {
  const { moneda, totalCentavos } = saleKeyOf(request);

  return [...receiverOf(request), totalCentavos, moneda];
}

const receiverOf = (request: SaleRequest): readonly unknown[] =>
  'CbteTipo' in request
    ? [request.DocTipo, request.DocNro]
    : [request.Cliente, request.Dst_cmp, request.Cuit_pais_cliente, request.Id_impositivo];

/** A consumidor final sin documento. La E siempre lleva su receptor. */
export const hasNoReceiver = (request: SaleRequest): boolean => 'DocNro' in request && request.DocNro === 0;

/**
 * Si las dos mandan la misma venta con el mismo número; la fecha y lo que depende de ella pueden diferir. También el `Id`
 * de la E: si otra ya lo usó hace falta uno nuevo, y del duplicado protege el número.
 */
export function isSameSale(a: PendingRequest, b: PendingRequest): boolean {
  return numberOf(a) === numberOf(b) && hasSameContent(a, b);
}

const numberOf = (request: PendingRequest) => ('CbteTipo' in request ? request.CbteDesde : request.Cbte_nro);

const hasSameContent = (a: SaleRequest, b: SaleRequest) => JSON.stringify(saleOf(a)) === JSON.stringify(saleOf(b));

/** Lo que se busca en la cola para encontrar las ventas iguales a una (`PendingStore.findAlike`). */
export function saleKeyOf(request: SaleRequest): SaleKey {
  return 'CbteTipo' in request
    ? {
        moneda: request.MonId,
        puntoVenta: request.PtoVta,
        tipo: request.CbteTipo,
        totalCentavos: toCents(request.ImpTotal),
      }
    : {
        moneda: request.Moneda_Id,
        puntoVenta: request.Punto_vta,
        tipo: request.Cbte_Tipo,
        totalCentavos: toCents(request.Imp_total),
      };
}

/** La clave en un texto, para comparar dos. La arma igual el SQL de pending-rows.ts. */
export const saleKeyText = ({ moneda, puntoVenta, tipo, totalCentavos }: SaleKey): string =>
  `${tipo}/${puntoVenta}/${moneda}/${totalCentavos}`;

/**
 * Si dos solicitudes son una venta igual: el mismo tipo, punto de venta, receptor, total y moneda, con cualquier número,
 * fecha y concepto. Es la única regla: la usan el freno al repetir una venta (repeated-sale.ts) y el reintento, que no
 * manda una vieja que ya se repitió. Puede ser la misma venta cargada otra vez, u otra: eso lo dice la persona.
 */
export const isEqualSale = (a: SaleRequest, b: SaleRequest): boolean =>
  saleKeyText(saleKeyOf(a)) === saleKeyText(saleKeyOf(b)) && hasSameContent(a, b);

/**
 * El receptor de una programada, que no guarda su solicitud: con la misma clave (`SaleKey`), dos ventas iguales dan la
 * misma (`isEqualSale`). Sin el total, que puede cambiar el día en que sale.
 */
export const saleFingerprint = (request: SaleRequest): string => hashOf(receiverOf(request));

/**
 * El tipo con que va uno que nunca se mandó. Una nota A cargada sin saber si su asociado es el común o el sujeto a
 * retención toma el código recién cuando ARCA lo dice.
 */
export const typeToSend = ({ tipo }: Pick<StoredPending, 'tipo'>, request: SaleRequest): number =>
  'CbteTipo' in request && haveSameShortcut(tipo, request.CbteTipo) ? request.CbteTipo : tipo;

/** Los campos que cambian al mandar la misma venta con otro número: no entran en la huella. */
const NUMBER_FIELDS = new Set(['CbteDesde', 'CbteHasta', 'Cbte_nro', 'Id']);

function fingerprint(request: SaleRequest, ignored: ReadonlySet<string> = NUMBER_FIELDS): string {
  return hashOf(Object.fromEntries(Object.entries(request).filter(([key]) => !ignored.has(key))));
}

/** Las claves ordenadas en cada nivel: la de uno programado la compara, meses después, otra versión de ARCLI. */
const hashOf = (content: unknown): string =>
  createHash('sha256').update(JSON.stringify(content, sortedKeys)).digest('hex');

const sortedKeys = (_key: string, value: unknown): unknown =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;

/** Lo que puede cambiar entre que se programa y sale: el número, la fecha y el vencimiento, que no puede quedar antes. */
const FIELDS_OF_THE_DAY = [...NUMBER_FIELDS, 'CbteFch', 'FchVtoPago', 'Fecha_cbte', 'Fecha_pago'];
/** Y el período, en uno que se repite: se controla aparte, por la cuenta de los meses (`assertAsScheduled`). */
const PERIOD_FIELDS = ['FchServDesde', 'FchServHasta'];
/** Y la cotización, si es en moneda extranjera: cada mes va la oficial. La moneda no cambia. */
const RATE_FIELDS = ['MonCotiz', 'Moneda_ctz'];
/** Y los importes, con el precio de un ítem guardado. */
const AMOUNT_FIELDS = [
  ...['ImpIVA', 'ImpNeto', 'ImpOpEx', 'ImpTotConc', 'ImpTotal', 'ImpTrib', 'Iva'],
  ...['Imp_total', 'Items'],
];

/**
 * La huella de lo que se mostró al programarlo: si ese día da otra, no es lo que se aprobó. Con precios del día cambian los
 * importes, pero no las alícuotas.
 */
export function scheduledFingerprint(
  request: SaleRequest,
  { hasPricesOfTheDay, repeats }: { readonly hasPricesOfTheDay: boolean; readonly repeats: boolean },
): string {
  const ignored = [
    ...FIELDS_OF_THE_DAY,
    ...(repeats ? [...PERIOD_FIELDS, ...(isForeignRequest(request) ? RATE_FIELDS : [])] : []),
  ];

  return hasPricesOfTheDay
    ? hashOf([fingerprint(request, new Set([...ignored, ...AMOUNT_FIELDS])), ivaRateIdsOf(request)])
    : fingerprint(request, new Set(ignored));
}

const isForeignRequest = (request: SaleRequest): boolean =>
  ('CbteTipo' in request ? request.MonId : request.Moneda_Id) !== ARCA_LOCAL_CURRENCY_CODE;

const ivaRateIdsOf = (request: SaleRequest): readonly number[] =>
  'CbteTipo' in request ? (request.Iva ?? []).map(({ Id }) => Id).sort((a, b) => a - b) : [];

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
            // Una nota sin enviar pudo quedar sin él: sale de su asociado.
            receptor: solicitud.Cliente,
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
