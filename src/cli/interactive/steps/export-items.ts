import { parseStrictInteger } from '../../../lib/numbers/strict-integer';
import { exportTextFieldError } from '../../../modules/catalog/export-texts';
import { DEFAULT_EXPORT_UNIT_CODE, EXPORT_UNSUPPORTED_UNIT_CODE } from '../../../modules/catalog/export-values';
import { COMMON_UNITS, commonUnitKeywords, EXPORT_COMMON_UNIT_CODES } from '../../../modules/catalog/units';
import {
  exportItemsTotalProblem,
  exportItemUnitCode,
  isAmountOnlyUnit,
  sumExportItems,
} from '../../../modules/export/export.items';
import type { ExportItemInput, ExportUnit } from '../../../modules/export/export.types';
import {
  amountInputText,
  parseExchangeRateInput,
  parseExportItemPriceInput,
} from '../../../modules/interactive/amount-input';
import {
  describeExportItem,
  FIRST_EXPORT_ITEM_DEFAULTS,
  savedUnitOfExport,
} from '../../../modules/interactive/export-items';
import { amountQuestion } from '../../../modules/interactive/steps/amount';
import type { Lens } from '../../../modules/interactive/steps/lens';
import {
  validateExportItemPrice,
  validateExportUnitCode,
  validateItemNumber,
} from '../../../modules/interactive/validators';
import { BACK, type Back, type WizardDependency, type WizardStep } from '../../../modules/interactive/wizard';
import { chooseFromFilterList, chooseOrTypeStep } from '../prompts';
import type { AssistantItems } from '../saved-items';
import { tolerantTableLoader } from '../tolerant-table';

import { editItems } from './items-editor';
import { askDescription, askTextPart, type ItemPartQuestion, type ItemsKit } from './items-kit';

export interface ExportItemsStepDef<S> {
  readonly items: Lens<S, readonly ExportItemInput[]>;
  /** La moneda de los precios, como la nombran las preguntas ("Precio unitario en USD:"). */
  readonly currency: (state: S) => string;
  /** Los ítems guardados, para elegirlos y guardarlos. */
  readonly saved?: AssistantItems;
  /** La tabla de unidades de WSFEX: se consulta una vez por flujo. */
  readonly units: () => Promise<readonly ExportUnit[]>;
  /**
   * Los items con los que arranca el editor, si todavia no se cargaron: los de la factura que se repite o los del
   * asociado de una nota. Sin esto, se pregunta el primero.
   */
  readonly initial?: (state: S) => readonly ExportItemInput[];
  /** Si el total se puede confirmar (por ejemplo, el tope de una NC); si no, el motivo. */
  readonly validateTotal?: (state: S) => (total: number) => string | true;
  /** Lo que nombra el total: "la factura", "la nota de crédito". */
  readonly voucher: string;
  readonly dependsOn?: readonly WizardDependency[];
  /**
   * Donde guarda su memo (la ultima lista y la moneda de sus precios), si no es el suyo: con `dependsOn` de la moneda,
   * otra moneda olvida la respuesta (y el paso se pregunta, tambien al editar solo "Moneda") pero no la lista.
   */
  readonly memoOf?: string;
}

/** Como en `--item`: sin `|` (separa las partes) y hasta 4000 caracteres (1770). */
function validateItemDescription(value: string): string | true {
  if (!value.trim()) {
    return 'Cada ítem necesita una descripción.';
  }

  if (value.includes('|')) {
    return 'La descripción no puede llevar "|".';
  }

  return exportTextFieldError('description', value) ?? true;
}

/** El código de ARCA y, si es de una común, sus formas: "kg" encuentra "kilogramos" y "hora", "otras unidades". */
const unitKeywords = (id: number): string =>
  [String(id), ...COMMON_UNITS.filter(({ arcaCode }) => arcaCode === id).map(commonUnitKeywords)].join(' ');

/**
 * Las comunes primero, en su orden; las demás, como las da ARCA. Sin la 0, que va sin cantidad ni precio (1775) y ARCLI
 * no acepta (`unsupportedUnitProblem`). La 97 (sena o anticipo) y la 99 (bonificacion) si: cantidad x precio es el
 * importe. Se busca por nombre, por codigo o por las formas de una comun.
 */
function unitRows(units: readonly ExportUnit[]) {
  const listed = units.filter((entry) => entry.id !== EXPORT_UNSUPPORTED_UNIT_CODE);
  const common = EXPORT_COMMON_UNIT_CODES.flatMap((code) => listed.filter(({ id }) => id === code));
  const rest = listed.filter(({ id }) => !EXPORT_COMMON_UNIT_CODES.includes(id));

  return [...common, ...rest].map(({ id, name }) => ({ keywords: unitKeywords(id), label: name, value: id }));
}

/** El código ya elegido: en la E la unidad no es un texto. */
const exportUnitTyped = (unit: number | string | undefined): number | undefined =>
  typeof unit === 'number' ? unit : undefined;

/** La unidad: de la tabla de ARCA o, sin ella, el código escrito. */
async function askUnit({ typed }: ItemPartQuestion, rows: ReturnType<typeof unitRows>): Promise<Back | true> {
  const marked = exportUnitTyped(typed.unit) ?? FIRST_EXPORT_ITEM_DEFAULTS.unit;
  // Sin la tabla de ARCA (la devolvio vacia, solo con unidades que no se aceptan, o fallo: `tolerantTableLoader`), el
  // codigo escrito, arrancando en la que tenia el item o la de por defecto: Enter la deja. Va sin validar contra la
  // tabla; la vista previa avisa y, si no vale, ARCA lo rechaza al emitir (1790).
  const unit =
    rows.length > 0
      ? await chooseFromFilterList('Unidad:', rows, {
          defaultValue: marked,
          help: 'Escribí el nombre o el código de ARCA, por ejemplo "litros" o "5".',
        })
      : await chooseOrTypeStep<number>('Unidad (ARCA no devolvió la lista), por ejemplo 7:', [], {
          parse: (text) => parseStrictInteger(text) as number,
          previous: marked,
          validate: validateExportUnitCode,
        });

  if (unit === BACK) {
    return BACK;
  }

  typed.unit = unit;

  return true;
}

