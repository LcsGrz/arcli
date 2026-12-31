import type { Command, Option } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { getExportVoucherKindByFamily } from '../../modules/catalog/export-kinds';
import type { VoucherLetter } from '../../modules/catalog/voucher-kind.types';
import {
  getVoucherFamilyLetters,
  getVoucherKindByFamilyAndLetter,
  VOUCHER_FAMILIES,
  VOUCHER_KIND_MAP,
} from '../../modules/catalog/voucher-kind-map';
import { configureSpanishHelp, createFamilyHelp } from '../help';
import { GLOBAL_OPTION_FLAGS } from '../ignored-global-options';
import { findPassedOptions, formatSkippedOptionsWarning } from '../skipped-options';
import { familyScope } from '../voucher-scope';

import { hideInapplicableBillingOptions, registerBillingCommandOptions } from './billing.command.options';
import { exportOptionFlags, registerExportOptions } from './export.command.options';

function skippedWarnings(command: Command, options: readonly Option[], voucherLabel: string): string[] {
  const flags = findPassedOptions(command, options);

  return flags.length > 0 ? [formatSkippedOptionsWarning(flags, voucherLabel)] : [];
}

/** `a, b o c`, o solo `c` si la familia tiene una letra. */
function formatLetters(letters: readonly string[]): string {
  return joinWithAnd(letters, ' o ');
}

/** Las letras como argumento, entre backticks: se escriben en minúscula (`` `a`, `b` o `c` ``). */
const formatLetterArguments = (letters: readonly string[]): string =>
  formatLetters(letters.map((letter) => `\`${letter}\``));

export function registerBillingFamilyCommands(program: Command): void {
  for (const family of VOUCHER_FAMILIES) {
    const definitions = Object.values(VOUCHER_KIND_MAP).filter((definition) => definition.family === family);
    const familyShortcuts = definitions.map((definition) => definition.shortcut).join(', ');
    // `factura`, `nota-debito` y `nota-credito` tambien aceptan la letra E, que se emite por WSFEX.
    const exportKind = getExportVoucherKindByFamily(family);
    const shortcuts = exportKind ? `${familyShortcuts}, ${exportKind.shortcut}` : familyShortcuts;
    // `recibo` no tiene E.
    const letters: readonly string[] = exportKind
      ? [...getVoucherFamilyLetters(family), exportKind.letter]
      : getVoucherFamilyLetters(family);
    const command = program
      .command(family, { hidden: true })
      .description(
        `usar ${family} por letra ${formatLetters(letters.map((letter) => letter.toUpperCase()))} con ejemplos y atajos${shortcuts ? ` (${shortcuts})` : ''}`,
      )
      .argument('<letra>', 'letra del comprobante', (value: string) => value.toLowerCase());

    configureSpanishHelp(command);

    registerBillingCommandOptions(command);
    hideInapplicableBillingOptions(command, familyScope(family));

    // Un solo comando para A, B, C y E: acepta los flags de todas y saltea con un aviso los que no aplican a la letra.
    const exportFlags = exportKind ? exportOptionFlags(exportKind) : new Set<string>();
    const billingOnlyOptions = command.options.filter(
      (option) =>
        !exportFlags.has(option.long ?? '') && !(GLOBAL_OPTION_FLAGS as readonly string[]).includes(option.long ?? ''),
    );
    const exportOnlyOptions = exportKind ? registerExportOptions(command, exportKind, { hidden: true }) : [];

    command.action(async (letter: string) => {
      if (exportKind && letter === exportKind.letter) {
        const { executeExportCommand } = await import('./export.command');

        await executeExportCommand(command, {
          extraWarnings: skippedWarnings(command, billingOnlyOptions, exportKind.displayName),
          voucherKind: exportKind,
        });

        return;
      }

      if (!letters.includes(letter)) {
        throw new InputValidationError(`La letra "${letter}" no es válida. Usá ${formatLetterArguments(letters)}.`);
      }

      const definition = getVoucherKindByFamilyAndLetter(family, letter as VoucherLetter);

      if (!definition) {
        throw new InputValidationError(`No existe un comprobante para la familia "${family}" y letra "${letter}".`);
      }

      const { executeBillingCommand } = await import('./billing.command.shared');

      await executeBillingCommand(command, definition.shortcut, {
        extraWarnings: skippedWarnings(command, exportOnlyOptions, definition.displayName),
      });
    });

    command.addHelpText('after', createFamilyHelp(family));
  }
}
