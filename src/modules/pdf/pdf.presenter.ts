import { joinWithAnd } from '../../lib/text/join-with-and';
import { errorPanel, noticePanel, sheetPanel } from '../../ui/components';
import { pathLink, renderKeyValueRows, resolveKeyValueLabelWidth, supportsHyperlinks } from '../../ui/primitives';
import { DEFAULT_PDF_DESCRIPTION } from '../billing/pdf-description';
import { formatSaleCondition } from '../billing/sale-condition';
import type { ExportPrintedNames } from '../export/export.types';

import type { DoubtfulExportText, ExportPdfText, IssuedExportPdf } from './issued-export-pdf';
import type { IssuedPdf, MissingPdfData } from './issued-pdf';
import type { PdfOutcome } from './pdf.types';

/** La pregunta del PDF de un comprobante, igual en los comandos y en el asistente. */
export const PDF_QUESTION = {
  message: '¿Generamos el PDF del comprobante?',
  no: 'No',
  yes: 'Sí, generar el PDF',
} as const;

/** Texto que sigue al comprobante emitido: la ruta del PDF o por que no se genero. */
export function formatPdfOutcomeAsText(outcome: PdfOutcome, label?: string): string {
  const prefix = label ? `${label}: ` : '';

  if ('path' in outcome) {
    // Con link alcanza la ruta corta (se abre con un clic); sin link, la completa para poder encontrarlo.
    const path = supportsHyperlinks() ? pathLink(outcome.path) : outcome.path;

    return noticePanel(`${prefix}PDF guardado en ${path}`, 'success');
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

const EXPORT_TEXT_NAMES: Readonly<Record<ExportPdfText, string>> = {
  clientAddress: 'el domicilio del receptor',
  clientName: 'el nombre del receptor',
  clientTaxId: 'el ID impositivo del receptor',
  commercialObservations: 'las observaciones comerciales',
  incotermDescription: 'la descripción del incoterm',
  item: 'la descripción del ítem',
  observations: 'las observaciones',
  paymentTerms: 'la forma de pago',
};

const PRINTED_NAMES: Readonly<Record<keyof ExportPrintedNames, string>> = {
  associatedDate: 'la fecha del comprobante asociado',
  country: 'el nombre del país de destino',
  countryCuit: 'el del CUIT del país',
  currency: 'el de la moneda',
  units: 'el de la unidad de medida de un ítem',
};

/** Las opciones para pasar un texto; los demás no tienen. */
const EXPORT_TEXT_OPTIONS: Readonly<Partial<Record<ExportPdfText, string>>> = {
  clientAddress: '--receptor-domicilio',
  clientName: '--receptor-nombre',
  item: '--descripcion',
};

function describeDoubtfulText(text: DoubtfulExportText, { namesOptions }: PdfNoticeOptions): string {
  // Con varios ítems no hay opción: `--descripcion` cambia uno solo.
  const several = text.item !== undefined && !text.item.only;
  const name = `${EXPORT_TEXT_NAMES[text.field]}${several ? ` ${text.item?.position}` : ''}`;
  const option = several ? undefined : EXPORT_TEXT_OPTIONS[text.field];
  const hint = option
    ? `Si falta alguna, pasá el texto correcto con \`${option}\`.`
    : 'No hay una opción para corregirlo.';

  const notice = `ARCA puede haber cambiado letras por "¿" en ${name}: el PDF dice "${text.value}".`;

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

export interface PdfPluginStatusView {
  readonly browser?: string;
  readonly browserSource?: 'config' | 'descargado' | 'entorno' | 'sistema';
  readonly installed: boolean;
  readonly installedVersion?: string;
  readonly path: string;
  readonly staleInstall?: boolean;
  readonly version: string;
}

const BROWSER_SOURCE_LABELS: Record<NonNullable<PdfPluginStatusView['browserSource']>, string> = {
  config: 'pdfNavegador (config)',
  descargado: 'descargado por ARCLI',
  entorno: 'PUPPETEER_EXECUTABLE_PATH',
  sistema: 'instalado en el sistema',
};

export function serializePdfPluginStatus(status: PdfPluginStatusView) {
  return {
    instalado: status.installed,
    navegador: status.browser ?? null,
    origenNavegador: status.browserSource ?? null,
    ruta: status.path,
    version: status.version,
    versionInstalada: status.installedVersion ?? null,
  };
}

export function formatPdfPluginStatusAsText(status: PdfPluginStatusView, title = 'Plugin de PDF'): string {
  const rows: Array<readonly [string, string]> = [
    ['Estado', status.installed ? 'instalado' : 'no instalado'],
    [
      'Versión',
      status.staleInstall
        ? `${status.installedVersion ?? status.version} (instalada con otra versión de ARCLI)`
        : (status.installedVersion ?? `no instalada (ARCLI usa la ${status.version})`),
    ],
    [
      'Navegador',
      status.browser ? `${status.browser} (${BROWSER_SOURCE_LABELS[status.browserSource ?? 'sistema']})` : 'ninguno',
    ],
    ['Carpeta', pathLink(status.path)],
  ];
  const footer = status.installed
    ? status.staleInstall
      ? 'Listo para generar PDFs. Te conviene correr `arcli pdf instalar`: trae las versiones que fija ARCLI.'
      : 'Listo para generar PDFs'
    : 'Instalalo con `arcli pdf instalar`.';

  return sheetPanel(title, renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }), {
    footer,
    tone: status.installed ? 'success' : 'warning',
  });
}
