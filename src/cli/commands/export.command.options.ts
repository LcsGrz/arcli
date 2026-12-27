import { type Command, Option } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { EXCHANGE_RATE_DECIMALS } from '../../lib/numbers/argentine-amount';
import { parseStrictInteger } from '../../lib/numbers/strict-integer';
import { type ExportVoucherKind, isExportNote } from '../../modules/catalog/export-kinds';
import { DEFAULT_EXPORT_LANGUAGE, EXPORT_LANGUAGE_HINT, type ExportType } from '../../modules/catalog/export-values';
import { parseItemArgument } from '../item-option';
import { amountOption, countryCuitOption, cuitOption, integerOption, pathOption, repeatable } from '../option-parsers';

import { collectEmails, EMAIL_FLAG_DESCRIPTION, EMAIL_SUBJECT_FLAG_DESCRIPTION } from './email-flags';
import { LEAVE_PENDING_FLAG, LEAVE_PENDING_FLAG_DESCRIPTION } from './leave-pending-flag';
import { EXPORT_REVIEW_FLAG_DESCRIPTION, REVIEW_FLAG } from './review-flag';
import { REPEAT_FLAG, REPEAT_FLAG_DESCRIPTION, SCHEDULE_FLAG, SCHEDULE_FLAG_DESCRIPTION } from './schedule-flag.texts';

function exportTypeOption(value: string): ExportType {
  const parsed = parseStrictInteger(value);

  if (parsed !== 1 && parsed !== 2 && parsed !== 4) {
    throw new InputValidationError(
      `\`--tipo-expo\` "${value}" no es válido: usá 1 (bienes), 2 (servicios) o 4 (otros).`,
    );
  }

  return parsed;
}

interface ExportOptionDefinition {
  readonly description: string;
  readonly flags: string;
  /** Alias: se aceptan pero no se listan, como en A, B y C. El flag principal los nombra. */
  readonly hidden?: boolean;
  /** Solo la factura (permiso existente, fecha de pago, misma moneda) o solo las notas (el asociado). Sin esto, las dos. */
  readonly only?: 'factura' | 'nota';
  readonly parser?: (value: string, previous: unknown) => unknown;
}

