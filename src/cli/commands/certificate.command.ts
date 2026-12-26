import type { Command } from 'commander';

import { registerEnvironmentOptions, registerJsonOption } from '../global-options';
import { configureSpanishHelp } from '../help';
import { pathOption } from '../option-parsers';

import type { CertificateCommandOptions } from './certificate.action';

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
    .action(async (options: CertificateCommandOptions, command: Command) =>
      (await import('./certificate.action')).generateCertificateRequest(options, command),
    );
  configureSpanishHelp(generarCommand);

  // El entorno sale de quien firmo el certificado: los flags solo hacen falta si arcli no lo reconoce.
  const importarCommand = registerJsonOption(
    certificateCommand
      .command('importar')
      .argument('<archivo>', 'el .crt que bajaste de ARCA', pathOption)
      .description('validar el certificado, guardarlo y configurarlo; el entorno sale del certificado')
      .option('--testing', 'es de testing: solo si ARCLI no reconoce quién lo firmó')
      .option('--produccion', 'es de producción: solo si ARCLI no reconoce quién lo firmó'),
  )
    .option('--reemplazar', 'reemplazar el certificado configurado sin preguntar')
    .action(async (file: string, options: CertificateCommandOptions, command: Command) =>
      (await import('./certificate.action')).importCertificate(file, options, command),
    );
  configureSpanishHelp(importarCommand);
}
