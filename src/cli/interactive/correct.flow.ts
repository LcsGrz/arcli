import { EXPORT_VOUCHER_KIND, type ExportVoucherKind } from '../../modules/catalog/export-kinds';
import { formatMoneyLabel } from '../../modules/catalog/labels';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { formatVoucherLabel } from '../../modules/catalog/voucher-names';
import {
  annulsWholeInvoice,
  canComputeDifference,
  canPrefillNewInvoice,
  type CorrectionPlan,
  correctionPlan,
  type CorrectionProblem,
  type InvoiceChange,
} from '../../modules/interactive/correction';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../modules/vouchers/voucher-history';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { isPromptCancellation } from '../prompt-cancellation';

import { actionChoice } from './action-choice';
import type { EmissionResult } from './emission-closing';
import { chooseStep } from './prompts';

/** Lo que un flujo de nota o de factura le cuenta a la corrección. */
export interface CorrectionFollowUp {
  /**
   * En qué va la emisión, con los totales con que salió: el de la nota y el de la factura asociada, como quedó después de
   * verificarla en ARCA.
   */
  readonly onResult: (result: EmissionResult, totals: { readonly invoice?: number; readonly note?: number }) => void;
  readonly nothingEmitted?: string;
}

/** La factura que se corrige y cómo se emite lo que hace falta: cada flujo es el de siempre. */
export interface CorrectionTarget {
  readonly invoiceKind: ExportVoucherKind | VoucherKindDefinition;
  /** La nota que ajusta la factura, de crédito o de débito. */
  readonly noteKind: (plan: CorrectionPlan) => ExportVoucherKind | VoucherKindDefinition;
  readonly pointOfSale: number;
  readonly number: number;
  readonly total: number;
  readonly currency: string | undefined;
  /** Los de A, B y C, para saber si la diferencia se puede calcular; la E no lleva IVA. */
  readonly voucher?: IssuedVoucher;
  /**
   * Corre `run` con la sesión lista para emitir (el punto de venta, si la config no tiene). La nota y la factura nueva
   * salen por el mismo. BACK si se volvió sin emitir.
   */
  readonly withSession: (run: (flows: CorrectionFlows) => Promise<Back | void>) => Promise<Back | void>;
}

export interface CorrectionFlows {
  readonly note: (plan: CorrectionPlan, followUp: CorrectionFollowUp) => Promise<Back | void>;
  /** La factura nueva, con todo copiado menos lo que se corrige. */
  readonly newInvoice: (change: InvoiceChange, followUp: CorrectionFollowUp) => Promise<Back | void>;
}

const PROBLEM_LABELS: Record<CorrectionProblem, string> = {
  'de-mas': 'Facturé de más',
  'de-menos': 'Facturé de menos',
  cliente: 'El cliente está mal',
  detalle: 'El concepto o el detalle está mal',
  'no-correspondia': 'No tenía que facturar',
};

const NEW_INVOICE_WORDS: Record<InvoiceChange, string> = {
  cliente: 'el cliente correcto',
  detalle: 'el concepto o el detalle corregido',
};

const EMIT_NEW = '¿Hacemos ahora la factura nueva?';

function explanation(problem: CorrectionProblem, note: string, isExport: boolean): string {
  const annul = `Va una ${note} por el total: anula la factura, porque una factura emitida no se puede borrar ni cambiar.`;

  switch (problem) {
    case 'de-mas':
      return `Va una ${note} por la diferencia: descuenta lo que facturaste de más. La factura queda como está.`;
    case 'de-menos':
      return `Va una ${note} por la diferencia: suma lo que faltó cobrar. La factura queda como está.`;
    case 'no-correspondia':
      return `${annul} No hace falta nada más.`;
    case 'cliente':
      return isExport
        ? `${annul} Después, la factura nueva la hacés desde "Emitir factura", con el cliente correcto.`
        : `${annul} Después va la factura nueva, con el cliente correcto.`;
    case 'detalle':
      return `${annul} Después va la factura nueva, con ${NEW_INVOICE_WORDS.detalle}.`;
  }
}

