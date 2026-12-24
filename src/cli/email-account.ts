import { basename, dirname } from 'node:path';

import type { EmailAccount } from '../modules/email/email.types';
import { loadEmailAccount } from '../modules/email/email-account';
import { buildTestEmail } from '../modules/email/test-email';
import { smtpSender } from '../services/email/smtp-sender';
import { nodeLocalFiles } from '../services/files/local-files';
import { writeOwnerOnlyFiles } from '../services/files/write-owner-only-files';

import { withConfigService } from './config-service';

/** La cuenta guardada, con su contraseña. */
export function savedEmailAccount(): EmailAccount {
  return withConfigService((service) => loadEmailAccount(service.getConfig(), nodeLocalFiles));
}

export function sendTestEmail(account: EmailAccount, to: string, signal?: AbortSignal): Promise<void> {
  return smtpSender.send(account, buildTestEmail(to), signal);
}

/**
 * Guarda la cuenta: la contraseña, en un archivo solo del dueño junto a la config, que guarda nada más que la ruta.
 * Devuelve los archivos con una contraseña anterior que no se pudieron borrar.
 */
export function saveEmailAccount({ password, port, sender, server, user }: EmailAccount): readonly string[] {
  return withConfigService((service) => {
    // Con la config rota corta acá, antes de tocar la contraseña que había.
    service.getConfig();

    const path = service.getEmailPasswordPath();
    const written = writeOwnerOnlyFiles(dirname(path), [{ data: Buffer.from(`${password}\n`), name: basename(path) }], {
      replace: true,
    });

    service.changeValues({
      remove: [],
      set: [
        ['email.servidor', server],
        ['email.puerto', String(port)],
        ['email.usuario', user],
        ['email.remitente', sender],
        ['email.claveArchivo', path],
      ],
    });

    return written.kind === 'written' ? written.leftovers : [];
  });
}
