import {
  addDaysToArcaDate,
  arcaDateToIsoDate,
  diffArcaDatesInDays,
  isoDateToArcaDate,
} from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { type BatchRows, ofPlace } from '../../lib/text/batch-place';
import { documentTypeCode } from '../catalog/arca-codes';
import { formatMoneyLabel } from '../catalog/labels';
import { isNote } from '../catalog/voucher-kind-map';
import { formatVoucherLabel, formatVoucherWithIndefiniteArticle } from '../catalog/voucher-names';
import { isCreditNoteType, isExportVoucherType, namedVoucherKind, voucherKindOfType } from '../catalog/voucher-types';
import { findSameForeignClient } from '../clients/client-country';
import { formatClientDocument } from '../clients/client-rules';
import { foreignReceiverOf } from '../period-vouchers/period-vouchers.client';
import { formatVoucherNumber } from '../vouchers/voucher-number';
import { newestVoucherFirst } from '../vouchers/voucher-receivers';
import { fromCents } from '../vouchers/voucher-record.values';
import type { StoredVoucherRecord, VoucherRecordStore } from '../vouchers/voucher-record-store';

import type { VoucherToIssue } from './voucher-to-issue';

/*
 * El aviso de la vista previa: ya hay un comprobante igual de hace pocos días, guardado en esta computadora o antes en el
 * mismo lote. Regla propia de ARCLI, y más amplia que `isEqualSale`, que frena: acá vale cualquier punto de venta, pero no
 * una fecha lejana ni otro período. Solo avisa: puede ser otra venta.
 */

/** Hasta cuántos días antes o después. Menos de 7: quien factura lo mismo cada semana vería el aviso siempre. */
const WINDOW_DAYS = 6;

/** Una nota de crédito que anula uno de la ventana puede ser de cualquier día posterior. */
const LAST_DATE = '9999-12-31';

/** Lo que se compara: lo tienen igual uno guardado y uno que se va a emitir. */
type Comparable = Omit<VoucherToIssue, 'cotizacion' | 'index' | 'request'>;

/** Los avisos de cada uno, en su orden. Si lo guardado no se puede leer, solo los del lote. */
export async function findRepeatedVouchers(
  vouchers: readonly VoucherToIssue[],
  records: Pick<VoucherRecordStore, 'readPeriod'>,
  /** La fila de cada lugar, si vino de una planilla. */
  rows?: BatchRows,
): Promise<ReadonlyArray<readonly string[]>> {
  const saved = await readSaved(vouchers.filter(canRepeat), records).catch(() => []);

  return vouchers.map((voucher, position) => {
    if (!canRepeat(voucher)) {
      return [];
    }

    const [issued] = saved
      .filter((record) => isAlike(record, voucher) && !isCancelled(record, saved))
      .toSorted(newestVoucherFirst);
    const inBatch = vouchers.slice(0, position).findLast((other) => isAlike(other, voucher));

    return [
      ...(issued ? [issuedWarning(issued, voucher)] : []),
      ...(inBatch ? [batchWarning(inBatch, voucher, rows)] : []),
    ];
  });
}

async function readSaved(
  vouchers: readonly VoucherToIssue[],
  records: Pick<VoucherRecordStore, 'readPeriod'>,
): Promise<readonly StoredVoucherRecord[]> {
  const [first] = vouchers.map(({ fecha }) => fecha).toSorted();

  if (first === undefined) {
    return [];
  }

  const desde = arcaDateToIsoDate(addDaysToArcaDate(isoDateToArcaDate(first), -WINDOW_DAYS));

  return (await records.readPeriod(desde, LAST_DATE)).records;
}

/** Ni una nota ni uno a consumidor final sin identificar, que se repiten sin ser el mismo. */
const canRepeat = (voucher: Comparable): boolean =>
  !isNote(voucherKindOfType(voucher.tipo)) && (isExportVoucherType(voucher.tipo) || isIdentified(voucher));

