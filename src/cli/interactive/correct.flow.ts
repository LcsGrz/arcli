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
import type { AuthorizedVoucher } from './emission-closing';
import { chooseStep } from './prompts';

/** Lo que un flujo de nota o de factura le cuenta a la corrección. */
export interface CorrectionFollowUp {
  /** ARCA la autorizó, con su número. */
  readonly onAuthorized: (voucher: AuthorizedVoucher & { readonly total: number }) => void;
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
        noticePanel('La factura mezcla distintos IVA o importes: el monto de la nota lo escribís vos.', 'muted'),
      );
    }

    if ((await correct(target, plan, { isExport, noteName, original })) !== BACK) {
      return;
    }
  }
}

async function correct(
  target: CorrectionTarget,
  plan: CorrectionPlan,
  names: { readonly isExport: boolean; readonly noteName: string; readonly original: string },
): Promise<Back | void> {
  const { isExport, noteName, original } = names;
  const { newInvoice: change } = plan;
  let note: (AuthorizedVoucher & { readonly total: number }) | undefined;
  let invoice: AuthorizedVoucher | undefined;
  const emittedNote = (voucher: AuthorizedVoucher) =>
    `Se emitió la ${noteName} ${formatVoucherNumber(voucher.pointOfSale, voucher.number)}.`;
  /** Qué salió y qué falta, cuando la corrección termina sin la factura nueva o se corta. */
  const progress = (): string => {
    if (!note) {
      return '';
    }

    if (!change) {
      return emittedNote(note);
    }

    return invoice
      ? `${emittedNote(note)} La factura nueva salió con el número ${formatVoucherNumber(invoice.pointOfSale, invoice.number)}.`
      : `${emittedNote(note)} Falta la factura nueva. ${howToFollow(change, original)}`;
  };

  try {
    return await target.withSession(async (flows) => {
      const back = await flows.note(plan, {
        onAuthorized: (voucher) => {
          note = voucher;
        },
      });

      if (back === BACK) {
        return BACK;
      }

      if (!change) {
        return undefined;
      }

      if (!note) {
        writeTerminalOutput(
          noticePanel('La nota no salió: la factura queda como está y no hacemos la factura nueva.', 'muted'),
        );

        return undefined;
      }

      if (!annulsWholeInvoice(note.total, target.total)) {
        writeTerminalOutput(
          noticePanel(
            `${emittedNote(note)} Fue por ${formatMoneyLabel(note.total, target.currency)} y la factura, por ${formatMoneyLabel(target.total, target.currency)}: no la anula entera, así que no hacemos la factura nueva para no cobrar dos veces.`,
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
            onAuthorized: (voucher) => {
              invoice = voucher;
            },
          });

          if (result !== BACK) {
            break;
          }
        }
      }

      if (!invoice) {
        writeTerminalOutput(noticePanel(progress(), 'warning'));
      }

      return undefined;
    });
  } catch (error) {
    if (note) {
      const cancelled = isPromptCancellation(error);

      writeTerminalOutput(noticePanel(cancelled ? `Cancelado. ${progress()}` : progress(), 'warning'));

      // Cancelar no puede terminar en "No se emitió nada": ya se dijo qué salió.
      if (cancelled) {
        return;
      }
    } else if (change) {
      writeTerminalOutput(
        noticePanel(
          isPromptCancellation(error)
            ? 'La factura queda como está y no hacemos la factura nueva.'
            : 'No hacemos la factura nueva. Antes de volver a intentar, fijate en "Mis comprobantes" si la nota salió.',
          'warning',
        ),
      );
    }

    throw error;
  }
}
