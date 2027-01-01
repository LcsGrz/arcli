import Big from 'big.js';

import { EXPORT_VOUCHER_KIND, type ExportVoucherKind } from '../catalog/export-kinds';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { discriminatesIva, isNote, isReceipt } from '../catalog/voucher-kind-map';
import type { IssuedVoucher } from '../vouchers/voucher-history';

import { copyInvoiceAmounts } from './invoice-copy';
import type { NoteKind } from './note-input';
import type { VoucherActions } from './voucher-actions';

/*
 * Corregir una factura ya emitida: qué salió mal y qué comprobante va.
 */

/** Lo que salió mal con la factura. */
export type CorrectionProblem = 'cliente' | 'de-mas' | 'de-menos' | 'detalle' | 'no-correspondia';

/** Lo que cambia en la factura nueva respecto de la anulada. */
export type InvoiceChange = 'cliente' | 'detalle';

export interface CorrectionPlan {
  /** La nota que ajusta la factura. */
  readonly note: NoteKind;
  /** La nota va por el total de la factura; si no, por la diferencia. */
  readonly annuls: boolean;
  /** Si después de anularla va una factura nueva, qué se corrige en ella. */
  readonly newInvoice?: InvoiceChange;
}

const PLANS: Record<CorrectionProblem, CorrectionPlan> = {
  'de-mas': { annuls: false, note: 'credito' },
  'de-menos': { annuls: false, note: 'debito' },
  cliente: { annuls: true, newInvoice: 'cliente', note: 'credito' },
  detalle: { annuls: true, newInvoice: 'detalle', note: 'credito' },
  'no-correspondia': { annuls: true, note: 'credito' },
};

export const correctionPlan = (problem: CorrectionProblem): CorrectionPlan => PLANS[problem];

/**
 * Si ARCLI arma la factura nueva. En la E no hay cómo copiarla cambiando el cliente ("Repetir" lo copia): se emite aparte.
 */
export function canPrefillNewInvoice(change: InvoiceChange, isExport: boolean): boolean {
  return !(isExport && change === 'cliente');
}

/** En el orden en que se ofrecen. */
const PROBLEMS: readonly CorrectionProblem[] = ['de-mas', 'de-menos', 'cliente', 'detalle', 'no-correspondia'];

/**
 * Lo que se puede corregir de un comprobante: solo de una factura A, B, C o E (una FCE depende de si el comprador la
 * aceptó), y cada opción solo si se puede hacer lo que necesita (`issuedVoucherActions`, que sin CAE no deja nada).
 */
export function correctionProblems(
  voucherKind: ExportVoucherKind | VoucherKindDefinition,
  actions: VoucherActions,
  // Con tributos, que ARCLI no maneja, la nota solo puede ser parcial: no se ofrece lo que anula.
  invoice: { readonly taxesAmount?: number } = {},
): CorrectionProblem[] {
  const isExport = voucherKind.arcaType === EXPORT_VOUCHER_KIND.arcaType;
  const definition = voucherKind.letter === 'e' ? undefined : voucherKind;
  const isInvoice =
    isExport || Boolean(definition && !definition.isElectronicCredit && !isNote(definition) && !isReceipt(definition));

  if (!isInvoice) {
    return [];
  }

  return PROBLEMS.filter((problem) => {
    const { annuls, newInvoice, note } = correctionPlan(problem);

    if (annuls && (invoice.taxesAmount ?? 0) > 0) {
      return false;
    }

    return (
      (note === 'credito' ? actions.creditNote : actions.debitNote) &&
      (!newInvoice || actions.repeat || !canPrefillNewInvoice(newInvoice, isExport))
    );
  });
}

/**
 * Si la diferencia se puede calcular sin inventar cómo se reparte el IVA: sin tributos, exento ni no gravado, y con una
 * sola alícuota que se deduce de la factura (la C no lleva IVA). Si no, el monto de la nota se pregunta como siempre.
 */
export function canComputeDifference(invoice: IssuedVoucher, letter: VoucherKindDefinition['letter']): boolean {
  const copy = copyInvoiceAmounts(invoice, letter);

  return (
    !copy.limitation &&
    !copy.exemptAmount &&
    !copy.untaxedAmount &&
    !copy.ivaRateAmounts &&
    (!discriminatesIva(letter) || Boolean(copy.ivaRate))
  );
}

/** El monto de la nota por la diferencia entre lo facturado y lo que tendría que haber sido. */
export function correctionDifference(invoiced: number, expected: number): number {
  return new Big(invoiced).minus(expected).abs().round(2).toNumber();
}

/** Por qué no sirve el total que tendría que haber sido: de más pide uno menor; de menos, uno mayor. */
export function expectedTotalProblem(note: NoteKind, invoiced: number, expected: number): string | undefined {
  if (note === 'credito') {
    return expected < invoiced ? undefined : 'Si facturaste de más, tiene que ser menor que lo que salió.';
  }

  return expected > invoiced ? undefined : 'Si facturaste de menos, tiene que ser mayor que lo que salió.';
}

/** Si la nota anuló la factura entera: recién ahí una factura nueva no cobra dos veces. */
export function annulsWholeInvoice(noteTotal: number, invoiceTotal: number): boolean {
  return new Big(noteTotal).eq(invoiceTotal);
}
