import { joinWithAnd } from '../../lib/text/join-with-and';
import { attentionNoticesPanel, errorPanel, noticePanel, sheetPanel } from '../../ui/components';
import { pathLink, renderKeyValueRows, resolveKeyValueLabelWidth, supportsHyperlinks } from '../../ui/primitives';
import { DEFAULT_PDF_DESCRIPTION } from '../billing/pdf-description';
import { formatSaleCondition } from '../billing/sale-condition';
import { type ExportFreeText, exportFreeTextName, type ExportFreeTextValue } from '../export/export.free-texts';
import type { ExportPrintedNames } from '../export/export.types';

import type { IssuedExportPdf } from './issued-export-pdf';
import type { IssuedPdf, MissingPdfData } from './issued-pdf';
import { missingCharacterNotices } from './missing-characters';
import { BROWSER_KEY_NOTICE, describeOldPdfPlugin } from './old-pdf-plugin';
import type { PdfOutcome } from './pdf.types';

/** La pregunta del PDF de un comprobante, igual en los comandos y en el asistente. */
export const PDF_QUESTION = {
  message: '¿Generamos el PDF del comprobante?',
  no: 'No',
  yes: 'Sí, generar el PDF',
} as const;

/** Texto que sigue al comprobante emitido: la ruta del PDF, con lo que no pudo dibujar, o por que no se genero. */
export function formatPdfOutcomeAsText(outcome: PdfOutcome, label?: string): string {
  const prefix = label ? `${label}: ` : '';

  if ('path' in outcome) {
    // Con link alcanza la ruta corta (se abre con un clic); sin link, la completa para poder encontrarlo.
    const path = supportsHyperlinks() ? pathLink(outcome.path) : outcome.path;

    const notices = missingCharacterNotices(outcome);

    return [
      noticePanel(`${prefix}PDF guardado en ${path}`, 'success'),
      ...(notices.length > 0 ? [attentionNoticesPanel('Avisos', notices)] : []),
    ].join('\n');
  }

  const hint = ['El comprobante ya está emitido: solo faltó el PDF.', outcome.error.suggestion]
    .filter(Boolean)
    .join('\n');

  return errorPanel(`${prefix}PDF no generado`, outcome.error.message, [], hint);
}

/**
 * Quién muestra los avisos: `arcli pdf generar` nombra la opción para pasar cada dato; el asistente no tiene opciones y
 * ya lo preguntó.
 */
interface PdfNoticeOptions {
  readonly namesOptions: boolean;
}

function describeMissingData(
  data: MissingPdfData,
  config: IssuedPdf['config'],
  { namesOptions }: PdfNoticeOptions,
): string {
  switch (data) {
    case 'condicionVenta': {
      const used = formatSaleCondition(config.condicionVenta);

      return used
        ? `No se sabe con qué condición de venta se emitió: el PDF dice "${used}", la de la config.${namesOptions ? ' Si es otra, pasala con `--condicion-venta`.' : ''}`
        : `Falta la condición de venta${namesOptions ? ': pasala con `--condicion-venta`' : ''}.`;
    }
    case 'descripcion':
      return `Falta la descripción del comprobante: el PDF dice "${DEFAULT_PDF_DESCRIPTION}".${namesOptions ? ' Pasala con `--descripcion`.' : ''}`;
    case 'receptorDomicilio':
      return `Falta el domicilio del receptor${namesOptions ? ': pasalo con `--receptor-domicilio`' : ''}.`;
    case 'receptorNombre':
      return `Falta el nombre o razón social del receptor${namesOptions ? ': pasalo con `--receptor-nombre`' : ''}.`;
  }
}

/** Los avisos del PDF de uno ya emitido: lo que falta. */
export function describeIssuedPdf(
  { config, missing }: Pick<IssuedPdf, 'config' | 'missing'>,
  options: PdfNoticeOptions,
): string[] {
  return missing.map((data) => describeMissingData(data, config, options));
}

/** Antes de volver a preguntar en el asistente un texto que ARCA sí informó. */
export const DOUBTFUL_TEXTS_REASON =
  'ARCA cambia por "¿" algunas letras que no guarda. Fijate en lo que sigue: si falta alguna, escribilo de nuevo. Enter deja lo que está.';