const EXPORT_OPTIONS: readonly ExportOptionDefinition[] = [
  {
    description: 'deprecado, usá --item: el total es la suma de los ítems (se saca en la 3.0.0)',
    flags: '-m, --monto <numero>',
    parser: amountOption('--monto'),
  },
  // CLIENTES-1 PR 3: `--cliente` es un cliente guardado; con un nombre que no lo es, sigue siendo el nombre hasta la 3.0.
  {
    description:
      'facturar a un cliente guardado del exterior (arcli clientes) por alias o id: completa nombre, domicilio, país, CUIT del país e ID impositivo (con un nombre, deprecado: --receptor-nombre)',
    flags: '--cliente <alias|documento>',
  },
  // CLIENTES-1 PR 5: como en A, B y C; en una nota sobre un asociado no va (el receptor sale del asociado).
  {
    description:
      'después de emitir con CAE, guardar el receptor como cliente (arcli clientes), con alias opcional; va al final o como --guardar-cliente=acme',
    flags: '--guardar-cliente [alias]',
  },
  // CLIENTES-1 PR 3: el nombre y el domicilio con los flags de A, B y C; `--domicilio-cliente` queda deprecado.
  { description: 'nombre o razón social del receptor del exterior', flags: '--receptor-nombre <texto>' },
  { description: 'domicilio del receptor en el exterior', flags: '--receptor-domicilio <texto>' },
  {
    description: 'domicilio del cliente en el exterior (deprecado: --receptor-domicilio)',
    flags: '--domicilio-cliente <texto>',
  },
  {
    description: 'país de destino por código o nombre, por ejemplo 203 o Brasil',
    flags: '--pais-destino <codigo|nombre>',
  },
  { description: 'ID impositivo del cliente en su país', flags: '--id-impositivo <texto>' },
  {
    description: 'CUIT del país del cliente; sin este flag se resuelve desde el país de destino',
    flags: '--cuit-pais <numero>',
    parser: countryCuitOption('--cuit-pais'),
  },
  {
    description: 'tipo de exportación: 1 bienes, 2 servicios (por defecto), 4 otros',
    flags: '--tipo-expo <1|2|4>',
    parser: exportTypeOption,
  },
  {
    description:
      'código de la tabla de actividades de WSFEX, por ejemplo 620100; sin flag, exportacion.actividad de la config',
    flags: '--actividad <codigo>',
    parser: integerOption('--actividad'),
  },
  { description: 'código de incoterm, por ejemplo FOB', flags: '--incoterm <codigo>' },
  { description: 'descripción del incoterm; por defecto la de la tabla de ARCA', flags: '--incoterms-desc <texto>' },
  {
    description: `código de idioma del comprobante: ${EXPORT_LANGUAGE_HINT} (por defecto, ${DEFAULT_EXPORT_LANGUAGE})`,
    flags: '--idioma <codigo>',
    parser: integerOption('--idioma'),
  },
  { description: 'forma de pago; por defecto "Transferencia Internacional"', flags: '--forma-pago <texto>' },
  {
    description:
      'permiso de embarque ya existente; repetible. Solo en bienes (--tipo-expo 1); en la factura, con --permiso-existente',
    flags: '--permiso <id>',
    parser: repeatable((value: string) => value),
  },
  {
    description: 'el permiso de embarque informado ya existe en ARCA',
    flags: '--permiso-existente',
    only: 'factura',
  },
  {
    description: 'número del comprobante E que ajusta la nota, obligatorio',
    flags: '--ar <numero>',
    only: 'nota',
    parser: integerOption('--ar'),
  },
  {
    description: 'punto de venta del comprobante asociado; por defecto el de la nota (alias: --asociado-punto-venta)',
    flags: '--apv <numero>',
    only: 'nota',
    parser: integerOption('--apv'),
  },
  {
    description: 'alias de --apv',
    flags: '--asociado-punto-venta <numero>',
    hidden: true,
    only: 'nota',
    parser: integerOption('--asociado-punto-venta'),
  },
  {
    description: 'atajo del comprobante asociado: fe (por defecto), nde o nce',
    flags: '--ac <atajo>',
    only: 'nota',
  },
  {
    description: 'tipo ARCA del comprobante asociado: 19, 20 o 21',
    flags: '--at <numero>',
    only: 'nota',
    parser: integerOption('--at'),
  },
  {
    description: 'CUIT del comprobante asociado; en la E siempre es el tuyo',
    flags: '--acuit <numero>',
    hidden: true,
    only: 'nota',
    parser: cuitOption('--acuit'),
  },
  {
    description:
      'ítem del comprobante: "codigo|descripcion|cantidad|precio|unidad" (código y unidad opcionales), o uno guardado con arcli items: "@item|cantidad" (y "|precio" para usar otro). Repetible; el total es la suma',
    flags: '--item <partes>',
    parser: repeatable(parseItemArgument),
  },
  {
    description: 'número del comprobante; por defecto, el siguiente al último de ARCA en el punto de venta',
    flags: '--numero <numero>',
    parser: integerOption('--numero'),
  },
  {
    description: 'ID de la solicitud; por defecto el siguiente de ARCA',
    flags: '--id-solicitud <numero>',
    parser: integerOption('--id-solicitud'),
  },
  {
    description: 'punto de venta (alias: --pv)',
    flags: '--punto-venta <numero>',
    parser: integerOption('--punto-venta'),
  },
  { description: 'alias de --punto-venta', flags: '--pv <numero>', hidden: true, parser: integerOption('--pv') },
  {
    description:
      'fecha del comprobante; acepta D, D/M, D/M/YY o D/M/YYYY con - o /, hoy, ayer, mañana, +N o -N (días desde hoy)',
    flags: '-f, --fecha <fecha>',
  },
  {
    description:
      'fecha de pago, solo en servicios y otros; por defecto la del comprobante; también hoy, ayer, mañana, +N o -N',
    flags: '--fecha-pago <fecha>',
    only: 'factura',
  },
  { description: 'moneda: código ISO o de ARCA; USD o DOL por defecto (alias: --mda)', flags: '--moneda <codigo>' },
  { description: 'alias de --moneda', flags: '--mda <codigo>', hidden: true },
  {
    description: 'cotización de la moneda; sin este flag se usa la de aduana que publica ARCA (alias: --cm)',
    flags: '--cotizacion-moneda <numero>',
    parser: amountOption('--cotizacion-moneda', EXCHANGE_RATE_DECIMALS),
  },
  {
    description: 'alias de --cotizacion-moneda',
    flags: '--cm <numero>',
    hidden: true,
    parser: amountOption('--cm', EXCHANGE_RATE_DECIMALS),
  },
  { description: 'el pago se cancela en la misma moneda extranjera', flags: '--misma-moneda', only: 'factura' },
  { description: 'observaciones del comprobante', flags: '--observaciones <texto>' },
  { description: 'observaciones comerciales del comprobante', flags: '--obs-comerciales <texto>' },
  {
    description: 'descripción del comprobante cuando no se informan ítems; también va al PDF',
    flags: '--descripcion <texto>',
  },
  { description: 'cargar los datos desde un archivo JSON', flags: '--cargar <ruta>', parser: pathOption },
  {
    description: 'generar el PDF del comprobante emitido, aunque la config diga otra cosa (alias: --pdf)',
    flags: '--exportar-pdf',
  },
  { description: 'alias de --exportar-pdf', flags: '--pdf', hidden: true },
  { description: 'no generar el PDF, aunque la config diga otra cosa', flags: '--sin-pdf' },
  { description: EMAIL_FLAG_DESCRIPTION, flags: '--email <emails>', parser: collectEmails },
  { description: EMAIL_SUBJECT_FLAG_DESCRIPTION, flags: '--asunto <texto>' },
  { description: 'mostrar la solicitud sin emitir en ARCA', flags: '--previsualizar' },
  { description: EXPORT_REVIEW_FLAG_DESCRIPTION, flags: REVIEW_FLAG },
  { description: 'emitir realmente en ARCA', flags: '--emitir' },
  { description: LEAVE_PENDING_FLAG_DESCRIPTION, flags: LEAVE_PENDING_FLAG },
  { description: SCHEDULE_FLAG_DESCRIPTION, flags: `${SCHEDULE_FLAG} <fecha>` },
  { description: REPEAT_FLAG_DESCRIPTION, flags: `${REPEAT_FLAG} <cada-cuánto>` },
];

