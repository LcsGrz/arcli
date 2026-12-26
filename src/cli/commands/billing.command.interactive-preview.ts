import { type BatchRows, rowOf } from '../../lib/text/batch-place';
import type { BillingDecidedItem } from '../../modules/billing/billing.emission';
import type { BillingPreviewItem } from '../../modules/billing/billing.preview';
import type { EmitDecisionSource } from '../../modules/emission/emit-decision';
import { type EmissionChoice, resolvePdfAfterConfirmation } from '../../modules/pdf/pdf-decision';
import { noticePanel, writeTerminalOutput } from '../../ui';
import type { CliArcaRuntime } from '../arca-runtime';
import { EmissionCancelledError } from '../emission-cancelled';
import { formatEmissionQuestion, NOTHING_EMITTED_NOTICE } from '../emission-texts';
import { reviewBatch } from '../interactive/batch-review';
import { createEmissionIssuer, type EmissionIssuer } from '../interactive/issuer';
import { isInteractiveTerminal } from '../interactive-terminal';
import { isPromptCancellation } from '../prompt-cancellation';

import { formatBillingOutputs } from './billing.command.output';
import { confirmEmissionOrNotify } from './confirm-emission';

export interface InteractiveBillingPreviewOutcome {
  /** La config con los datos del emisor completados antes de emitir. Sin haberlos pedido, no va: vale la de `runtime`. */
  readonly completedConfig?: CliArcaRuntime['config'];
  /**
   * Se eligió en la vista del lote de la terminal (que ya mostró el banner de testing): el resultado se recorre con la
   * misma vista. Sin ella (sin terminal, `--emitir`, un solo comprobante), el resultado sale todo seguido.
   */
  readonly batchViewShown: boolean;
  /**
   * Los lugares del lote, desde 1, que se sacaron en la vista del lote: no estan en `items`. Vacio si no se saco
   * ninguno.
   */
  readonly excluded: readonly number[];
  /** Los mismos, con lo que se respondio: los confirmados se emiten como los mostro la vista previa (ARQ-21). */
  readonly items: readonly BillingDecidedItem[];
  readonly previewShown: boolean;
  readonly proceed: boolean;
}

/**
 * Lo elegido en "¿Emitimos?" sobre los que se emiten. Esc cuenta como no, igual que en el modo interactivo. Si ningun
 * flag decidio el PDF, la pregunta tambien lo decide: despues de emitir no se pregunta nada mas. También la usa "Cargar
 * un archivo" del asistente.
 */
export function applyEmitDecision(
  items: readonly BillingPreviewItem[],
  choice: EmissionChoice,
  { currentWarnings }: Pick<EmissionIssuer, 'currentWarnings'>,
): BillingDecidedItem[] {
  return items.map((item) => ({
    ...item,
    confirmed: true,
    warnings: currentWarnings(item.warnings),
    input: { ...item.input, emit: true, pdf: resolvePdfAfterConfirmation(item.input.pdf, choice) },
  }));
}

/** Si hay alguien que confirme la emisión: sin flags de emisión, con algo sin emitir, en una terminal y sin --json. */
export function asksEmission(options: {
  readonly items: readonly BillingPreviewItem[];
  readonly modeSource: EmitDecisionSource;
  readonly runtime: Pick<CliArcaRuntime, 'outputJson'>;
}): boolean {
  return (
    options.modeSource === 'default' &&
    options.items.some(({ input }) => !input.emit) &&
    !options.runtime.outputJson &&
    isInteractiveTerminal()
  );
}

export async function runInteractiveBillingPreview(options: {
  /** Entro un array en `--cargar`: la vista previa lleva "· 1 de 1" igual que la emision. */
  readonly batch?: boolean;
  readonly items: readonly BillingPreviewItem[];
  readonly modeSource: EmitDecisionSource;
  /** La fila de cada lugar, si vino de una planilla. */
  readonly rows?: BatchRows;
  readonly runtime: CliArcaRuntime;
  readonly useRaw: boolean;
  readonly voucherLabel: string;
}): Promise<InteractiveBillingPreviewOutcome> {
  if (!asksEmission(options)) {
    return {
      batchViewShown: false,
      excluded: [],
      items: options.items,
      previewShown: false,
      proceed: true,
    };
  }

  const inBatchView = options.items.length > 1;
  const chosen = inBatchView ? await chooseFromBatch(options) : showPreview(options);
  // La vista del lote se borra al cerrarse: el resultado tiene que volver a mostrar el banner, los avisos y el recuadro
  // de cada uno. Con un comprobante solo, la vista previa quedo en pantalla.
  const previewShown = !inBatchView;

  if (!chosen) {
    return {
      batchViewShown: inBatchView,
      excluded: [],
      items: options.items,
      previewShown,
      proceed: false,
    };
  }

  const excluded = options.items.filter((item) => !chosen.includes(item)).map(({ index }) => index);
  const count = chosen.length;
  const { config } = options.runtime;
  const issuer = createEmissionIssuer(
    config,
    chosen.map(({ input }) => input),
  );
  const choice = await confirmEmissionOrNotify(
    formatEmissionQuestion(count > 1 ? `los ${count} comprobantes` : options.voucherLabel, options.runtime.environment),
    issuer,
  );

  if (!choice) {
    return {
      batchViewShown: inBatchView,
      excluded,
      items: chosen,
      previewShown,
      proceed: false,
    };
  }

  return {
    batchViewShown: inBatchView,
    ...(issuer.config() === config ? {} : { completedConfig: issuer.config() }),
    excluded,
    items: applyEmitDecision(chosen, choice, issuer),
    previewShown,
    proceed: true,
  };
}

/** Un comprobante solo (o un array de uno): su vista previa, como siempre. */
function showPreview(options: {
  readonly batch?: boolean;
  readonly items: readonly BillingPreviewItem[];
  readonly rows?: BatchRows;
  readonly runtime: CliArcaRuntime;
  readonly useRaw: boolean;
}): readonly BillingPreviewItem[] {
  writeTerminalOutput(
    formatBillingOutputs(
      options.items.map(({ preview }) => preview),
      {
        batch: options.batch,
        environment: options.runtime.environment,
        positions: options.batch
          ? options.items.map(({ index }) => ({
              index,
              row: rowOf(index, options.rows),
              total: options.items.length,
            }))
          : undefined,
        raw: options.useRaw,
      },
    ),
  );

  return options.items;
}

/**
 * Un lote: la vista del lote, un comprobante por vez, donde se sacan los que no se emiten. Esc no emite nada, como
 * "No" en "¿Emitimos?", y Ctrl+C corta igual.
 */
async function chooseFromBatch(options: {
  readonly items: readonly BillingPreviewItem[];
  readonly rows?: BatchRows;
  readonly runtime: CliArcaRuntime;
  readonly useRaw: boolean;
}): Promise<readonly BillingPreviewItem[] | undefined> {
  let indexes: Awaited<ReturnType<typeof reviewBatch>>;

  try {
    indexes = await reviewBatch({
      environment: options.runtime.environment,
      items: options.items,
      raw: options.useRaw,
      rows: options.rows,
    });
  } catch (error) {
    throw isPromptCancellation(error) ? new EmissionCancelledError() : error;
  }

  // Sin `editable`, la vista del comando no edita: solo devuelve los marcados o `false`.
  if (!indexes || 'edit' in indexes) {
    writeTerminalOutput(noticePanel(NOTHING_EMITTED_NOTICE, 'muted'));

    return undefined;
  }

  const chosen = indexes;

  return options.items.filter(({ index }) => chosen.includes(index));
}