const isIdentified = ({ receptorNumeroDocumento, receptorTipoDocumento }: Comparable): boolean =>
  receptorTipoDocumento !== documentTypeCode('consumidor-final') && Number(receptorNumeroDocumento ?? 0) !== 0;

const isAlike = (made: Comparable, voucher: Comparable): boolean =>
  made.tipo === voucher.tipo &&
  made.totalCentavos === voucher.totalCentavos &&
  made.moneda === voucher.moneda &&
  Math.abs(diffArcaDatesInDays(isoDateToArcaDate(made.fecha), isoDateToArcaDate(voucher.fecha))) <= WINDOW_DAYS &&
  hasSameReceiver(made, voucher) &&
  hasSamePeriod(made, voucher);

const hasSameReceiver = (made: Comparable, voucher: Comparable): boolean =>
  isExportVoucherType(voucher.tipo)
    ? findSameForeignClient([foreignReceiverOf(made)], foreignReceiverOf(voucher)) !== undefined
    : made.receptorTipoDocumento === voucher.receptorTipoDocumento &&
      made.receptorNumeroDocumento === voucher.receptorNumeroDocumento;

/** Uno importado de Mis Comprobantes no dice el concepto ni el período: no se sabe, y no los distingue. */
const hasSamePeriod = (made: Comparable, voucher: Comparable): boolean =>
  made.concepto === undefined || periodOf(made) === periodOf(voucher);

/** Sin período escrito va el día del comprobante: dos así son el mismo, aunque sean de días distintos. */
const periodOf = ({ fecha, servicioDesde, servicioHasta }: Comparable): string | undefined =>
  servicioDesde === undefined || (servicioDesde === fecha && servicioHasta === fecha)
    ? undefined
    : `${servicioDesde}/${servicioHasta}`;

/** Si las notas de crédito guardadas que lo ajustan suman su total. */
function isCancelled(record: StoredVoucherRecord, saved: readonly StoredVoucherRecord[]): boolean {
  const credited = saved
    .filter(
      ({ asociados = [], moneda, tipo }) =>
        isCreditNoteType(tipo) &&
        moneda === record.moneda &&
        asociados.some(
          (associated) =>
            associated.tipo === record.tipo &&
            associated.puntoVenta === record.puntoVenta &&
            associated.numero === record.numero,
        ),
    )
    .reduce((sum, { totalCentavos }) => sum + totalCentavos, 0);

  return credited >= record.totalCentavos;
}

const IF_ANOTHER = 'Si es otra venta, seguí.';

function issuedWarning(issued: StoredVoucherRecord, voucher: VoucherToIssue): string {
  const { fecha, numero, puntoVenta, tipo } = issued;

  return `Ya le hiciste ${formatVoucherWithIndefiniteArticle(namedVoucherKind(tipo))} ${saleText(voucher, issued)} el ${formatArgentineDate(fecha)} (${formatVoucherNumber(puntoVenta, numero)}). ${IF_ANOTHER}`;
}

const batchWarning = (other: VoucherToIssue, voucher: VoucherToIssue, rows: BatchRows): string =>
  `El comprobante ${ofPlace(other.index, rows)} de este lote es igual: ${formatVoucherLabel(namedVoucherKind(other.tipo))} ${saleText(voucher, other)}. ${IF_ANOTHER}`;

/** `a ACME S.A. por $ 1.000`; sin el nombre, `al CUIT 30-71111111-1 por $ 1.000`. */
function saleText(voucher: VoucherToIssue, made: Comparable): string {
  const name = made.receptorNombre?.trim() || voucher.receptorNombre?.trim();
  const document = formatClientDocument({
    numeroDocumento: voucher.receptorNumeroDocumento,
    tipoDocumento: voucher.receptorTipoDocumento,
  });

  return `${name ? `a ${name}` : `al ${document}`} por ${formatMoneyLabel(fromCents(voucher.totalCentavos), voucher.moneda)}`;
}
