import { basename, dirname } from 'node:path';

import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatCuit } from '../../lib/identity/format-cuit';
import { CERTIFICATE_GUIDE_URL } from '../../lib/links';
import { computeCertificateExpiry } from '../../lib/security/certificate';
import { attentionPanel, sheetPanel } from '../../ui/components';
import {
  bold,
  colorize,
  hyperlink,
  pathLink,
  renderKeyValueRows,
  resolveKeyValueLabelWidth,
  supportsHyperlinks,
  toneText,
  uiSymbol,
} from '../../ui/primitives';
import type { UiColorToken } from '../../ui/theme';
import { formatDaysUntilExpiry, isCertificateExpiryWarning } from '../config/certificate-expiry';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';

import type { CertificateStatus, GeneratedCertificateRequest, ImportedCertificate } from './certificate.service';

const SERVICES_URL = `${CERTIFICATE_GUIDE_URL}#qué-servicios-autorizar`;

const ENVIRONMENT_COLORS: Record<ArcliEnvironment, UiColorToken> = { produccion: 'production', testing: 'testing' };

/** Lo mismo que la tabla "Qué servicios autorizar" de la guía de certificados. */
const SERVICES: ReadonlyArray<readonly [service: string, usage: string]> = [
  ['wsfe', 'facturas y notas A, B, C y FCE'],
  ['ws_sr_constancia_inscripcion', '`arcli padron` y el IVA del receptor'],
  ['wsfecred', '`arcli fce obligado`, `arcli fce estado` y el aviso de FCE'],
  ['wsfex', '`arcli fe`, la factura de exportación E'],
  ['wscdc', '`arcli constatar`, para constatar un comprobante recibido'],
];

/** Lo que hay que hacer en ARCA con el CSR. Testing usa WSASS; producción, Administración de Certificados Digitales. */
function certificateSteps(request: Pick<GeneratedCertificateRequest, 'alias' | 'environment'>): string[] {
  const importCommand = '`arcli certificado importar <archivo.crt>`';

  if (request.environment === 'testing') {
    return [
      '1. Entrá a ARCA con tu clave fiscal y abrí "WSASS - Autoservicio de Acceso a WebServices".',
      `2. "Nuevo certificado": nombre simbólico del DN "${request.alias}" y pegá el CSR de abajo.`,
      '3. Copiá el certificado que te devuelve en un archivo .crt.',
      `4. Cargalo: ${importCommand}`,
      '5. En WSASS, "Crear autorización a servicio" con el mismo DN, para cada servicio que uses.',
    ];
  }

  return [
    '1. Entrá a ARCA con tu clave fiscal y abrí "Administración de Certificados Digitales".',
    `2. Agregá el alias "${request.alias}" (o elegí ese alias si ya existe) y subí el CSR.`,
    '3. Descargá el certificado (.crt).',
    `4. Cargalo: ${importCommand}`,
    '5. En el "Administrador de Relaciones de Clave Fiscal", creá la relación de cada servicio que uses con ese alias.',
  ];
}

function heading(text: string): string {
  return colorize(text, 'info');
}

function serviceRows(): Array<readonly [label: string, value: string]> {
  return SERVICES.map(([service, usage]) => [`${uiSymbol('bullet')} ${service}`, usage]);
}

/**
 * Filas "etiqueta  valor": con dos espacios o mas, el panel parte el valor sin perder la columna. En un panel con la
 * lista de servicios (`besideServices`), todas las secciones toman el ancho de esa lista, asi los valores quedan en
 * la misma columna. Una fila sin valor (un certificado sin alias) no se muestra.
 */
function rows(
  entries: ReadonlyArray<readonly [label: string, value: string | undefined]>,
  besideServices = false,
): string[] {
  const labelWidth = resolveKeyValueLabelWidth('standard', [...(besideServices ? serviceRows() : []), ...entries]);

  return renderKeyValueRows(entries, { indent: 2, labelWidth });
}

function servicesSection(title = 'Servicios a autorizar'): string[] {
  const guide = supportsHyperlinks() ? ['', `  ${hyperlink('Guía con capturas de cada pantalla', SERVICES_URL)}`] : [];

  return [heading(title), ...rows(serviceRows(), true), ...guide];
}

/** Sin links en la terminal, la URL va afuera de la caja: adentro se partiria y no se podria abrir. */
function guideLine(): string {
  return supportsHyperlinks() ? '' : `\nQué servicios autorizar, con capturas: ${SERVICES_URL}\n`;
}

function fileLink(path: string): string {
  return pathLink(path, basename(path));
}

export function formatGeneratedRequestAsText(request: GeneratedCertificateRequest): string {
  const color = ENVIRONMENT_COLORS[request.environment];
  const panel = sheetPanel(
    `Pedido de certificado ${uiSymbol('separator')} ${formatEnvironmentLabel(request.environment)}`,
    [
      heading('Pedido'),
      ...rows(
        [
          ['CUIT', formatCuit(request.cuit)],
          ['Alias', request.alias],
          ['Carpeta', pathLink(dirname(request.requestPath))],
          ['CSR', fileLink(request.requestPath)],
          ['Clave privada', `${fileLink(request.keyPath)}  ${colorize('(no la compartas)', 'muted')}`],
        ],
        true,
      ),
      '',
      heading('Pasos en ARCA'),
      // "1.  texto": con dos espacios despues del numero, una linea larga sigue alineada al texto.
      ...certificateSteps(request).map((step) => `  ${step.replace(/^(\d+\.) /, '$1  ')}`),
      '',
      ...servicesSection(),
    ],
    {
      // Sin un certificado que ya ande, no hay "actual" del que hablar.
      footer: request.hasActiveCertificate
        ? 'Tu certificado actual sigue andando hasta que importes el nuevo.'
        : undefined,
      footerTone: 'muted',
      tone: color,
    },
  );

  // El CSR va suelto, sin bordes: se copia entero para pegarlo en ARCA.
  return `${panel}\n${guideLine()}\n${request.csrPem.trim()}\n`;
}

