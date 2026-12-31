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

export async function sendTestEmail(account: EmailAccount, to: string, signal?: AbortSignal): Promise<void> {
  await smtpSender.send(account, buildTestEmail(to), signal);
}

export interface SavedEmailAccount {
  /** Contraseñas anteriores de ARCLI que no se pudieron borrar. */
  readonly leftovers: readonly string[];
  /** El archivo propio que usaba la config, si era otro: sigue ahí, porque no lo hizo ARCLI. */
  readonly ownFile?: string;
}

/**
 * Guarda la cuenta: la contraseña, en un archivo solo del dueño junto a la config, que guarda nada más que la ruta. Van
 * juntas: si no se puede guardar la config, vuelve la contraseña que había.
 */
export function saveEmailAccount({ password, port, sender, server, user }: EmailAccount): SavedEmailAccount {
  return withConfigService((service) => {
    const path = service.getEmailPasswordPath();
    const previous = service.getConfig().email?.claveArchivo;
    const written = writeOwnerOnlyFiles(dirname(path), [{ data: Buffer.from(`${password}\n`), name: basename(path) }], {
      confirm: () =>
        service.changeValues({
          remove: [],
          set: [
            ['email.servidor', server],
            ['email.puerto', String(port)],
            ['email.usuario', user],
            ['email.remitente', sender],
            ['email.claveArchivo', path],
          ],
        }),
      replace: true,
    });

    return {
      leftovers: written.kind === 'written' ? written.leftovers : [],
      ownFile: previous && previous !== path && nodeLocalFiles.exists(previous) ? previous : undefined,
    };
  });
}
