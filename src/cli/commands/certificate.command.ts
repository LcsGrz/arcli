import { Command } from 'commander';
import { readFileSync } from 'node:fs';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { maskPath } from '../../lib/paths/mask-path';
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
import { writeTerminalJson, writeTerminalOutput } from '../../ui';
import { createCertificateService, withCertificateService } from '../certificate-service';
import { openConfigService } from '../config-service';
import { confirmBelow } from '../confirm-below';
import { getGlobalOptions, registerEnvironmentOptions, registerJsonOption, resolveOutputJson } from '../global-options';
import { configureSpanishHelp } from '../help';
import { isPromptCancellation } from '../interactive/prompts';

interface CertificateCommandOptions {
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

    try {
      if (
        !(await confirmBelow(
          formatCertificateReplacementAsText(error.message),
          '¿Lo reemplazamos por el nuevo?',
          'Sí, reemplazar',
          'No, dejar el actual',
        ))
      ) {
        throw error;
      }
    } catch (promptError) {
      throw isPromptCancellation(promptError) ? error : promptError;
    }

    return service.import({ ...options, replace: true });
  }
}

export function registerCertificateCommand(program: Command): void {
  const certificateCommand = program
    .command('certificado')
    .description('armar el pedido del certificado de ARCA y cargar el certificado que te devuelve');

  configureSpanishHelp(certificateCommand);

  const generarCommand = registerJsonOption(
    registerEnvironmentOptions(
      certificateCommand
        .command('generar')
        .description('crear la clave privada y el CSR para subir a ARCA; la clave actual sigue andando hasta importar'),
    ),
  )
    .option('--alias <alias>', 'nombre del certificado en ARCA (por defecto "arcli")')
    .option('--reemplazar', 'descartar un pedido anterior que todavía no importaste')
    .action((options: CertificateCommandOptions, command: Command) => {
      withCertificateService((service, config) => {
        const json = resolveOutputJson(command, config.getConfig());
        const request = service.generate({
          alias: options.alias,
          environment: requestedEnvironment(command) ?? config.getConfig().entornoPorDefecto,
          replace: options.reemplazar === true,
        });

        if (json) {
          writeTerminalJson(serializeGeneratedRequest(request));

          return;
        }

        writeTerminalOutput(formatGeneratedRequestAsText(request));
      });
    });
  configureSpanishHelp(generarCommand);

  // El entorno sale de quien firmo el certificado: los flags solo hacen falta si arcli no lo reconoce.
  const importarCommand = registerJsonOption(
    certificateCommand
      .command('importar')
      .argument('<archivo>', 'el .crt que bajaste de ARCA')
      .description('validar el certificado, guardarlo y configurarlo; el entorno sale del certificado')
      .option('--testing', 'es de testing: solo si ARCLI no reconoce quién lo firmó')
      .option('--produccion', 'es de producción: solo si ARCLI no reconoce quién lo firmó'),
  )
    .option('--reemplazar', 'reemplazar el certificado configurado sin preguntar')
    .action(async (file: string, options: CertificateCommandOptions, command: Command) => {
      const content = readCertificateFile(file);
      const config = openConfigService();

      try {
        const json = resolveOutputJson(command, config.getConfig());
        const service = createCertificateService(config);
        const imported = await importWithConfirmation(
          service,
          { content, environment: requestedEnvironment(command), replace: options.reemplazar === true },
          !json && Boolean(process.stdin.isTTY && process.stdout.isTTY),
        );

        if (json) {
          writeTerminalJson(serializeImportedCertificate(imported));

          return;
        }

        writeTerminalOutput(formatImportedCertificateAsText(imported));
      } finally {
        config.close();
      }
    });
  configureSpanishHelp(importarCommand);
}
