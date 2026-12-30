import { Command } from 'commander';

import { configPublicKeySchema } from '../modules/config/config-key-table';
import { registerConfigKeySpans } from '../ui/primitives';

import { configureCommandExits, configureUsageErrors, matchVersionByLongFlagOnly } from './command-exits';
import { registerBillingFamilyCommands } from './commands/billing-family.command';
import { registerBillingShortcutCommands } from './commands/billing-shortcuts.command';
import { registerCertificateCommand } from './commands/certificate.command';
import { registerClientsCommand } from './commands/clients.command';
import { registerCompletionCommands } from './commands/completion.command';
import { registerConfigCommand } from './commands/config.command';
import { registerDesktopShortcutCommand } from './commands/desktop-shortcut.command';
import { registerEmailCommand } from './commands/email.command';
import { registerExamplesCommand } from './commands/examples.command';
import { registerExportShortcutCommand } from './commands/export-shortcut.command';
import { registerFceCommands } from './commands/fce.command';
import { registerInteractiveCommand } from './commands/interactive.command';
import { registerIssuersCommand } from './commands/issuers.command';
import { registerItemsCommand } from './commands/items.command';
import { registerLocalDataCommand } from './commands/local-data.command';
import { registerMcpCommand } from './commands/mcp.command';
import { registerMonotributoCommand } from './commands/monotributo.command';
import { registerMonthClosingCommand } from './commands/month-closing.command';
import { registerPadronCommand } from './commands/padron.command';
import { registerParametersCommands } from './commands/parameters.command';
import { registerPdfCommand } from './commands/pdf.command';
import { registerPendingsCommand } from './commands/pending.command';
import { registerPeriodVouchersCommand } from './commands/period-vouchers.command';
import { registerScheduledCommand } from './commands/scheduled.command';
import { registerSpreadsheetCommand } from './commands/spreadsheet.command';
import { registerStorybookCommand } from './commands/storybook.command';
import { registerSummaryCommand } from './commands/summary.command';
import { registerThemesCommand } from './commands/themes.command';
import { registerVatBookCommand } from './commands/vat-book.command';
import { registerVoucherCheckCommand } from './commands/voucher-check.command';
import { registerVoucherQueryCommands } from './commands/vouchers.command';
import { registerWhatsappCommand } from './commands/whatsapp.command';
import { registerDebugOption } from './debug';
import { registerGlobalOptions } from './global-options';
import { configureSpanishHelp, createProgramHeader, createProgramHelp } from './help';
import { warnAboutIgnoredGlobalOptions } from './ignored-global-options';
import { registerIssuerOption, selectIssuerBeforeCommand } from './issuer-option';
import { enableJsonHelp } from './json-help';
import { rejectConflictingAliases } from './option-aliases';
import { CLI_VERSION } from './version';

export function createProgram(): Command {
  const program = new Command();

  // Una clave de config entre backticks (`puntoVenta`) se ve como comando: la UI no conoce las claves.
  registerConfigKeySpans(configPublicKeySchema.options);

  configureUsageErrors(program);

  program
    .name('arcli')
    .description(
      'Emití y revisá comprobantes de ARCA desde la terminal, con validaciones claras y salida lista para automatizar.',
    )
    .version(CLI_VERSION, '-V, --version', 'mostrar la versión instalada');

  matchVersionByLongFlagOnly(program);
  configureSpanishHelp(program);
  registerGlobalOptions(program);
  selectIssuerBeforeCommand(program);
  registerDebugOption(program);
  warnAboutIgnoredGlobalOptions(program);
  rejectConflictingAliases(program);

  registerBillingShortcutCommands(program);
  registerBillingFamilyCommands(program);
  registerCertificateCommand(program);
  registerClientsCommand(program);
  registerItemsCommand(program);
  registerCompletionCommands(program);
  registerConfigCommand(program);
  registerLocalDataCommand(program);
  registerPendingsCommand(program);
  registerScheduledCommand(program);
  registerDesktopShortcutCommand(program);
  registerEmailCommand(program);
  registerWhatsappCommand(program);
  registerIssuersCommand(program);
  registerExamplesCommand(program);
  registerSpreadsheetCommand(program);
  registerExportShortcutCommand(program);
  registerFceCommands(program);
  registerInteractiveCommand(program);
  registerMcpCommand(program);
  registerMonotributoCommand(program);
  registerPadronCommand(program);
  registerPdfCommand(program);
  registerParametersCommands(program);
  registerVoucherQueryCommands(program);
  registerPeriodVouchersCommand(program);
  registerSummaryCommand(program);
  registerVatBookCommand(program);
  registerMonthClosingCommand(program);
  registerVoucherCheckCommand(program);
  registerStorybookCommand(program);
  registerThemesCommand(program);
  registerIssuerOption(program);
  configureCommandExits(program);
  enableJsonHelp(program);

  program.addHelpText('beforeAll', ({ command }) => (command === program ? createProgramHeader() : ''));
  program.addHelpText('afterAll', ({ command }) => (command === program ? createProgramHelp() : ''));

  return program;
}