export function serializeGeneratedRequest(request: GeneratedCertificateRequest) {
  return {
    alias: request.alias,
    csr: request.csrPem,
    cuit: request.cuit,
    entorno: request.environment,
    guia: CERTIFICATE_GUIDE_URL,
    pasos: certificateSteps(request),
    rutaClave: request.keyPath,
    rutaCsr: request.requestPath,
  };
}

export function formatImportedCertificateAsText(imported: ImportedCertificate): string {
  const color = ENVIRONMENT_COLORS[imported.environment];
  const environment = formatEnvironmentLabel(imported.environment).toUpperCase();
  const panel = sheetPanel(
    `Certificado de ${formatEnvironmentLabel(imported.environment)}`,
    [
      `${toneText(uiSymbol('check'), 'success')} ${bold(`Certificado de ${toneText(environment, color)} cargado`)}${
        imported.replaced ? colorize(' (reemplaza al anterior)', 'muted') : ''
      }`,
      '',
      heading('Certificado'),
      ...rows(
        [
          ['CUIT', formatCuit(imported.cuit)],
          ['Alias', imported.alias],
          ['Vence', bold(formatArgentineDate(imported.expiresAt))],
        ],
        true,
      ),
      '',
      heading('Archivos'),
      ...rows(
        [
          ['Carpeta', pathLink(dirname(imported.certificatePath))],
          ['Certificado', fileLink(imported.certificatePath)],
          ['Clave privada', fileLink(imported.keyPath)],
        ],
        true,
      ),
      '',
      ...servicesSection('Si todavía no los autorizaste'),
    ],
    { footer: 'Para revisar todo: `arcli config revisar`.', footerTone: 'muted', tone: color },
  );

  return `${panel}\n${guideLine()}`;
}

/**
 * Lo que se muestra antes de reemplazar el certificado configurado, en `certificado importar` y en el asistente: la caja
 * titulada con la acción y, adentro, cuál es el que está (el texto de `CERTIFICATE_REPLACE_CONFIRMATION`).
 */
export function formatCertificateReplacementAsText(detail: string): string {
  return attentionPanel('Reemplazar certificado', detail);
}

export function serializeImportedCertificate(imported: ImportedCertificate) {
  return {
    alias: imported.alias ?? null,
    cuit: imported.cuit,
    entorno: imported.environment,
    reemplazado: imported.replaced,
    rutaCertificado: imported.certificatePath,
    rutaClave: imported.keyPath,
    vence: imported.expiresAt.toISOString(),
  };
}

function describeExpiry(expiresAt: Date, now: Date): string {
  const expiry = computeCertificateExpiry(expiresAt, now);
  const date = formatArgentineDate(expiresAt);

  if (expiry.isExpired) {
    return `${toneText(date, 'danger')}  ${colorize('(vencido: renovalo)', 'danger')}`;
  }

  const remaining = `vence ${formatDaysUntilExpiry(expiry.daysRemaining)}`;

  return isCertificateExpiryWarning(expiry)
    ? `${toneText(date, 'warning')}  ${colorize(`(${remaining}: renovalo)`, 'warning')}`
    : `${bold(date)}  ${colorize(`(${remaining})`, 'muted')}`;
}

function statusRows(status: CertificateStatus, now: Date): string[] {
  const pending = status.pendingRequestPath
    ? [
        '',
        `  ${toneText('!', 'warning')}  Hay un pedido sin importar: ${pathLink(status.pendingRequestPath, basename(status.pendingRequestPath))}`,
        // Importar ese pedido va a fallar hasta que se arregle el permiso: se dice cual archivo, sin la ruta entera.
        ...(status.pendingProblem
          ? [`  ${toneText('x', 'danger')}  ${colorize(`No se pudo leer ${status.pendingProblem}.`, 'danger')}`]
          : []),
      ]
    : [];

  if (!status.certificatePath) {
    return [colorize('Sin certificado. Sacalo con "Sacar o renovar un certificado".', 'muted'), ...pending];
  }

  if (status.unreadable || !status.expiresAt) {
    return [
      ...rows([['Certificado', pathLink(status.certificatePath)]]),
      '',
      `  ${toneText('x', 'danger')}  ${colorize('No se puede leer: cargalo de nuevo con "Cargar el certificado (.crt)".', 'danger')}`,
      ...pending,
    ];
  }

  return [
    ...rows([
      ['Alias', status.alias],
      ['Vence', describeExpiry(status.expiresAt, now)],
      ['Certificado', pathLink(status.certificatePath)],
      ['Clave privada', status.keyPath ? pathLink(status.keyPath) : colorize('sin configurar', 'muted')],
    ]),
    ...pending,
  ];
}

/** Una caja por entorno, con el titulo en su color: alias, vencimiento, archivos y si quedo un pedido sin importar. */
export function formatCertificateStatusAsText(statuses: readonly CertificateStatus[], now: Date): string {
  return statuses
    .map((status) =>
      sheetPanel(`Certificado de ${formatEnvironmentLabel(status.environment)}`, statusRows(status, now), {
        tone: ENVIRONMENT_COLORS[status.environment],
      }),
    )
    .join('\n\n');
}