/** Lo propio de la E: descripcion, cantidad, unidad e importe (o precio unitario). */
function exportItemsKit(
  {
    currency,
    saved,
    units,
  }: { readonly currency: string; readonly saved?: AssistantItems; readonly units: readonly ExportUnit[] },
  voucher: string,
  validate: ((total: number) => string | true) | undefined,
): ItemsKit<ExportItemInput> {
  const rows = unitRows(units);
  // El de un ítem guardado es un texto ("kg") o nada: se compara y se marca por el código con que va.
  const codeOf = (item: ExportItemInput): number | string =>
    item.savedItem ? exportItemUnitCode(item, units) : (item.unit ?? DEFAULT_EXPORT_UNIT_CODE);

  return {
    build: (typed, start) => ({
      ...(start?.code ? { code: start.code } : {}),
      description: (typed.description ?? '').trim(),
      quantity: parseExchangeRateInput(typed.quantity ?? '') ?? 0,
      // Con la misma unidad queda como estaba escrita, con su aviso si ARCA no la tiene.
      unit:
        start && typed.unit === codeOf(start)
          ? start.unit
          : (exportUnitTyped(typed.unit) ?? start?.unit ?? DEFAULT_EXPORT_UNIT_CODE),
      unitPrice: parseExportItemPriceInput(typed.unitPrice ?? '') ?? 0,
    }),
    currency,
    fromSaved: (line) => line,
    saved,
    unitKey: codeOf,
    unitToSave: (item) => {
      const code = codeOf(item);

      return typeof code === 'number' && isAmountOnlyUnit(code) ? undefined : savedUnitOfExport(item.unit, units);
    },
    minRowsNotice:
      'Queda al menos un ítem: ARCA no acepta un comprobante sin ítems. Para cambiarlo, modificalo con espacio.',
    describe: (item) => describeExportItem(item, units, currency),
    questions: [
      (question) =>
        askDescription(question, {
          defaultValue: FIRST_EXPORT_ITEM_DEFAULTS.description,
          validate: validateItemDescription,
        }),
      ({ mode, typed }) =>
        askTextPart('Cantidad:', 'quantity', typed, {
          defaultValue: mode === 'first' ? String(FIRST_EXPORT_ITEM_DEFAULTS.quantity) : undefined,
          validate: validateItemNumber('La cantidad'),
        }),
      (question) => askUnit(question, rows),
      ({ typed }) => {
        // Con cantidad 1 el precio es el importe del renglon: el camino rapido de un servicio (descripcion, Enter,
        // Enter, importe).
        const label = parseExchangeRateInput(typed.quantity ?? '') === 1 ? 'Importe' : 'Precio unitario';

        // Contra la unidad ya elegida: 0 o mas, negativo en la bonificacion (99) y libre en la sena o anticipo (97).
        return askTextPart(amountQuestion(label, currency), 'unitPrice', typed, {
          validate: validateExportItemPrice({
            description: typed.description ?? '',
            quantity: parseExchangeRateInput(typed.quantity ?? '') ?? 1,
            unit: exportUnitTyped(typed.unit) ?? FIRST_EXPORT_ITEM_DEFAULTS.unit,
          }),
        });
      },
    ],
    total: sumExportItems,
    // Mayor a 0 en toda E, como con `--item` (`exportItemsTotalProblem`), y lo que pida el comprobante (el tope de una
    // nota de credito).
    totalProblem: (items) => {
      const total = sumExportItems(items);

      return exportItemsTotalProblem(total) ?? validate?.(total) ?? true;
    },
    typedOf: (start) => ({
      description: start?.description,
      quantity: start ? amountInputText(start.quantity) : undefined,
      unit: start && exportUnitTyped(codeOf(start)),
      unitPrice: start ? amountInputText(start.unitPrice) : undefined,
    }),
    voucher,
  };
}

/**
 * Los items de la E (NAV-10): ARCA exige al menos uno y el total es su suma, asi que no se pregunta el monto. La carga y
 * el editor son los de `editItems`; el primero arranca con "Según detalle", 1 y unidades por defecto, y los copiados
 * (Repetir, notas) en el editor.
 */
export function exportItemsStep<S>(def: ExportItemsStepDef<S>): WizardStep<S> {
  return {
    dependsOn: def.dependsOn,
    name: 'items',
    run: async (state, { memo, previous }) => {
      const question = {
        currency: def.currency(state),
        // Una vez por comprobante, porque el gateway las recuerda (`cacheExportTables`). Si falla, se escribe el codigo.
        units: await tolerantTableLoader('unidades', 'Consultando las unidades de WSFEX...', def.units)(),
      };
      const answered = previous ? def.items.get(previous as S) : undefined;
      const items = await editItems(
        exportItemsKit({ ...question, saved: def.saved }, def.voucher, def.validateTotal?.(state)),
        {
          memo,
          start: answered ?? def.initial?.(state) ?? [],
        },
      );

      // Sin `amountChoice` no hay "monto".
      return items === BACK || items === 'monto' ? BACK : def.items.set(items, state);
    },
    memoOf: def.memoOf,
    writes: ['items'],
  };
}
