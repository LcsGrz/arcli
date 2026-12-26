import {
  attentionNoticesPanel,
  attentionPanel,
  dataPanel,
  errorListPanel,
  ticketPanel,
  tipPanel,
} from '../../ui/components';
import { renderKeyValueRows, renderObject, resolveKeyValueLabelWidth, toneText, uiSymbol } from '../../ui/primitives';
import { formatArcaMessages, formatResponseCountRows } from '../catalog/labels';
import { emissionBanner } from '../emission/emission-banner';

/** El lugar del comprobante en un lote de `--cargar`: va en el título del recuadro ("Factura A · 3 de 7"). */
export interface BatchPosition {
  /** Desde 1. */
  readonly index: number;
  /** La fila de la planilla, si vino de una: va en lugar de contar. */
  readonly row?: number;
  readonly total: number;
}

export interface VoucherTextOptions {
  /**
   * `false`: sin el banner (testing y con qué CUIT), porque quien llama lo muestra una sola vez arriba de varios comprobantes (un
   * lote). Por defecto, en testing va arriba del comprobante.
   */
  readonly banner?: boolean;
  readonly batchPosition?: BatchPosition;
  readonly environment?: 'produccion' | 'testing';
  /**
   * El pie de la vista previa, en lugar de "SIN EMITIR": en la vista del lote, "SE EMITIRÁ" o "NO SE EMITIRÁ", según
   * esté marcado.
   */
  readonly previewFooter?: string;
  readonly previewShown?: boolean;
  readonly raw?: boolean;
  /**
   * Los avisos van debajo del comprobante, no arriba: en el resultado de un lote, cada uno lleva lo suyo debajo de su
   * recuadro.
   */
  readonly warningsBelow?: boolean;
}

/** Lo que muestra cualquier comprobante en la terminal: A, B, C, FCE, recibo y la factura E de exportación. */
export interface VoucherTextParts {
  readonly dryRun: boolean;
  readonly environment?: 'produccion' | 'testing';
  /** Las tablas de la vista previa. */
  readonly preview: readonly string[];
  /** La respuesta cruda, solo con `--bruto`. */
  readonly raw: () => unknown;
  readonly response: {
    readonly errors: readonly unknown[];
    readonly events: readonly unknown[];
    readonly observaciones: readonly string[];
    readonly status: 'aprobado' | 'observado' | 'previsualizacion' | 'rechazado';
    readonly suggestions: readonly string[];
  };
  /** CAE, vencimiento, número e importe: el resumen del resultado. */
  readonly summary: ReadonlyArray<readonly [string, string | number | undefined]>;
  readonly title: string;
  readonly warnings: readonly string[];
  /** De `warnings`, los que aparecieron al emitir: se muestran aunque la vista previa ya se haya mostrado. */
  readonly warningsOnEmission?: readonly string[];
}

const STATUS_FOOTERS = {
  aprobado: { label: 'APROBADO', tone: 'success' },
  observado: { label: 'OBSERVADO', tone: 'warning' },
  previsualizacion: { label: 'SIN EMITIR', tone: 'warning' },
  rechazado: { label: 'RECHAZADO', tone: 'danger' },
} as const;

function bulletList(items: readonly string[]): string {
  return items.map((item) => `${uiSymbol('bullet')} ${item}`).join('\n');
}

function numberedList(items: readonly string[]): string {
  return items.map((item, index) => `${index + 1}. ${item}`).join('\n');
}

/** "Factura A · 3 de 7" o, de una planilla, "Factura A · Fila 5": el título con el lugar en el lote, el mismo en la vista previa y en la emisión. */
function formatBatchTitle(title: string, position?: BatchPosition): string {
  if (!position) {
    return title;
  }

  const place = position.row === undefined ? `${position.index} de ${position.total}` : `Fila ${position.row}`;

  return `${title} ${uiSymbol('separator')} ${place}`;
}

function previewPanel(parts: VoucherTextParts, options: VoucherTextOptions): string {
  return ticketPanel(
    formatBatchTitle(parts.title, options.batchPosition),
    parts.preview,
    parts.dryRun ? { footer: toneText(options.previewFooter ?? 'SIN EMITIR', 'warning') } : {},
  );
}

function resultPanel(parts: VoucherTextParts, options: VoucherTextOptions): string {
  const countRows = formatResponseCountRows(parts.response);
  const labelWidth = resolveKeyValueLabelWidth('ticket', [...parts.summary, ...countRows]);
  const rows = [
    ...renderKeyValueRows(parts.summary, { labelWidth, panel: 'ticket' }),
    ...(countRows.length > 0 ? ['', ...renderKeyValueRows(countRows, { labelWidth, panel: 'ticket' })] : []),
  ];
  const status = STATUS_FOOTERS[parts.response.status];

  return ticketPanel(formatBatchTitle(parts.title, options.batchPosition), rows, {
    footer: toneText(status.label, status.tone),
    tone: status.tone,
  });
}

/** Lo que ARCA devolvió además del resultado: observaciones, eventos, errores y sugerencias. */
function responsePanels(response: VoucherTextParts['response']): string[] {
  return [
    ...(response.observaciones.length > 0
      ? [attentionPanel('Observaciones', numberedList(response.observaciones))]
      : []),
    ...(response.events.length > 0 ? [attentionPanel('Eventos de ARCA', formatArcaMessages(response.events))] : []),
    ...(response.errors.length > 0 ? [errorListPanel('Errores', formatArcaMessages(response.errors))] : []),
    ...(response.suggestions.length > 0 ? [tipPanel('Sugerencias', bulletList(response.suggestions))] : []),
  ];
}

export function formatVoucherText(parts: VoucherTextParts, options: VoucherTextOptions = {}): string {
  // Con la vista previa ya mostrada (el modo interactivo la muestra antes de preguntar), no se repiten el banner de testing, sus
  // avisos ni el comprobante.
  const environment = options.environment ?? parts.environment;
  const notices = options.previewShown ? (parts.warningsOnEmission ?? []) : parts.warnings;
  const warnings = notices.length === 0 ? [] : [attentionNoticesPanel('Avisos', notices)];
  const [above, below] = options.warningsBelow ? [[], warnings] : [warnings, []];
  const lines = [
    ...(options.banner === false ? [] : emissionBanner(environment, { testing: !options.previewShown })),
    ...above,
  ];

  if (parts.dryRun) {
    return [...lines, previewPanel(parts, options), ...below].join('\n\n');
  }

  if (!options.previewShown) {
    lines.push(previewPanel(parts, options));
  }

  lines.push(resultPanel(parts, options), ...responsePanels(parts.response), ...below);

  // `--bruto` agrega la respuesta cruda al final; el resumen se muestra igual.
  if (options.raw) {
    lines.push(dataPanel('Respuesta bruta', renderObject(parts.raw())));
  }

  return lines.join('\n\n');
}
