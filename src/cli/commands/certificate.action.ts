import type { Command } from 'commander';
import { readFileSync } from 'node:fs';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { maskPath } from '../../lib/paths/mask-path';
import { looksLikePastedPem, PASTED_PEM } from '../../lib/security/pasted-pem';
import {
  formatCertificateReplacementAsText,
  formatGeneratedRequestAsText,
  formatImportedCertificateAsText,
  serializeGeneratedRequest,
  serializeImportedCertificate,
} from '../../modules/certificates/certificate.presenter';
import type { CertificateService, ImportedCertificate } from '../../modules/certificates/certificate.service';
import { explicitEnvironment } from '../../modules/config/arca-profile';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { createCertificateService, withCertificateService } from '../certificate-service';
import { writeCommandOutput } from '../command-output';
import { openConfigService } from '../config-service';
import { confirmOrThrow } from '../confirm-below';
import { getGlobalOptions } from '../global-options';
import { isInteractiveTerminal } from '../interactive-terminal';
import { resolveOutputJson } from '../output-json';

export interface CertificateCommandOptions {
  readonly alias?: string;
  readonly reemplazar?: boolean;
}

/** `--testing` / `--produccion`; sin ninguno, `undefined` (cada subcomando decide su default). */
function requestedEnvironment(command: Command): ArcliEnvironment | undefined {
  return explicitEnvironment(getGlobalOptions(command));
}

function readCertificateFile(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    if (looksLikePastedPem(path)) {
      throw new InputValidationError(PASTED_PEM.message, undefined, PASTED_PEM.suggestion);
    }

    throw new InputValidationError(`No se puede leer el certificado: ${maskPath(path)}.`);
  }
}

/**
 * En una terminal muestra la caja REEMPLAZAR CERTIFICADO y pregunta, con el cursor en "No"; sin terminal o con --json,
 * `--reemplazar`.
 */
async function importWithConfirmation(
  service: CertificateService,
  options: { content: string; environment?: ArcliEnvironment; replace: boolean },
  interactive: boolean,
): Promise<ImportedCertificate> {
  try {
    return service.import(options);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'CERTIFICATE_REPLACE_CONFIRMATION' || !interactive) {
      throw error;
    }

    await confirmOrThrow(
      formatCertificateReplacementAsText(error.message),
      '¿Lo reemplazamos por el nuevo?',
      'Sí, reemplazar',
      'No, dejar el actual',
      () => error,
    );

    return service.import({ ...options, replace: true });
  }
}

export function generateCertificateRequest(options: CertificateCommandOptions, command: Command): void {
  withCertificateService((service, config) => {
    const json = resolveOutputJson(command, config.getConfig());
    const request = service.generate({
      alias: options.alias,
      environment: requestedEnvironment(command) ?? config.getConfig().entornoPorDefecto,
      replace: options.reemplazar === true,
    });

    writeCommandOutput(json, {
      json: () => serializeGeneratedRequest(request),
      text: () => formatGeneratedRequestAsText(request),
    });
  });
}

export async function importCertificate(
  file: string,
  options: CertificateCommandOptions,
  command: Command,
): Promise<void> {
  const content = readCertificateFile(file);
  const config = openConfigService();
  const json = resolveOutputJson(command, config.getConfig());
  const service = createCertificateService(config);
  const imported = await importWithConfirmation(
    service,
    { content, environment: requestedEnvironment(command), replace: options.reemplazar === true },
    !json && isInteractiveTerminal(),
  );

  writeCommandOutput(json, {
    json: () => serializeImportedCertificate(imported),
    text: () => formatImportedCertificateAsText(imported),
  });
}
