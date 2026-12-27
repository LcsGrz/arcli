import { arcaDateToIsoDate, formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { defined } from '../../lib/objects/defined';
import { billingPayloadRows } from '../../modules/billing/billing.display';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import { isTaxIdDocumentType } from '../../modules/catalog/arca-codes';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { getVoucherKindByArcaType } from '../../modules/catalog/voucher-kind-map';
import type { SerializedClient } from '../../modules/clients/client-changes.presenter';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import type { serializePeriodVouchers } from '../../modules/period-vouchers/period-vouchers.export';
import type { VoucherItemInput } from '../../modules/vouchers/voucher-item';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';

import type { Receiver } from './confirmed-voucher';
import { CommandFailure } from './mcp-answer';
import { type ChangeRow, ownJson, type ReadArcli, row } from './mcp-tool';
import type { VoucherInput } from './voucher-flags';
import { itemRows } from './voucher-items';

/* Lo que ve la persona de un comprobante antes de emitirlo: lo mismo en el cuadro y en la vista previa. */

type IssuedJson = Pick<
  ReturnType<typeof serializePeriodVouchers>['comprobantes'][number],
  'cae' | 'comprobante' | 'moneda' | 'numero' | 'numeroDocumento' | 'puntoVenta' | 'total'
>;

/** Lo que dice si dos ventas son iguales, como `isEqualSale`: además del tipo y el punto de venta, a quién y por cuánto. */
export const isSameSale = (
  { DocNro, ImpTotal, MonId }: UnnumberedVoucherRequest,
  sale: { readonly document: unknown; readonly moneda: string | null; readonly total: number | null },
): boolean => Number(sale.document ?? 0) === DocNro && Math.abs(sale.total ?? 0) === ImpTotal && sale.moneda === MonId;

/** Las ventas iguales del mismo día ya emitidas y guardadas en esta computadora. */
export async function findIssued(
  tipo: string,
  solicitud: UnnumberedVoucherRequest,
  entorno: ArcliEnvironment,
  read: ReadArcli,
): Promise<readonly IssuedJson[]> {
  const day = arcaDateToIsoDate(solicitud.CbteFch);
  const date = formatArcaDateAsArgentineDate(solicitud.CbteFch);
  const { comprobantes } = await read({
    args: [
      ...['comprobantes', tipo, `--desde=${date}`, `--hasta=${date}`, `--pv=${solicitud.PtoVta}`],
      ...[`--${entorno}`, '--json'],
    ],
    environment: entorno,
    shown: ownJson<ReturnType<typeof serializePeriodVouchers>>(),
  });

  return comprobantes.filter(
    ({ fecha, moneda, numeroDocumento, total }) =>
      fecha === day && isSameSale(solicitud, { document: numeroDocumento, moneda, total }),
  );
}

/**
 * El nombre y el domicilio del receptor: lo que se escribió, lo del cliente guardado y, con un CUIT, lo que falte del
 * padrón. Si el padrón no contesta, sin eso. `fromPadron` es lo que hay que mandar escrito: lo demás ya lo tiene el
 * comando que emite.
 */
async function findReceiver(
  { cliente, receptorDomicilio, receptorNombre }: VoucherInput,
  { DocNro, DocTipo }: UnnumberedVoucherRequest,
  entorno: ArcliEnvironment,
  read: ReadArcli,
): Promise<{ readonly fromPadron: Receiver; readonly receiver: Receiver }> {
  const saved =
    cliente === undefined
      ? undefined
      : await read({
          args: ['clientes', 'ver', cliente, `--${entorno}`, '--json'],
          environment: entorno,
          shown: ownJson<SerializedClient>(),
        });
  const known = defined<Receiver>({
    receptorDomicilio: receptorDomicilio ?? saved?.domicilio ?? undefined,
    receptorNombre: receptorNombre ?? saved?.nombre ?? saved?.nombreFantasia ?? undefined,
  });

  if ((known.receptorDomicilio && known.receptorNombre) || !isTaxIdDocumentType(DocTipo)) {
    return { fromPadron: {}, receiver: known };
  }

  try {
    const { domicilio, nombre } = await read({
      args: ['padron', String(DocNro), `--${entorno}`, '--json'],
      environment: entorno,
      shown: ownJson<{ readonly domicilio: string | null; readonly nombre: string | null }>(),
    });
    const fromPadron = defined<Receiver>({
      receptorDomicilio: known.receptorDomicilio ? undefined : (domicilio ?? undefined),
      receptorNombre: known.receptorNombre ? undefined : (nombre ?? undefined),
    });

    return { fromPadron, receiver: { ...known, ...fromPadron } };
  } catch (error) {
    if (error instanceof CommandFailure) {
      return { fromPadron: {}, receiver: known };
    }

    throw error;
  }
}

export const ENVIRONMENT_TEXT: Readonly<Record<ArcliEnvironment, string>> = {
  produccion: 'PRODUCCIÓN. Es un comprobante de verdad',
  testing: 'testing. Es de prueba, sin validez fiscal',
};

export function issuedRow(issued: readonly IssuedJson[]): ChangeRow[] {
  const last = issued.at(-1);

  return last
    ? row(
        'Ya emitida, con esta fecha',
        `${last.comprobante} ${formatVoucherNumber(last.puntoVenta, last.numero)} (CAE ${last.cae})${issued.length > 1 ? ` y ${issued.length - 1} más` : ''}`,
      )
    : [];
}

/** Dato por dato, sin los avisos. `fromPadron`, como en `findReceiver`. */
export async function shownVoucher(
  {
    comprobante,
    entorno,
    items,
    solicitud,
    tipo,
  }: {
    readonly comprobante: VoucherInput;
    readonly entorno: ArcliEnvironment;
    readonly items: readonly VoucherItemInput[];
    readonly solicitud: UnnumberedVoucherRequest;
    readonly tipo: string;
  },
  read: ReadArcli,
): Promise<{
  readonly fromPadron: Receiver;
  readonly issued: readonly IssuedJson[];
  readonly kind: VoucherKindDefinition;
  readonly receiver: Receiver;
  readonly rows: readonly ChangeRow[];
}> {
  // El de la solicitud: con el mismo atajo puede ser el sujeto a retención.
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- la solicitud la armó ARCLI: su tipo existe
  const kind = getVoucherKindByArcaType(solicitud.CbteTipo)!;
  const issued = await findIssued(tipo, solicitud, entorno, read);
  const { fromPadron, receiver } = await findReceiver(comprobante, solicitud, entorno, read);

  return {
    fromPadron,
    issued,
    kind,
    receiver,
    rows: [
      ...row('Entorno', ENVIRONMENT_TEXT[entorno]),
      ...issuedRow(issued),
      ...row('Comprobante', kind.displayName),
      ...billingPayloadRows({
        payload: solicitud,
        receiver: { ivaConditionFromPadron: false, name: receiver.receptorNombre },
      }).flatMap(([dato, ahora]) => row(dato, ahora)),
      ...row('Domicilio', receiver.receptorDomicilio),
      ...itemRows(items, solicitud.MonId),
      // Con ítems la descripción no se usa: va el aviso de la vista previa.
      ...row('Descripción', comprobante.items?.length ? undefined : comprobante.descripcion),
      ...row('Condición de venta', comprobante.condicionVenta === null ? 'ninguna' : comprobante.condicionVenta),
    ],
  };
}