async function askProblem(
  problems: readonly CorrectionProblem[],
  previous: CorrectionProblem | undefined,
): Promise<Back | CorrectionProblem> {
  return chooseStep<CorrectionProblem>(
    '¿Qué salió mal?',
    problems.map((value) => ({ name: PROBLEM_LABELS[value], value })),
    previous,
  );
}

/** Dónde se hace la factura nueva si no se hace ahora. "Repetir" copia el cliente: con otro, no sirve. */
function howToFollow(change: InvoiceChange, original: string): string {
  return change === 'cliente'
    ? 'Hacela desde "Emitir factura", con el cliente correcto.'
    : `Hacela desde "Emitir factura", o desde "Mis comprobantes", ${original}, "Repetirlo" si el concepto está bien.`;
}

/**
 * "Corregirla": pregunta qué salió mal, dice qué va y corre el flujo de la nota; si anula para hacer otra factura, la
 * ofrece solo si la nota salió entera y con CAE. Cada una tiene su vista previa y su "¿Emitimos?". Si se corta o se
 * cancela después de emitir algo, dice qué salió y qué falta. BACK si se vuelve sin haber emitido nada.
 */
export async function runCorrectionFlow(
  target: CorrectionTarget,
  problems: readonly CorrectionProblem[],
): Promise<Back | void> {
  const isExport = target.invoiceKind.arcaType === EXPORT_VOUCHER_KIND.arcaType;
  const original = `la ${formatVoucherLabel(target.invoiceKind)} ${formatVoucherNumber(target.pointOfSale, target.number)}`;
  let problem: CorrectionProblem | undefined;

  for (;;) {
    const answer = await askProblem(problems, problem);

    if (answer === BACK) {
      return BACK;
    }

    problem = answer;

    const plan = correctionPlan(problem);
    const noteName = formatVoucherLabel(target.noteKind(plan));

    writeTerminalOutput(noticePanel(explanation(problem, noteName, isExport), 'info'));

    if (
      !plan.annuls &&
      target.voucher &&
      target.invoiceKind.letter !== 'e' &&
      !canComputeDifference(target.voucher, target.invoiceKind.letter)
    ) {
      writeTerminalOutput(
        noticePanel(
          'Con los importes de esta factura no se puede calcular la diferencia: el monto de la nota lo escribís vos.',
          'muted',
        ),
      );
    }

    if ((await correct(target, plan, { isExport, noteName, original })) !== BACK) {
      return;
    }
  }
}

interface Names {
  readonly isExport: boolean;
  readonly noteName: string;
  readonly original: string;
}

const NOT_SENT: EmissionResult = { kind: 'not-sent' };

const emittedNumber = (result: EmissionResult & { readonly kind: 'emitted' }): string =>
  formatVoucherNumber(result.pointOfSale, result.number);

/** Lo que falta de la factura nueva, con la nota ya emitida. Se manda a hacerla solo si se sabe que no salió ni quedó pendiente. */
function invoiceProgress(invoice: EmissionResult, change: InvoiceChange, original: string): string {
  switch (invoice.kind) {
    case 'emitted':
      return `La factura nueva salió con el número ${emittedNumber(invoice)}.`;
    case 'in-doubt':
      return 'No sabemos si la factura nueva salió: antes de hacerla, fijate en "Mis comprobantes" y en "Pendientes".';
    case 'pending':
      return 'La factura nueva quedó en "Pendientes": emitila desde ahí, no la hagas de nuevo.';
    case 'not-sent':
      return `Falta la factura nueva. ${howToFollow(change, original)}`;
  }
}

