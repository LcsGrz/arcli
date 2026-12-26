import { AppError } from '../../lib/errors/app-error';
import { type BatchRows, placeLabel } from '../../lib/text/batch-place';
import { upperFirst } from '../../lib/text/title-case';
import { formatVoucherWithArticle } from '../catalog/voucher-names';
import { isExportVoucherType, namedVoucherKind, voucherKindOfType } from '../catalog/voucher-types';
import type { ArcliEnvironment } from '../config/config.schemas';
import { describeLocalSave } from '../local-data/local-save.presenter';
import { UNIDENTIFIED_RECEIVER_NOTICE } from '../pending/pending-verification';
import type { RepeatedSale } from '../pending/repeated-sale';
import { voucherCommandType } from '../vouchers/voucher-fetch-command';
import { formatVoucherNumber } from '../vouchers/voucher-number';

/*
 * Se iba a mandar una venta y en la cola había una igual que ya salió: no se manda, y se dice cuál es.
 */

/** `la factura C 00003-00000042 (CAE 75000000000001)`. */
export const repeatedSaleLabel = ({ cae, numero, pending }: RepeatedSale): string =>
  `${formatVoucherWithArticle(namedVoucherKind(pending.tipo))} ${formatVoucherNumber(pending.puntoVenta, numero)} (CAE ${cae})`;

/** Lo que hay que saber de la que ya salió: si no se guardó o no se cerró, y si puede ser de otro programa. */
export function repeatedSaleNotices(sale: RepeatedSale, environment: ArcliEnvironment): string[] {
  const { cae, localRecord, numero, pending, pendingRecord, unidentifiedReceiver } = sale;

  return [
    ...(unidentifiedReceiver ? [UNIDENTIFIED_RECEIVER_NOTICE] : []),
    ...(localRecord
      ? describeLocalSave({
          cae,
          commandType: voucherCommandType(pending.tipo),
          environment,
          number: numero,
          pending: pendingRecord,
          pointOfSale: pending.puntoVenta,
          report: localRecord,
          shortcut: voucherKindOfType(pending.tipo)?.shortcut ?? '',
        })
      : []),
  ];
}

const REPEATED_CAUSE = 'una venta igual, que había quedado sin confirmar, ya está emitida';

/** Las claves de `detalles` del `--json`, que son contrato: las de `EmissionUncertainError`, de la que ya salió, y su CAE. */
type RepeatedSaleDetails = {
  readonly causa: string;
  readonly idSolicitud?: number;
  readonly cae: string;
  readonly entorno: ArcliEnvironment;
  readonly numero: number;
  readonly pendiente: string;
  readonly puntoVenta: number;
  readonly tipoArca: number;
};

/**
 * No se mandó: una venta igual que había quedado sin confirmar está en ARCA. Con el código de una sin confirmar, así un
 * script que ya lo atiende no la da por fallida ni la repite. La próxima vez no frena.
 */
export class RepeatedSaleError extends AppError {
  declare public readonly details: RepeatedSaleDetails;

  public constructor(
    public readonly sale: RepeatedSale,
    environment: ArcliEnvironment,
  ) {
    const { cae, numero, pending } = sale;
    // Al quedar sin confirmar, a la E se le sugirió repetirla con los suyos: para otra venta, ARCA los rechaza.
    const again = isExportVoucherType(pending.tipo)
      ? 'repetí el comando sin `--numero` ni `--id-solicitud`'
      : 'repetí el comando';

    super(
      `No se mandó nada: ya está emitida una venta igual, que había quedado sin confirmar. Es ${repeatedSaleLabel(sale)}.`,
      {
        code: 'EMISSION_UNCERTAIN',
        details: {
          causa: REPEATED_CAUSE,
          ...(pending.idSolicitud === undefined ? {} : { idSolicitud: pending.idSolicitud }),
          cae,
          entorno: environment,
          numero,
          pendiente: pending.id,
          puntoVenta: pending.puntoVenta,
          tipoArca: pending.tipo,
        } satisfies RepeatedSaleDetails,
        suggestion: [
          `Si es la misma, ya está emitida: no la repitas. Si es otra venta, ${again} y sale.`,
          ...repeatedSaleNotices(sale, environment),
        ].join(' '),
      },
    );
    this.name = 'RepeatedSaleError';
  }
}

/** Una línea por cada una del lote que ya salió: `#2: la factura C …` o, de una planilla, `Fila 5: …`. */
export const repeatedSaleLine = (sale: RepeatedSale, rows: BatchRows): string =>
  `${upperFirst(placeLabel(sale.index, rows))}: ${repeatedSaleLabel(sale)}`;

export const repeatedSalesTitle = (count: number): string =>
  count === 1
    ? 'Ya está emitida una venta igual a una del lote, que había quedado sin confirmar'
    : `Ya están emitidas ventas iguales a ${count} del lote, que habían quedado sin confirmar`;
