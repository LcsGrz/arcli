import { errorPanel, noticePanel, sheetPanel } from '../../ui/components';
import { pathLink, renderKeyValueRows, resolveKeyValueLabelWidth, supportsHyperlinks } from '../../ui/primitives';
import { formatMoneyLabel } from '../billing/billing.labels';
import { DEFAULT_PDF_DESCRIPTION } from '../billing/pdf-description';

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

const MISSING_DATA_NOTICES: Readonly<Record<MissingPdfData, string>> = {
  descripcion: `Falta la descripción del comprobante: el PDF dice "${DEFAULT_PDF_DESCRIPTION}". Pasala con \`--descripcion\`.`,
  receptorDomicilio: 'Falta el domicilio del receptor: pasalo con `--receptor-domicilio`.',
  receptorNombre: 'Falta el nombre o razón social del receptor: pasalo con `--receptor-nombre`.',
};

/** Los tributos de uno emitido con otro sistema (ARCLI no los manda): el PDF no los detalla. */
export function describeUnlistedTaxes({ result: { payload } }: Pick<IssuedPdf, 'result'>): string[] {
  return payload.ImpTrib > 0
    ? [
        `El comprobante tiene otros tributos por ${formatMoneyLabel(payload.ImpTrib, payload.MonId)}: el PDF los incluye en el total, pero no los detalla.`,
      ]
    : [];
}

/** Los avisos del PDF de uno ya emitido (`arcli pdf generar`): lo que falta, con la opción para pasarlo. */
export function describeIssuedPdf(issued: Pick<IssuedPdf, 'missing' | 'result'>): string[] {
  return [...issued.missing.map((data) => MISSING_DATA_NOTICES[data]), ...describeUnlistedTaxes(issued)];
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
