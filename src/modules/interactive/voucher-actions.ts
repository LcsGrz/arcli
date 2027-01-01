import { errorText } from '../../lib/files/file-error';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND, type ExportVoucherKind } from '../catalog/export-kinds';
import type { FacturaA } from '../catalog/voucher-values';
import { assertExportNoteMatchesAssociated } from '../export/export.notes';
import type { ExportIssuedVoucher } from '../export/export.types';
import type { VoucherDetail } from '../vouchers/voucher-query';

import { associatedKindGroups } from './associated-kinds';
import { repeatKindChoices } from './choices';
import { unsupportedDocumentNotice } from './invoice-copy';
import type { NoteKind } from './note-input';

/**
 * Lo que ARCA controla entre el tipo de la nota E y el de su asociado (una ND de servicios solo ajusta una factura,
 * una NC no ajusta otra NC...), con las mismas reglas que el CLI, antes de pedir los items. Con `date` (AAAAMMDD, la de la nota) controla tambien que la nota no sea anterior al asociado. El tope de la NC se
 * controla en el total de los items. Devuelve por que no se puede, o `undefined`.
 */
export function exportAssociatedProblem(
  voucherKind: ExportVoucherKind,
  associated: ExportIssuedVoucher,
  date: string,
): string | undefined {
  try {
    assertExportNoteMatchesAssociated({
      associated,
      kind: voucherKind,
      note: {
        amount: 0,
        currencyCode: associated.currencyCode,
        date,
        destinationCountry: associated.destinationCountry,
        exchangeRate: associated.exchangeRate,
        exportType: associated.exportType,
      },
    });

    return undefined;
  } catch (error) {
    return errorText(error);
  }
}

/** Lo que se puede emitir a partir de un comprobante ya emitido. */
export interface VoucherActions {
  readonly creditNote: boolean;
  readonly debitNote: boolean;
  readonly repeat: boolean;
}

const NONE: VoucherActions = { creditNote: false, debitNote: false, repeat: false };

/**
 * Qué se puede hacer desde un comprobante que se está viendo: sale de los mismos catálogos y filtros que los selectores
 * de las notas y de "Repetir", no de una lista aparte. Sin CAE no está autorizado: nada.
 */
export function issuedVoucherActions(
  detail:
    | Pick<Extract<VoucherDetail, { service: 'wsfe' }>, 'service' | 'voucher' | 'voucherKind'>
    | Pick<Extract<VoucherDetail, { service: 'wsfex' }>, 'service' | 'voucher' | 'voucherKind'>,
  facturaA: FacturaA | undefined,
  // AAAAMMDD: la fecha con la que saldría la nota.
  today: string,
): VoucherActions {
  // Con un documento que ARCLI no maneja los selectores no dejan copiarlo.
  if (!detail.voucher.cae || (detail.service === 'wsfe' && unsupportedDocumentNotice(detail.voucher) !== undefined)) {
    return NONE;
  }

  const { arcaType } = detail.voucherKind;
  const note = (kind: NoteKind): boolean =>
    associatedKindGroups(kind, facturaA).some(({ options }) =>
      options.some(({ value }) => value.arcaType === arcaType),
    ) &&
    (detail.service === 'wsfe' ||
      exportAssociatedProblem(
        kind === 'credito' ? EXPORT_CREDIT_NOTE_KIND : EXPORT_DEBIT_NOTE_KIND,
        detail.voucher,
        today,
      ) === undefined);

  return {
    creditNote: note('credito'),
    debitNote: note('debito'),
    repeat: repeatKindChoices(facturaA).some(({ value }) => value.arcaType === arcaType),
  };
}
