import { execFile } from 'node:child_process';

import type { EmailDraft, EmailDrafter } from '../../modules/email/email-draft';
import { revealFile, tryOpenUrl } from '../browser/open-url';

/**
 * El borrador en el programa de correo de la persona. En una Mac con Mail, con los archivos adjuntos; en lo demás, un
 * `mailto:` (que no los adjunta) y el primero a la vista en su carpeta. Nunca manda nada.
 */

/** Un `mailto:` más largo, Windows puede no abrirlo. */
const WINDOWS_LINK_LIMIT = 2000;
/** El guion deja la ventana armándose unos segundos; más que esto es que algo quedó trabado. */
const MAIL_TIMEOUT_MS = 30_000;

/**
 * El panel de "Nuevo mensaje" de Mail (`NSSharingService`), que no controla la aplicación ni pide permisos. Es fijo: los
 * datos le llegan como argumentos. Primero va cuántas rutas hay, así `osascript` no toma como opción un dato que empiece con `-`.
 */
const MAIL_SCRIPT = `ObjC.import('AppKit');
function run(argv) {
  const count = Number(argv[0]);
  const attachments = argv.slice(1, count + 1);
  const [subject, text, ...recipients] = argv.slice(count + 1);
  const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('mailto:arcli@example.com'));
  if (app.isNil() || $.NSBundle.bundleWithURL(app).bundleIdentifier.js !== 'com.apple.mail') return 'otro';
  $.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const service = $.NSSharingService.sharingServiceNamed('com.apple.share.Mail.compose');
  const items = $([$(text), ...attachments.map((path) => $.NSURL.fileURLWithPath($(path)))]);
  if (!service.canPerformWithItems(items)) return 'no puede';
  service.recipients = $(recipients);
  service.subject = $(subject);
  service.performWithItems(items);
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(6));
  return 'abierto';
}`;

/** `false` si Mail no es el programa de correo o no se pudo. */
function composeInMail({ attachmentPaths, subject, text, to }: EmailDraft, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', MAIL_SCRIPT, String(attachmentPaths.length), ...attachmentPaths, subject, text, ...to],
      { signal, timeout: MAIL_TIMEOUT_MS },
      (error, stdout) => resolve(!error && String(stdout).trim() === 'abierto'),
    );
  });
}

/** Con el texto solo si el enlace entra en `limit`. */
function mailtoLink(
  { subject, text, to }: EmailDraft,
  limit: number,
): { readonly textLeftOut: boolean; readonly url: string } {
  const recipients = to.map((address) => encodeURIComponent(address).replaceAll('%40', '@')).join(',');
  const short = `mailto:${recipients}?subject=${encodeURIComponent(subject)}`;
  const url = `${short}&body=${encodeURIComponent(text.replace(/\r?\n/g, '\r\n'))}`;

  return url.length > limit ? { textLeftOut: true, url: short } : { textLeftOut: false, url };
}

/** @internal Exportado para los tests: con la plataforma de cada uno. */
export function createMailDrafter(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): EmailDrafter {
  return {
    async open(draft, signal) {
      signal?.throwIfAborted();

      if (platform === 'darwin' && (await composeInMail(draft, signal))) {
        return { attached: draft.attachmentPaths.length > 0 };
      }

      signal?.throwIfAborted();

      const { textLeftOut, url } = mailtoLink(draft, platform === 'win32' ? WINDOWS_LINK_LIMIT : Infinity);

      if (!(await tryOpenUrl(url, platform, env))) {
        throw new Error('el sistema no encontró un programa de correo.');
      }

      const [first] = draft.attachmentPaths;

      if (first !== undefined) {
        await revealFile(first, platform, env);
      }

      return { attached: false, textLeftOut };
    },
  };
}

export const mailDrafter = createMailDrafter();
