import { joinWithAnd } from '../../lib/text/join-with-and';
import { upperFirst } from '../../lib/text/title-case';
import { usedDescription } from '../../modules/billing/billing.items';
import { isPassportNameNeeded } from '../../modules/billing/billing.passport-name';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { type BillingExecutionResult, commandTypeOf } from '../../modules/billing/billing.types.internal';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import {
  type EmailableResult,
  type EmailableVoucher,
  type EmailDeliveryPorts,
  sendVoucherEmails,
} from '../../modules/email/email-delivery';
import { openVoucherDraft } from '../../modules/email/email-draft';
import { formatOpenedDraft } from '../../modules/email/email-outcome.presenter';
import { emailRetryAdvice } from '../../modules/email/email-retry';
import type { IssuedVoucherRef } from '../../modules/pdf/issued-command';
import { interruptedPdfError } from '../../modules/pdf/pdf.errors';
import { PDF_QUESTION } from '../../modules/pdf/pdf.presenter';
import { answerPdfDecisions, canHavePdf, decidePdfs, type PdfDecision } from '../../modules/pdf/pdf-decision';
import { billingPdfVoucher, generatePdfs, type PdfExporter } from '../../modules/pdf/pdf-generation';
import { withPdfRetry } from '../../modules/pdf/pdf-retry';
import { exportPdfCorrection } from '../../modules/vouchers/voucher-record-correction';
import { mailDrafter } from '../../services/email/mail-draft';
import { createPdfFileExporter } from '../../services/pdf/pdf-file-exporter';
import { type PdfRenderer, pdfRenderer } from '../../services/pdf/pdf-renderer';
import { writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import { completeIssuer } from '../interactive/issuer';
import { confirm, isPromptCancellation } from '../interactive/prompts';
import { type DeliveryInterruption, isCutting, type WhileAskingOptions } from '../interruption';
import { type CorrectableRecords, correctRecordAfterPdf } from '../record-correction';
import { startSpinner } from '../spinner';
import { emailDeliveryPorts } from '../voucher-email';

/** @internal Exportado para los tests. */
export const PDF_ONLY_FLAGS_WARNING =
  '`--descripcion`, `--condicion-venta`, `--receptor-nombre` y `--receptor-domicilio` solo se usan en el PDF; no se generó ninguno.';

export interface PdfStepDependencies {
  /** Pide los datos del emisor que faltan cuando se dice que sí al PDF después de emitir. */
  readonly completeIssuer?: (config: ArcliConfig) => Promise<ArcliConfig>;
  readonly confirm: (message: string, yesLabel: string, noLabel?: string) => Promise<boolean>;
  /** Con qué se mandan los emails pedidos, una vez hechos los PDF. */
  readonly email: (config: ArcliConfig) => EmailDeliveryPorts;
  /** Una señal deja de esperar el PDF. Sin esto (el asistente), corta como siempre. */
  readonly interruption?: DeliveryInterruption;
  readonly renderer: () => PdfRenderer;
  readonly resolveFolder: (config: ArcliConfig) => string;
}

export const defaultPdfStepDependencies: PdfStepDependencies = {
  completeIssuer: (config) => completeIssuer(config),
  confirm: (message, yesLabel, noLabel) => confirm(message, yesLabel, noLabel),
  email: emailDeliveryPorts,
  renderer: () => pdfRenderer,
  resolveFolder: (config) => {
    return withConfigService((service) => {
      return service.resolvePdfFolder(config);
    });
  },
};

/** El comprobante ya se emitio: Ctrl+C en una pregunta del PDF es "No", no un error del comando. */
export function withCancellationAsNo(deps: PdfStepDependencies): PdfStepDependencies {
  return {
    ...deps,
    confirm: async (...args) => {
      try {
        return await deps.confirm(...args);
      } catch (error) {
        if (isPromptCancellation(error)) {
          return false;
        }

        throw error;
      }
    },
  };
}

/**
 * Los de siempre, con las señales atajadas salvo en las preguntas. Ya cortado no se pregunta: es "No". `asking`, lo que
 * se escribe si una señal corta mientras se pregunta.
 */
export function interruptiblePdfSteps(
  interruption: DeliveryInterruption,
  asking: WhileAskingOptions = {},
): PdfStepDependencies {
  const deps = defaultPdfStepDependencies;

  // Ya se está cortando (dos señales antes de entregar, por ejemplo mientras se guardaba): no se pregunta ni se genera.
  if (isCutting()) {
    return withoutGeneratingPdfs(deps);
  }

  return {
    ...deps,
    completeIssuer: async (config) => (await interruption.whileAsking(() => completeIssuer(config), asking)) ?? config,
    confirm: async (...args) => (await interruption.whileAsking(() => deps.confirm(...args), asking)) ?? false,
    interruption,
  };
}

/** Se esta cortando por una señal: no se pregunta ni se genera, y cada PDF elegido sale como no generado. */
export function withoutGeneratingPdfs(deps: PdfStepDependencies): PdfStepDependencies {
  return {
    ...deps,
    confirm: async () => false,
    renderer: () => {
      throw interruptedPdfError();
    },
  };
}

export interface PdfStepOptions {
  readonly config: ArcliConfig;
  /** Alineados con `results`. */
  readonly inputs: readonly BillingCommandInput[];
  /** Hay alguien para responder preguntas: terminal interactiva y sin --json. */
  readonly interactive: boolean;
  /** Para dejar guardado el emisor que se complete al decir que sí al PDF, después de emitir. */
  readonly records?: CorrectableRecords;
  readonly results: readonly BillingExecutionResult[];
}

type PdfOnlyField = 'pdfDescription' | 'receiverAddress' | 'receiverName' | 'saleCondition';

/** Cada dato que solo va en el PDF, con su flag y su clave del JSON de `--cargar`, en el orden del aviso. */
const PDF_ONLY_FIELDS: ReadonlyArray<{ readonly field: PdfOnlyField; readonly flag: string; readonly key: string }> = [
  { field: 'pdfDescription', flag: '--descripcion', key: 'descripcion' },
  { field: 'saleCondition', flag: '--condicion-venta', key: 'condicionVenta' },
  { field: 'receiverName', flag: '--receptor-nombre', key: 'receptorNombre' },
  { field: 'receiverAddress', flag: '--receptor-domicilio', key: 'receptorDomicilio' },
];

/**
 * Datos que solo van en el PDF y pasó quien factura; lo que completó el padrón o un valor habitual del cliente guardado
 * no cuenta.
 */
function pdfOnlyFields(input: BillingCommandInput | undefined): PdfOnlyField[] {
  const fromPadron = input?.receiverFromPadron ?? [];
  const fromSavedClient: readonly string[] = input?.fromSavedClient ?? [];

  return PDF_ONLY_FIELDS.flatMap(({ field }) => {
    if (fromSavedClient.includes(field)) {
      return [];
    }

    const passed =
      field === 'receiverName'
        ? // En una B con pasaporte también va al Libro IVA.
          Boolean(input?.receiverName && !isPassportNameNeeded(input)) && !fromPadron.includes('name')
        : field === 'receiverAddress'
          ? Boolean(input?.receiverAddress) && !fromPadron.includes('address')
          : field === 'pdfDescription'
            ? // Con ítems no va tampoco en el PDF, y ya se avisó.
              Boolean(input && usedDescription(input))
            : Boolean(input?.[field]);

    return passed ? [field] : [];
  });
}

/**
 * El aviso de los datos que solo van en el PDF cuando no se generó ninguno. Con flags es el de siempre; si alguno
 * vino del JSON de `--cargar`, nombra esas claves y no los flags.
 *
 * @internal Exportado para los tests.
 */
export function pdfOnlyDataWarning(input: BillingCommandInput | undefined): string | undefined {
  const fields = pdfOnlyFields(input);
  const fromFile = fields.filter((field) => input?.fromFile?.includes(field));

  if (fields.length === 0) {
    return undefined;
  }

  if (fromFile.length === 0) {
    return PDF_ONLY_FLAGS_WARNING;
  }

  const flags = PDF_ONLY_FIELDS.filter(({ field }) => fields.includes(field) && !fromFile.includes(field)).map(
    ({ flag }) => `\`${flag}\``,
  );
  const keys = PDF_ONLY_FIELDS.filter(({ field }) => fromFile.includes(field)).map(({ key }) => `"${key}"`);
  const keysLabel = `${keys.length === 1 ? 'la clave' : 'las claves'} ${joinWithAnd(keys)} del JSON de \`--cargar\``;
  const subject = flags.length > 0 ? `${joinWithAnd(flags)} y ${keysLabel}` : keysLabel;

  const verb = fields.length === 1 ? 'se usa' : 'se usan';

  return `${upperFirst(subject)} solo ${verb} en el PDF; no se generó ninguno.`;
}

/** La pregunta del PDF, una sola para todos los que hay que preguntar. */
export async function confirmPdfs(
  decisions: readonly PdfDecision[],
  deps: PdfStepDependencies,
): Promise<ReturnType<typeof answerPdfDecisions>> {
  const pending = decisions.filter((decision) => decision === 'preguntar').length;

  if (pending === 0) {
    return answerPdfDecisions(decisions, false);
  }

  const accepted = await deps.confirm(
    pending === 1 ? PDF_QUESTION.message : `¿Generamos los PDFs de los ${pending} comprobantes?`,
    pending === 1 ? PDF_QUESTION.yes : 'Sí, generar los PDFs',
    PDF_QUESTION.no,
  );

  return answerPdfDecisions(decisions, accepted);
}

/**
 * La config del PDF: si alguno se eligió recién en la pregunta de después de emitir, con los datos del emisor que
 * faltaban. Con Esc o Ctrl+C queda como estaba, y el PDF sale con su error.
 */
export async function completeIssuerAfterAsking(
  config: ArcliConfig,
  decisions: readonly PdfDecision[],
  answers: readonly PdfDecision[],
  deps: PdfStepDependencies,
): Promise<ArcliConfig> {
  const accepted = decisions.some((decision, index) => decision === 'preguntar' && answers[index] === 'generar');

  if (!accepted || !deps.completeIssuer) {
    return config;
  }

  try {
    return await deps.completeIssuer(config);
  } catch (error) {
    if (isPromptCancellation(error)) {
      return config;
    }

    throw error;
  }
}

/** Gira mientras dura `run`; al cortar se detiene enseguida, antes de que se escriba nada. */
async function withStepSpinner<T>(text: string, deps: PdfStepDependencies, run: () => Promise<T>): Promise<T> {
  const spinner = startSpinner(text);
  const signal = deps.interruption?.signal;
  const stop = () => spinner?.stop();

  signal?.addEventListener('abort', stop, { once: true });

  try {
    return await run();
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
  }
}

function withSpinner(exporter: PdfExporter, deps: PdfStepDependencies): PdfExporter {
  return { export: (...args) => withStepSpinner('Generando PDF...', deps, () => exporter.export(...args)) };
}

/** El exportador que usa `generatePdfs`, con la carpeta de la config y un spinner por PDF. */
export function createPdfExporter(config: ArcliConfig, deps: PdfStepDependencies): PdfExporter {
  return withSpinner(
    createPdfFileExporter({
      folder: deps.resolveFolder(config),
      renderer: deps.renderer(),
      signal: deps.interruption?.signal,
    }),
    deps,
  );
}

/** Manda por email los que lo pidieron, de cualquier familia, con su PDF ya hecho. Nunca lanza. */
export async function attachEmails<R extends EmailableResult>(
  vouchers: ReadonlyArray<EmailableVoucher<R>>,
  config: ArcliConfig,
  deps: PdfStepDependencies,
): Promise<R[]> {
  if (!vouchers.some(({ result }) => result.email)) {
    return vouchers.map(({ result }) => result);
  }

  const ports = deps.email(config);

  return sendVoucherEmails({
    config,
    ports: {
      ...ports,
      sender: {
        send: (account, message, signal) =>
          withStepSpinner(`Mandando el email a ${message.to.join(', ')}...`, deps, () =>
            ports.sender.send(account, message, signal),
          ),
      },
    },
    signal: deps.interruption?.signal,
    vouchers,
  });
}

/** Con qué comando se vuelve a hablar de un comprobante recién emitido. */
const issuedRefOf = (result: BillingExecutionResult): IssuedVoucherRef => ({
  environment: result.environment,
  number: result.voucherNumber ?? result.response.arcaNumber,
  pointOfSale: result.payload.PtoVta,
  shortcut: commandTypeOf(result),
});

/** El borrador de un comprobante con su PDF, en el programa de correo, y qué falta hacer. Lanza si no se abre. */
export async function openDraft<R extends EmailableResult>(
  item: EmailableVoucher<R>,
  config: ArcliConfig,
  deps: PdfStepDependencies,
): Promise<void> {
  const signal = deps.interruption?.signal;
  const draft = await withStepSpinner('Abriendo el borrador...', deps, () =>
    openVoucherDraft({ config, drafter: mailDrafter, item, signal }),
  );

  writeTerminalOutput(formatOpenedDraft(draft));
}

/** Un comprobante recién emitido de A, B, C, FCE o un recibo, como lo manda `attachEmails`. */
export function billingEmailable(
  result: BillingExecutionResult,
  input: BillingCommandInput,
  config: ArcliConfig,
): EmailableVoucher<BillingExecutionResult> {
  return {
    advice: emailRetryAdvice(issuedRefOf(result), input.emailSubject),
    result,
    subject: input.emailSubject,
    voucher: () => billingPdfVoucher(result, input, config),
  };
}

/**
 * Genera los PDFs de los comprobantes emitidos y manda los emails pedidos. Nunca lanza: el comprobante ya esta emitido, asi que un
 * error del PDF se devuelve en `pdf.error` y no cambia el codigo de salida.
 */
export async function attachPdfs(
  options: PdfStepOptions,
  defaultDeps: PdfStepDependencies = defaultPdfStepDependencies,
): Promise<BillingExecutionResult[]> {
  const deps = withCancellationAsNo(defaultDeps);
  const { inputs, interactive, results } = options;
  // `inputs` esta alineado con `results`: si falta uno, es un error de quien llama.
  const inputOf = (index: number): BillingCommandInput => {
    const input = inputs[index];

    if (!input) {
      throw new Error(`Falta la entrada del comprobante ${index + 1} para su PDF.`);
    }

    return input;
  };
  const planned = decidePdfs({
    interactive,
    mode: options.config.pdf,
    vouchers: results.map((result, index) => ({ flag: inputs[index]?.pdf, result })),
  });
  const decisions = await confirmPdfs(planned, deps);
  const config = await completeIssuerAfterAsking(options.config, planned, decisions, deps);
  // Hay una decision por resultado: se recorren los resultados para no buscarlos por indice.
  const targets = results.flatMap((result, index) => (decisions[index] === 'generar' ? [{ index, result }] : []));
  const outcomes = await generatePdfs({
    config,
    createExporter: () => createPdfExporter(config, deps),
    signal: deps.interruption?.signal,
    vouchers: targets.map(({ index, result }) => billingPdfVoucher(result, inputOf(index), config)),
  });

  if (config !== options.config) {
    for (const [position, { result }] of targets.entries()) {
      const outcome = outcomes[position];

      if (outcome && 'path' in outcome) {
        await correctRecordAfterPdf(
          options.records,
          { cae: result.response.cae ?? null, environment: result.environment, localRecord: result.localRecord },
          exportPdfCorrection(config),
        );
      }
    }
  }

  const withPdfs = results.map((result, index) => {
    const pdf = outcomes[targets.findIndex((target) => target.index === index)];

    if (pdf) {
      return { ...result, pdf: withPdfRetry(pdf, issuedRefOf(result)) };
    }

    // Avisa que esos datos no quedaron en ningun lado: ARCA no los recibe.
    const warning = canHavePdf(result) ? pdfOnlyDataWarning(inputs[index]) : undefined;

    if (warning) {
      return { ...result, warnings: [...(result.warnings ?? []), warning] };
    }

    return result;
  });

  return attachEmails(
    withPdfs.map((result, index) => billingEmailable(result, inputOf(index), config)),
    config,
    deps,
  );
}