function optionsFor(kind: ExportVoucherKind): readonly ExportOptionDefinition[] {
  const scope = isExportNote(kind) ? 'nota' : 'factura';

  return EXPORT_OPTIONS.filter((definition) => !definition.only || definition.only === scope);
}

/** Los flags largos que aplican a una E, incluidos los que comparte con A, B y C (`--monto`, `--fecha`...). */
export function exportOptionFlags(kind: ExportVoucherKind): ReadonlySet<string> {
  return new Set(
    optionsFor(kind)
      .map((definition) => new Option(definition.flags).long)
      .filter((flag): flag is string => Boolean(flag)),
  );
}

/**
 * Registra las opciones de una E. `hidden` las registra sin mostrarlas: `arcli factura <letra>` las acepta para la
 * letra E. Las que el comando ya tiene (`--monto`, `--fecha`...) se reusan. Devuelve las que agrego.
 */
export function registerExportOptions(
  command: Command,
  kind: ExportVoucherKind,
  options: { readonly hidden?: boolean } = {},
): Option[] {
  const existing = new Set(
    command.options.flatMap((option) => [option.short, option.long]).filter((flag): flag is string => Boolean(flag)),
  );
  const added: Option[] = [];

  for (const definition of optionsFor(kind)) {
    const option = new Option(definition.flags, definition.description);
    const flags = [option.short, option.long].filter((flag): flag is string => Boolean(flag));

    if (flags.some((flag) => existing.has(flag))) {
      continue;
    }

    if (definition.parser) {
      option.argParser(definition.parser);
    }

    // En una nota, `--repetir` se registra sin mostrarlo: el error dice que no va.
    if (options.hidden || definition.hidden || (option.long === REPEAT_FLAG && isExportNote(kind))) {
      option.hideHelp();
    }

    command.addOption(option);
    added.push(option);
  }

  return added;
}
