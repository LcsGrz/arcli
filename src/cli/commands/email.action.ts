import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { normalizeEmail } from '../../lib/identity/email';
import {
  formatEmailStatusAsText,
  formatTestEmailAsText,
  serializeEmailStatus,
  serializeTestEmail,
} from '../../modules/email/email.presenter';
import { buildEmailStatus } from '../../modules/email/email-account';
import { nodeLocalFiles } from '../../services/files/local-files';
import { writeCommandOutput } from '../command-output';
import { withConfigService } from '../config-service';
import { savedEmailAccount, sendTestEmail } from '../email-account';
import { runEmailSetup } from '../interactive/email.flow';
import { isInteractiveTerminal } from '../interactive-terminal';
import { resolveOutputJson } from '../output-json';
import { withSpinner } from '../spinner';

export interface TestEmailOptions {
  readonly email?: string;
}

export function showEmailStatus(command: Command): void {
  const config = withConfigService((service) => service.getConfig());
  const status = buildEmailStatus(config, nodeLocalFiles);

  writeCommandOutput(resolveOutputJson(command, config), {
    json: () => serializeEmailStatus(status),
    text: () => formatEmailStatusAsText(status),
  });
}

export async function configureEmail(command: Command): Promise<void> {
  if (resolveOutputJson(command) || !isInteractiveTerminal()) {
    throw new InputValidationError(
      '`arcli email configurar` hace preguntas: necesita una terminal y no funciona con `--json`.',
      undefined,
      'Sin preguntas: guardá la contraseña en un archivo que solo puedas leer vos y cargá los datos con `arcli config establecer`: `email.servidor`, `email.usuario` y `email.claveArchivo` (la ruta de ese archivo). Probalo con `arcli email probar`.',
    );
  }

  await runEmailSetup();
}

export async function testEmail(options: TestEmailOptions, command: Command): Promise<void> {
  const typed = options.email === undefined ? undefined : normalizeEmail(options.email);

  if (options.email !== undefined && !typed) {
    throw new InputValidationError(
      `\`--email\` no acepta "${options.email}": tiene que ser un solo email, como nombre@dominio.com.`,
    );
  }

  const json = resolveOutputJson(command);
  const account = savedEmailAccount();
  const to = typed ?? account.sender;

  await withSpinner(json ? null : `Mandando un email de prueba a ${to}...`, () => sendTestEmail(account, to));

  writeCommandOutput(json, {
    json: () => serializeTestEmail(account, to),
    text: () => formatTestEmailAsText(account, to),
  });
}
