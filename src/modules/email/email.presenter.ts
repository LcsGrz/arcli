import { maskPath } from '../../lib/paths/mask-path';
import { formatPermissions } from '../../lib/security/secret-permissions';
import { attentionNoticesPanel, noticePanel, sheetPanel } from '../../ui/components';
import { colorize, pathLink, renderKeyValueRows, resolveKeyValueLabelWidth } from '../../ui/primitives';
import { CONFIG_LABELS } from '../config/config.sections';

import type { EmailAccount } from './email.types';
import { describeEmailGap, type EmailStatus, usesDirectTls } from './email-account';
import { GMAIL_APP_PASSWORD_STEPS, GMAIL_APP_PASSWORD_UNAVAILABLE } from './email-provider';

const FOOTERS = {
  incompleto: { footer: 'Falta configurar', tone: 'warning' },
  listo: { footer: 'Listo para mandar emails', tone: 'success' },
  'sin-configurar': { footer: 'Sin configurar', tone: 'neutral' },
} as const;

/** Los avisos de `email estado`: por qué no sirve el archivo de la contraseña, si no sirve, y lo que hay que mirar. */
function statusNotices(status: EmailStatus): string[] {
  const gap = status.state === 'incompleto' ? describeEmailGap(status) : undefined;

  return [...(gap ? [gap] : []), ...status.notices];
}

export function serializeEmailStatus(status: EmailStatus) {
  const { passwordFile } = status;

  return {
    avisos: statusNotices(status),
    claveArchivo: passwordFile
      ? {
          existe: passwordFile.exists,
          permisos: passwordFile.permissions === undefined ? null : formatPermissions(passwordFile.permissions),
          ruta: maskPath(passwordFile.path),
        }
      : null,
    estado: status.state,
    faltan: status.missing,
    puerto: status.port,
    remitente: status.sender ?? null,
    seguridad: usesDirectTls(status.port) ? 'tls' : 'starttls',
    servidor: status.server ?? null,
    usuario: status.user ?? null,
  };
}

/**
 * La ficha de `email estado`; con `saved`, la de `email configurar` al guardar. En el asistente (`inAssistant`) no
 * nombra el comando para configurarlo: la opción está ahí mismo.
 */
export function formatEmailStatusAsText(status: EmailStatus, { inAssistant = false, saved = false } = {}): string {
  const { passwordFile } = status;
  const notSet = colorize('sin configurar', 'muted');
  const permissions =
    passwordFile?.permissions === undefined ? '' : ` (permisos ${formatPermissions(passwordFile.permissions)})`;
  const rows = [
    [CONFIG_LABELS['email.servidor'], status.server ?? notSet],
    [CONFIG_LABELS['email.puerto'], `${status.port}, siempre cifrado`],
    [CONFIG_LABELS['email.usuario'], status.user ?? notSet],
    [CONFIG_LABELS['email.remitente'], status.sender ?? notSet],
    [CONFIG_LABELS['email.claveArchivo'], passwordFile ? `${pathLink(passwordFile.path)}${permissions}` : notSet],
  ] as const;
  const notices = statusNotices(status);

  return [
    sheetPanel(
      'Email',
      renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }),
      saved ? { footer: 'GUARDADO', tone: 'success' } : FOOTERS[status.state],
    ),
    ...(notices.length > 0 ? [attentionNoticesPanel('Avisos', notices)] : []),
    ...(status.state === 'sin-configurar'
      ? [
          noticePanel(
            inAssistant ? 'Es opcional.' : 'Es opcional. Para configurarlo: `arcli email configurar`.',
            'info',
          ),
        ]
      : []),
  ].join('\n');
}

/** Los pasos para crear la contraseña de aplicación de Gmail. */
export function formatGmailStepsAsText(): string {
  return sheetPanel('Contraseña de aplicación de Gmail', [
    'Google no deja usar la contraseña de tu cuenta desde otros programas: hay que crear una solo para ARCLI.',
    '',
    // Con dos espacios después del número, una línea larga sigue alineada al texto.
    ...GMAIL_APP_PASSWORD_STEPS.map((step, index) => `${index + 1}.  ${step}`),
    '',
    colorize(GMAIL_APP_PASSWORD_UNAVAILABLE, 'muted'),
  ]);
}

export function serializeTestEmail({ port, sender, server }: EmailAccount, to: string) {
  return { enviado: true, para: to, puerto: port, remitente: sender, servidor: server };
}

export function formatTestEmailAsText({ server }: EmailAccount, to: string): string {
  return noticePanel(
    `${server} aceptó el usuario y la contraseña, y el email de prueba salió para ${to}. Si no lo ves, mirá en spam.`,
    'success',
  );
}
