import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { THEME_NAMES } from '../../lib/themes/themes';
import { listAssociableFamilies } from '../../modules/catalog/associable-families';
import { ISO_CURRENCY_ALIASES } from '../../modules/catalog/currency-codes';
import {
  EXPORT_VOUCHER_KINDS,
  type ExportVoucherKind,
  getExportVoucherKindByFamily,
  getExportVoucherKindByShortcut,
  isExportNote,
} from '../../modules/catalog/export-kinds';
import type { VoucherFamily, VoucherKindDefinition, VoucherLetter } from '../../modules/catalog/voucher-kind.types';
import {
  getVoucherFamilyLetters,
  getVoucherKindByFamilyAndLetter,
  getVoucherKindByShortcut,
  isNote,
  VOUCHER_FAMILIES,
  VOUCHER_KIND_MAP,
  VOUCHER_LETTERS,
  VOUCHER_SHORTCUTS,
} from '../../modules/catalog/voucher-kind-map';
import { billingIvaConditionSchema, IVA_RATE_ALIASES } from '../../modules/catalog/voucher-values';
import { completeWords, type CompletionCommand, type CompletionValues } from '../../modules/completion/completion';
import {
  formatCompletionResultAsText,
  formatCompletionStateAsText,
  serializeCompletionState,
} from '../../modules/completion/completion.presenter';
import {
  type CompletionEnvironment,
  currentCompletionEnvironment,
  detectShell,
  getCompletionState,
  installCompletion,
  uninstallCompletion,
} from '../../modules/completion/installer';
import {
  buildCompletionScript,
  COMPLETE_COMMAND,
  COMPLETION_SHELLS,
  type CompletionShell,
} from '../../modules/completion/shell-scripts';
import { BOOLEAN_CONFIG_KEYS, configPublicKeySchema } from '../../modules/config/config-key-table';
import { FCE_REGISTRY_STATE_WORDS, FCE_REGISTRY_STATES } from '../../modules/fce/fce-registry';
import { CONFIG_FIELDS } from '../../modules/interactive/config-fields';
import { PARAMETER_TABLE_NAMES } from '../../modules/parameters/parameters';
import { PERIOD_WORDS } from '../../modules/period-vouchers/period-vouchers.range';
import { writeCommandOutput } from '../command-output';
import { registerJsonOption } from '../global-options';
import { configureSpanishHelp, createCompletionHelp } from '../help';

import { SAVE_SEEN_PRICES_COMMAND } from './items.command';

/** No se ofrecen: herramientas internas. */
const INTERNAL_COMMANDS = new Set([COMPLETE_COMMAND, SAVE_SEEN_PRICES_COMMAND, 'storybook']);

/** Los atajos de `ultimos` y `consultar`: A, B, C, FCE, recibos y las E (`fe`, `nde`, `nce`). `constatar` va sin la E. */
const ALL_SHORTCUTS = [...VOUCHER_SHORTCUTS, ...EXPORT_VOUCHER_KINDS.map((kind) => kind.shortcut)];

const IVA_RATES = [...new Set([...Object.values(IVA_RATE_ALIASES), '5', '2.5', ...Object.keys(IVA_RATE_ALIASES)])];

/** Valores que aceptan las opciones, por flag largo. */
const OPTION_VALUES: Readonly<Record<string, CompletionValues>> = {
  '--alicuota': IVA_RATES,
  '--concepto': ['productos', 'servicios', 'productos-servicios'],
  '--estado': FCE_REGISTRY_STATES.map((state) => FCE_REGISTRY_STATE_WORDS[state]),
  '--ir': billingIvaConditionSchema.options,
  '--iva-receptor': billingIvaConditionSchema.options,
  '--mda': ISO_CURRENCY_ALIASES,
  '--moneda': ISO_CURRENCY_ALIASES,
  '--transferencia': ['sca', 'adc'],
};

/** `config establecer <clave> <valor>`: el valor depende de la clave. Las de sí o no, también las que el asistente no edita. */
const configValues: CompletionValues = ([key]) =>
  BOOLEAN_CONFIG_KEYS.some((booleanKey) => booleanKey === key)
    ? ['si', 'no']
    : (CONFIG_FIELDS.find((field) => field.key === key)?.choices ?? []);