/** Qué salió y qué falta, cuando la corrección termina sin todo emitido o se corta. Sin nada que contar, `undefined`. */
function correctionProgress(
  results: { readonly annulled: boolean; readonly invoice: EmissionResult; readonly note: EmissionResult },
  change: InvoiceChange | undefined,
  { noteName, original }: Names,
): string | undefined {
  const { annulled, invoice, note } = results;

  switch (note.kind) {
    case 'not-sent':
      return change ? 'La nota no salió: la factura queda como está y no hacemos la factura nueva.' : undefined;
    case 'in-doubt':
      return `No sabemos si la ${noteName} salió: antes de corregir de nuevo, fijate en "Mis comprobantes" y en "Pendientes".${change ? ' No hacemos la factura nueva.' : ''}`;
    case 'pending':
      return `La ${noteName} quedó en "Pendientes": emitila desde ahí, no la hagas de nuevo.${change ? ` Cuando salga, falta la factura nueva. ${howToFollow(change, original)}` : ''}`;
    case 'emitted':
      return [
        `Se emitió la ${noteName} ${emittedNumber(note)}.`,
        ...(annulled
          ? [`${original.replace(/^la/, 'La')} ya quedó anulada: no hace falta volver a elegir "Corregirla".`]
          : []),
        ...(change ? [invoiceProgress(invoice, change, original)] : []),
      ].join(' ');
  }
}

async function correct(target: CorrectionTarget, plan: CorrectionPlan, names: Names): Promise<Back | void> {
  const { isExport } = names;
  const { newInvoice: change } = plan;
  let note: EmissionResult = NOT_SENT;
  let invoice: EmissionResult = NOT_SENT;
  let noteTotal = 0;
  let invoiceTotal = target.total;
  // La nota la anuló entera: solo entonces una factura nueva no cobra dos veces.
  const annulled = (): boolean => plan.annuls && annulsWholeInvoice(noteTotal, invoiceTotal);
  const progress = (): string | undefined => correctionProgress({ annulled: annulled(), invoice, note }, change, names);
  const writeProgress = (prefix = ''): void => {
    const text = progress();

    if (text) {
      writeTerminalOutput(noticePanel(`${prefix}${text}`, note.kind === 'not-sent' ? 'muted' : 'warning'));
    }
  };

  try {
    return await target.withSession(async (flows) => {
      const back = await flows.note(plan, {
        onResult: (result, totals) => {
          note = result;
          noteTotal = totals.note ?? 0;
          invoiceTotal = totals.invoice ?? target.total;
        },
      });

      if (back === BACK) {
        return BACK;
      }

      // Sin factura nueva, con la nota emitida o dejada sin emitir ya está todo dicho.
      if (!change && (note.kind === 'emitted' || note.kind === 'not-sent')) {
        return undefined;
      }

      if (!change || note.kind !== 'emitted') {
        writeProgress();

        return undefined;
      }

      if (!annulled()) {
        writeTerminalOutput(
          noticePanel(
            `Se emitió la ${names.noteName} ${emittedNumber(note)}. Fue por ${formatMoneyLabel(noteTotal, target.currency)} y la factura, por ${formatMoneyLabel(invoiceTotal, target.currency)}: no la anula entera, así que no hacemos la factura nueva para no cobrar dos veces.`,
            'warning',
          ),
        );

        return undefined;
      }

      if (canPrefillNewInvoice(change, isExport)) {
        for (;;) {
          const wants = await chooseStep(
            EMIT_NEW,
            [actionChoice('check', 'Sí, hacerla ahora', true), actionChoice('cross', 'No, la hago después', false)],
            true,
          );

          if (wants !== true) {
            break;
          }

          const result = await flows.newInvoice(change, {
            nothingEmitted: 'La factura nueva no se emitió.',
            onResult: (outcome) => {
              invoice = outcome;
            },
          });

          if (result !== BACK) {
            break;
          }
        }
      }

      if (invoice.kind !== 'emitted') {
        writeProgress();
      }

      return undefined;
    });
  } catch (error) {
    const cancelled = isPromptCancellation(error);
    const nothingOut = note.kind === 'not-sent';

    writeProgress(cancelled && !nothingOut ? 'Cancelado. ' : '');

    // Cancelar con algo afuera no puede terminar en "No se emitió nada": ya se dijo qué hay.
    if (cancelled && !nothingOut) {
      return undefined;
    }

    throw error;
  }
}
