import { Command, type Option } from 'commander';

import { EXPORT_CREDIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../../modules/catalog/export-kinds';

import { isAliasFlag, registerBillingOptions } from './billing.command.options';
import { registerExportOptions } from './export.command.options';
import { LEAVE_PENDING_FLAG } from './leave-pending-flag';
import { REVIEW_FLAG } from './review-flag';

export const EDIT_EMIT_FLAG = '--emitir';
export const WITHOUT_EMAIL_FLAG = '--sin-email';
export const WITHOUT_REPEAT_FLAG = '--sin-repetir';

/** Las de emitir que acá no van: cargar varios, no guardar nada, o lo que uno programado no lleva. */
const NOT_EDITABLE: ReadonlySet<string> = new Set([
  '--cargar',
  '--dia',
  '--exportar-pdf',
  '--fecha',
  '--guardar-cliente',
  '--id-solicitud',
  '--numero',
  '--pdf',
  '--previsualizar',
  '--sin-pdf',
  LEAVE_PENDING_FLAG,
  REVIEW_FLAG,
]);

/** Las opciones con que se cambia uno programado: las mismas de los comandos que emiten, de todas las familias. */
export function registerEditOptions(command: Command): Command {
  const source = new Command();

  registerBillingOptions(source);
  registerExportOptions(source, EXPORT_VOUCHER_KIND);
  registerExportOptions(source, EXPORT_CREDIT_NOTE_KIND);

  for (const option of source.options) {
    if (!NOT_EDITABLE.has(option.long ?? '')) {
      command.addOption(isAliasFlag(option.long ?? '') ? option.hideHelp() : option);
    }
  }

  return command
    .option(WITHOUT_EMAIL_FLAG, 'que no se mande más por email cuando salga')
    .option(WITHOUT_REPEAT_FLAG, 'que salga una sola vez, y no todos los meses');
}

/** Si es una opción de A, B, C, FCE y recibos. */
export function isBillingFlag(flag: string): boolean {
  const source = new Command();

  registerBillingOptions(source);

  return source.options.some(({ long }) => long === flag);
}

const SCOPE_FLAGS: ReadonlySet<string> = new Set(['--json', '--produccion', '--testing', EDIT_EMIT_FLAG]);

/** Las que cambian un dato, sin las que dicen cuál es ni cómo se confirma. */
export const editingOptions = (command: Command): readonly Option[] =>
  command.options.filter(({ long }) => !SCOPE_FLAGS.has(long ?? ''));