/** Valores de los argumentos posicionales, por nombre del argumento. */
const ARGUMENT_VALUES: Readonly<Record<string, CompletionValues>> = {
  clave: configPublicKeySchema.options,
  // `arcli datos restaurar <copia>`: los nombres cambian cada día; `ultima` es fijo.
  copia: ['ultima'],
  letra: VOUCHER_LETTERS,
  moneda: ISO_CURRENCY_ALIASES,
  shell: COMPLETION_SHELLS,
  tabla: [...PARAMETER_TABLE_NAMES, 'cotizacion'],
  tema: THEME_NAMES,
  tipo: ALL_SHORTCUTS,
  valor: configValues,
};

/** El comprobante del comando: por atajo (`nca`, `nce`) o por familia y letra (`nota-credito a`), si ya se escribió. */
function commandVoucherKind(
  command: Command,
  letter: string | undefined,
): ExportVoucherKind | VoucherKindDefinition | null | undefined {
  const name = command.name();
  const family = VOUCHER_FAMILIES.find((candidate) => candidate === name);

  if (!family) {
    return getVoucherKindByShortcut(name) ?? getExportVoucherKindByShortcut(name);
  }

  if (letter === undefined) {
    return undefined;
  }

  // Como el argumento del comando: `nota-credito A` es la A.
  const normalized = letter.toLowerCase();

  return normalized === 'e'
    ? getExportVoucherKindByFamily(family)
    : getVoucherKindByFamilyAndLetter(family, normalized as VoucherLetter);
}

/** Las notas de A, B, C y FCE asocian, de su misma letra, las familias que permite ARCA (con anulación o sin ella). */
function associableShortcuts(kind: VoucherKindDefinition): string[] {
  const families = new Set<VoucherFamily>([
    ...listAssociableFamilies(kind.family, false),
    ...listAssociableFamilies(kind.family, true),
  ]);

  return Object.values(VOUCHER_KIND_MAP)
    .filter((candidate) => candidate.letter === kind.letter && families.has(candidate.family))
    .map((candidate) => candidate.shortcut);
}

/**
 * `--ac`: lo que puede asociar la nota del comando. Una nota E, otro comprobante E (`fe`, `nde`, `nce`); una de A, B,
 * C o FCE, los de su letra que acepta ARCA. Con la familia sin letra todavía, cualquiera.
 */
function associatedValues(command: Command): CompletionValues {
  return ([letter]) => {
    const kind = commandVoucherKind(command, letter);

    if (kind === undefined) {
      return ALL_SHORTCUTS;
    }

    if (kind === null || !isNote(kind)) {
      return [];
    }

    if ('isElectronicCredit' in kind) {
      return associableShortcuts(kind);
    }

    return isExportNote(kind) ? EXPORT_VOUCHER_KINDS.map((candidate) => candidate.shortcut) : [];
  };
}

/** Los valores de una opción: `--ac` y `--periodo` dependen del comando; el resto, de la tabla. */
function optionValues(command: Command, flag: string | undefined): CompletionValues | undefined {
  if (flag === '--ac') {
    return associatedValues(command);
  }

  if (flag === '--periodo') {
    // El de `libro-iva` es un mes cerrado: de las palabras, sirve la del mes pasado.
    return command.name() === 'libro-iva' ? ['mes-pasado'] : PERIOD_WORDS;
  }

  return flag ? OPTION_VALUES[flag] : undefined;
}

/** Las letras de cada familia: `factura` y las notas tambien aceptan la E (exportacion). */
function argumentValues(command: Command, name: string): CompletionValues | undefined {
  // `constatar` acepta la E pero no la ofrece: WSCDC en testing no la encuentra (ver `resolveType`).
  if (command.name() === 'constatar' && name === 'tipo') {
    return VOUCHER_SHORTCUTS;
  }

  const family = VOUCHER_FAMILIES.find((candidate) => candidate === command.name());

  if (name !== 'letra' || !family) {
    return ARGUMENT_VALUES[name];
  }

  const exportKind = getExportVoucherKindByFamily(family);

  return exportKind ? [...getVoucherFamilyLetters(family), exportKind.letter] : getVoucherFamilyLetters(family);
}