const PRINTED_NAMES: Readonly<Record<keyof ExportPrintedNames, string>> = {
  associatedDate: 'la fecha del comprobante asociado',
  country: 'el nombre del país de destino',
  countryCuit: 'el del CUIT del país',
  currency: 'el de la moneda',
  units: 'el de la unidad de medida de un ítem',
};

/** Las opciones para pasar un texto; los demás no tienen. */
const EXPORT_TEXT_OPTIONS: Readonly<Partial<Record<ExportFreeText, string>>> = {
  clientAddress: '--receptor-domicilio',
  clientName: '--receptor-nombre',
  item: '--descripcion',
};

function describeDoubtfulText(text: ExportFreeTextValue, { namesOptions }: PdfNoticeOptions): string {
  // Con varios ítems no hay opción: `--descripcion` cambia uno solo.
  const several = text.item !== undefined && !text.item.only;
  const option = several ? undefined : EXPORT_TEXT_OPTIONS[text.field];
  const hint = option
    ? `Si falta alguna, pasá el texto correcto con \`${option}\`.`
    : 'No hay una opción para corregirlo.';

  const notice = `ARCA puede haber cambiado letras por "¿" en ${exportFreeTextName(text)}: el PDF dice "${text.value}".`;

  return namesOptions ? `${notice} ${hint}` : notice;
}

/** Los avisos del PDF de una E ya emitida: lo que falta y los textos que ARCA puede haber cambiado. */
export function describeIssuedExportPdf(
  {
    config,
    doubtful,
    missingNames,
    missingTexts,
  }: Pick<IssuedExportPdf, 'config' | 'doubtful' | 'missingNames' | 'missingTexts'>,
  options: PdfNoticeOptions,
): string[] {
  return [
    ...missingTexts.map((field) =>
      describeMissingData(field === 'clientName' ? 'receptorNombre' : 'receptorDomicilio', config, options),
    ),
    ...doubtful.map((text) => describeDoubtfulText(text, options)),
    ...(missingNames.length > 0
      ? [
          `No se pudo leer de ARCA ${joinWithAnd(missingNames.map((name) => PRINTED_NAMES[name]))}: donde va un nombre, el PDF dice el código. Para completarlo, volvé a generarlo más tarde.`,
        ]
      : []),
  ];
}

export interface PdfStatusView {
  /** La config tiene `pdfNavegador`, que ya no se usa. */
  readonly browserKey?: boolean;
  /** El plugin que instalaban las versiones anteriores: ya no se usa. `bytes`, lo que ocupa si todavía está. */
  readonly oldPlugin: { readonly bytes?: number; readonly path: string };
  /** La versión de `@arcli/pdf`. */
  readonly version: string;
}

/** Lo que quedó de cuando había un plugin y se puede sacar. */
const leftoverNotices = ({ browserKey, oldPlugin }: PdfStatusView): string[] => [
  ...(oldPlugin.bytes === undefined ? [] : [describeOldPdfPlugin(oldPlugin.bytes)]),
  ...(browserKey ? [BROWSER_KEY_NOTICE] : []),
];

/** Los campos de cuando había un plugin siguen hasta la 3.0: siempre instalado, y sin navegador porque no usa. */
export function serializePdfStatus(status: PdfStatusView, notices: readonly string[] = []) {
  return {
    avisos: [...notices, ...leftoverNotices(status)],
    instalado: true,
    navegador: null,
    origenNavegador: null,
    ruta: status.oldPlugin.path,
    version: status.version,
    versionInstalada: status.version,
  };
}

export function formatPdfStatusAsText(status: PdfStatusView, notices: readonly string[] = []): string {
  const rows = [
    ['Estado', 'listo, sin instalar nada'],
    ['Versión', status.version],
  ] as const;
  const allNotices = [...notices, ...leftoverNotices(status)];

  return [
    sheetPanel('PDF', renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }), {
      footer: 'Listo para generar PDFs',
      tone: 'success',
    }),
    ...(allNotices.length > 0 ? [attentionNoticesPanel('Avisos', allNotices)] : []),
  ].join('\n');
}
