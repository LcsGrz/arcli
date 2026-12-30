import { type Command, Help } from 'commander';

import { codeSpans } from '../ui';

/*
 * Punto de entrada de la ayuda: los comandos importan de acá y cada responsabilidad vive en su archivo
 * (`help-vouchers`, `help-program`, `help-config`, `help-commands`, `help-format`).
 */

export {
  createCompletionHelp,
  createEmailHelp,
  createEmailSendHelp,
  createExamplesHelp,
  createFceObligationHelp,
  createFceStatusHelp,
  createImportVouchersHelp,
  createIssuersHelp,
  createLocalDataHelp,
  createMcpHelp,
  createMonotributoHelp,
  createMonthClosingHelp,
  createPadronHelp,
  createPdfGenerateHelp,
  createPeriodVouchersHelp,
  createSpreadsheetHelp,
  createStorybookHelp,
  createSummaryHelp,
  createThemesHelp,
  createVatBookHelp,
  createVoucherCheckHelp,
  createVoucherQueryHelp,
  createWhatsappHelp,
} from './help-commands';
export { createConfigAddAccountHelp, createConfigHelp, createConfigSetHelp } from './help-config';
export { createProgramHeader, createProgramHelp } from './help-program';
export { createExportShortcutHelp, createFamilyHelp, createShortcutHelp } from './help-vouchers';

/** Lo que commander escribe en ingles en la ayuda. */
const HELP_TITLES: Readonly<Record<string, string>> = {
  'Arguments:': 'Argumentos:',
  'Commands:': 'Comandos:',
  'Global Options:': 'Opciones globales:',
  'Options:': 'Opciones:',
  'Usage:': 'Uso:',
};

const HELP_TERMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\[options\]/g, '[opciones]'],
  [/\[command\]/g, '[comando]'],
];

function translateHelpTerms(text: string): string {
  return HELP_TERMS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

const defaultHelp = new Help();

export function configureSpanishHelp(command: Command): void {
  // Si commander deja los colores de esta ayuda (los saca sin terminal o con NO_COLOR), y a donde va: stderr si se
  // muestra por un error. Se decide en `prepareContext`, justo antes de armarla.
  let output: { readonly colors: boolean; readonly target: 'stderr' | 'stdout' } = { colors: false, target: 'stdout' };

  command.configureHelp({
    commandUsage: (cmd) => translateHelpTerms(defaultHelp.commandUsage(cmd)),
    prepareContext(context) {
      defaultHelp.prepareContext.call(this, context);
      output = { colors: context.outputHasColors === true, target: context.error === true ? 'stderr' : 'stdout' };
    },
    // Los comandos entre backticks de las descripciones (opciones, argumentos, subcomandos), con su color.
    styleDescriptionText: (text) => (output.colors ? codeSpans(text, output.target) : text),
    styleTitle: (title) => HELP_TITLES[title] ?? title,
    subcommandTerm: (cmd) => translateHelpTerms(defaultHelp.subcommandTerm(cmd)),
  });
  command.helpCommand(false);
  command.helpOption('--ayuda', 'mostrar ayuda');
}