/** El arbol de commander como lo necesita el autocompletado. */
function describeCompletionTree(command: Command): CompletionCommand {
  return {
    argumentValues: command.registeredArguments.map((argument) => argumentValues(command, argument.name())),
    name: command.name(),
    options: command.options.map((option) => ({
      flags: [option.long, option.short].filter((flag): flag is string => Boolean(flag)),
      hidden: option.hidden,
      takesValue: option.required || option.optional,
      values: optionValues(command, option.long),
    })),
    subcommands: command.commands
      .filter((subcommand) => !INTERNAL_COMMANDS.has(subcommand.name()))
      .map(describeCompletionTree),
  };
}

function parseShell(value: string): CompletionShell {
  if (!COMPLETION_SHELLS.includes(value as CompletionShell)) {
    throw new InputValidationError(`El shell "${value}" no es válido. Usá ${COMPLETION_SHELLS.join(', ')}.`);
  }

  return value as CompletionShell;
}

/** El shell pedido o, si no se paso, el de `$SHELL`. */
function resolveShell(value: string | undefined, environment: CompletionEnvironment): CompletionShell {
  if (value) {
    return parseShell(value);
  }

  const detected = detectShell(environment.shell);

  if (!detected) {
    throw new InputValidationError(
      `No se pudo saber qué shell usás${environment.shell ? ` (${environment.shell})` : ''}. Indicalo: bash, zsh o fish.`,
    );
  }

  return detected;
}

/** El autocompletado no necesita la config: si está rota, `json` vale como no puesto y el comando igual anda. */
async function isJson(command: Command): Promise<boolean> {
  return (await import('../output-json')).resolveOutputJson(command);
}

export function registerCompletionCommands(program: Command): void {
  const environment = currentCompletionEnvironment();
  const command = registerJsonOption(
    program
      .command('completado')
      .description('autocompletado con Tab para bash, zsh o fish: instalarlo, desinstalarlo o ver el script')
      .argument('[shell]', `${COMPLETION_SHELLS.join(', ')}: imprime el script; sin shell, muestra si está instalado`),
  ).action(async (shell: string | undefined, _options: unknown, self: Command) => {
    if (shell) {
      process.stdout.write(buildCompletionScript(parseShell(shell)));

      return;
    }

    const state = getCompletionState(resolveShell(undefined, environment), environment);

    writeCommandOutput(await isJson(self), {
      json: () => serializeCompletionState(state),
      text: () => formatCompletionStateAsText(state, environment.home),
    });
  });

  configureSpanishHelp(command);
  command.addHelpText('after', createCompletionHelp());

  // Pedir el comando ya es la confirmacion, como en `pdf instalar`: no se vuelve a preguntar.
  for (const [name, description, run] of [
    ['instalar', 'agregar el autocompletado al archivo de inicio del shell', installCompletion],
    ['desinstalar', 'sacar el autocompletado que agregó ARCLI', uninstallCompletion],
  ] as const) {
    const subcommand = registerJsonOption(
      command
        .command(name)
        .description(description)
        .argument('[shell]', `${COMPLETION_SHELLS.join(', ')}; por defecto el de $SHELL`),
    ).action(async (shell: string | undefined, _options: unknown, self: Command) => {
      const result = run(resolveShell(shell, environment), environment);

      writeCommandOutput(await isJson(self), {
        json: () => serializeCompletionState(result),
        text: () => formatCompletionResultAsText(result, environment.home),
      });
    });

    configureSpanishHelp(subcommand);
  }

  // Lo llama el script del shell en cada Tab: `arcli __completar -- <palabras escritas>`. Una por linea.
  program
    .command(COMPLETE_COMMAND, { hidden: true })
    .argument('[palabras...]')
    .allowUnknownOption()
    .action((words: string[] = []) => {
      const candidates = completeWords(describeCompletionTree(program), words);

      if (candidates.length > 0) {
        process.stdout.write(`${candidates.join('\n')}\n`);
      }
    });
}
