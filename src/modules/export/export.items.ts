import Big from 'big.js';

import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import {
  amountReason,
  EXCHANGE_RATE_DECIMALS,
  formatArgentineAmount,
  parseArgentineAmount,
  tooManyDecimalsReason,
} from '../../lib/numbers/argentine-amount';
import { assertRules } from '../../lib/rules/rules';
import { toArcaText } from '../../lib/text/arca-rewrite';
import { roundAmount } from '../billing/billing.amounts';
import { formatMoneyLabel } from '../billing/billing.labels';

import type { ExportRule } from './export.rule-types';
import {
  DEFAULT_EXPORT_CURRENCY_CODE,
  DEFAULT_EXPORT_UNIT_CODE,
  EXPORT_ADVANCE_UNIT_CODE,
  EXPORT_AMOUNT_ONLY_UNIT_CODES,
  EXPORT_DISCOUNT_UNIT_CODE,
  EXPORT_UNSUPPORTED_UNIT_CODE,
  type ExportItemInput,
  type ExportItemPayload,
  type ExportUnit,
  type ExportVoucherInput,
} from './export.types';

export const DEFAULT_EXPORT_ITEM_DESCRIPTION = 'Según detalle';

/** Largos maximos del item: codigo (1760) y descripcion (1770), WSFEX v3.1.0. */
const MAX_EXPORT_ITEM_CODE_LENGTH = 50;
export const MAX_EXPORT_ITEM_DESCRIPTION_LENGTH = 4000;

/** Cantidad de caracteres como los cuenta ARCA, no unidades UTF-16: un emoji es uno. */
function textLength(value: string): number {
  return [...value].length;
}

/** El error de un texto mas largo que lo que acepta ARCA, o `undefined` si entra. Cuenta lo que se manda. */
export function exportTextLengthError(options: {
  readonly code?: number;
  readonly label: string;
  readonly max: number;
  readonly value: string | undefined;
}): string | undefined {
  const length = textLength(toArcaText(options.value ?? '').trim());

  if (length <= options.max) {
    return undefined;
  }

  return `${options.label} no puede tener más de ${formatArgentineAmount(options.max)} caracteres y tiene ${formatArgentineAmount(length)}: ARCA lo rechaza${options.code === undefined ? '' : ` (error ${options.code})`}.`;
}

/**
 * Codigo y descripcion de cada item, antes de ir a ARCA: la descripcion hasta 4000 caracteres (1770, WSFEX v3.1.0).
 * El codigo hasta 50 es propio: el manual lo pone como control (1760), pero ARCA testing aprobo uno de 51 (19-4-22 y
 * 19-4-23 del 19/11/2026). Se deja como en el manual porque produccion puede aplicarlo.
 */
export function assertExportItemTexts(inputs: readonly ExportItemInput[] | undefined): void {
  for (const item of inputs ?? []) {
    const error =
      exportTextLengthError({
        code: 1760,
        label: `El código del ítem "${item.code ?? ''}"`,
        max: MAX_EXPORT_ITEM_CODE_LENGTH,
        value: item.code,
      }) ??
      exportTextLengthError({
        code: 1770,
        label: 'La descripción de un ítem',
        max: MAX_EXPORT_ITEM_DESCRIPTION_LENGTH,
        value: item.description,
      });

    if (error) {
      throw new InputValidationError(error);
    }
  }
}

/**
 * Por que ARCLI no acepta la unidad 0 (`EXPORT_UNSUPPORTED_UNIT_CODE`): el texto de `--item`, de `items` y de la unidad
 * escrita en el asistente. Con `description`, nombra el item. Las otras unidades, `undefined`.
 */
export function unsupportedUnitProblem(unit: number, description?: string): string | undefined {
  if (unit !== EXPORT_UNSUPPORTED_UNIT_CODE) {
    return undefined;
  }

  const item = description === undefined ? '' : ` del ítem "${description}"`;

  return `La unidad ${unit}${item} va sin cantidad ni precio (error 1775) y ARCLI no la acepta. Para un descuento usá la ${EXPORT_DISCOUNT_UNIT_CODE} (bonificación) y para una seña o anticipo, la ${EXPORT_ADVANCE_UNIT_CODE}.`;
}

/** Si la unidad va "solo importe" (97 y 99): cantidad y precio en 0 y el importe en `Pro_total_item` (1775). */
export function isAmountOnlyUnit(unit: number | string | undefined): boolean {
  return typeof unit === 'number' && EXPORT_AMOUNT_ONLY_UNIT_CODES.includes(unit);
}

/**
 * El problema del precio de un item con su unidad ya resuelta, o `undefined` si vale. Una sola fuente para `--item`,
 * `items` de `--cargar` y el asistente:
 *
 * - 1800 (WSFEX v3.1.0, p. 22): el precio, "mayor o igual a cero". Un ítem a precio 0 vale (testing lo aprobo en la E
 *   4-15 del 19/11/2026).
 * - 1810: con la 97 (sena o anticipo), el importe sin restriccion; con la 99 (bonificacion), menor a 0.
 */
export function exportItemPriceProblem(item: {
  readonly description: string;
  readonly quantity: number;
  readonly unit: number;
  readonly unitPrice: number;
}): string | undefined {
  const description = item.description.trim();

  if (item.unit === EXPORT_DISCOUNT_UNIT_CODE && !itemAmount(item).lt(0)) {
    return `El ítem "${description}" es una bonificación (unidad ${EXPORT_DISCOUNT_UNIT_CODE}): su importe tiene que ser negativo, por ejemplo -10 (error 1810).`;
  }

  if (!isAmountOnlyUnit(item.unit) && item.unitPrice < 0) {
    return `El precio del ítem "${description}" no puede ser negativo (error 1800). Un descuento va con la unidad ${EXPORT_DISCOUNT_UNIT_CODE} (bonificación) y una seña o anticipo, con la ${EXPORT_ADVANCE_UNIT_CODE}.`;
  }

  return undefined;
}

const ITEM_FORMAT_HINT =
  'Usá `--item "codigo|descripcion|cantidad|precio|unidad"` (el código y la unidad son opcionales).';

export interface ExportItemsResult {
  readonly items: ExportItemPayload[];
  /** Suma de los items con dos decimales. */
  readonly total: number;
}

function parseItemAmount(part: string, field: string, raw: string, options: { allowNegative?: boolean } = {}): number {
  const parsed = parseArgentineAmount(part, {
    allowNegative: options.allowNegative,
    maxDecimals: EXCHANGE_RATE_DECIMALS,
  });

  if (!parsed.ok) {
    throw new InputValidationError(describeInvalidInput(`${field} del ítem "${raw}"`, parsed.reason));
  }

  return parsed.value;
}

/**
 * Un item por flag. Se separa con `|` para no pelear con las comas de los importes:
 * `001|Servicio de consultoria|1|1000|unidad`. Con cuatro partes se omite el codigo y con tres la unidad.
 */
export function parseExportItemArgument(raw: string): ExportItemInput {
  const parts = raw.split('|').map((part) => part.trim());

  if (parts.length < 3 || parts.length > 5) {
    throw new InputValidationError(`El ítem "${raw}" no es válido. ${ITEM_FORMAT_HINT}`);
  }

  const [codeOrDescription, ...rest] = parts;
  const description = parts.length === 5 ? rest.shift() : codeOrDescription;
  const [quantityPart, pricePart, unitPart] = rest;

  if (!description || !quantityPart || !pricePart) {
    throw new InputValidationError(`El ítem "${raw}" no es válido: falta la descripción, la cantidad o el precio.`);
  }

  return {
    code: parts.length === 5 ? codeOrDescription : undefined,
    description,
    quantity: parseItemAmount(quantityPart, 'La cantidad', raw),
    unit: unitPart ? resolveExportItemUnit(unitPart) : DEFAULT_EXPORT_UNIT_CODE,
    // Con signo: el 0 y los negativos (bonificacion, anticipo) se validan con la unidad (`exportItemPriceProblem`).
    unitPrice: parseItemAmount(pricePart, 'El precio', raw, { allowNegative: true }),
  };
}

/**
 * La unidad del item puede ser el codigo de ARCA (`7`) o el nombre de la tabla (`unidad`). Llega ya recortada
 * y no vacia: `parseExportItemArgument` usa la unidad por defecto cuando la parte falta o esta en blanco.
 */
function resolveExportItemUnit(unit: string): string | number {
  return /^\d+$/.test(unit) ? Number(unit) : unit;
}

/**
 * La tabla de ARCA escribe las unidades en plural ("unidades", "kilogramos") y los ejemplos del CLI en singular
 * ("unidad"): se aceptan las dos formas, sin inventar codigos para nombres que no estan en la tabla.
 */
function singularUnitName(value: string): string {
  if (/[dlrnz]es$/.test(value)) {
    return value.slice(0, -2);
  }

  return value.endsWith('s') ? value.slice(0, -1) : value;
}

function findUnitByName(units: readonly ExportUnit[], normalized: string): ExportUnit | undefined {
  const exact = units.find((entry) => entry.name.trim().toLowerCase() === normalized);

  if (exact) {
    return exact;
  }

  const singular = singularUnitName(normalized);
  const matches = units.filter((entry) => singularUnitName(entry.name.trim().toLowerCase()) === singular);

  return matches.length === 1 ? matches[0] : undefined;
}

/** Kilogramos, metros, metros cuadrados, metros cubicos, litros y unidades (`FEXGetPARAM_UMed`). */
const COMMON_UNIT_CODES: readonly number[] = [1, 2, 3, 4, 5, DEFAULT_EXPORT_UNIT_CODE];

/** Las mas comunes, con el nombre de la tabla: no hay un comando que la liste. */
function commonUnitsHint(units: readonly ExportUnit[]): string | undefined {
  const common = units.filter(({ id }) => COMMON_UNIT_CODES.includes(id));

  return common.length > 0
    ? `Las más comunes: ${common.map(({ id, name }) => `${id} (${name.trim()})`).join(', ')}.`
    : undefined;
}

/**
 * Codigo de ARCA de la unidad: si viene un nombre se busca en la tabla de WSFEX. Un nombre desconocido
 * es un error, no un default silencioso.
 *
 * @internal Exportado para los tests.
 */
export function resolveUnitCode(unit: string | number | undefined, units: readonly ExportUnit[]): number {
  if (typeof unit === 'number') {
    const known = units.find((entry) => entry.id === unit);

    if (units.length > 0 && !known) {
      throw new InputValidationError(
        `La unidad ${unit} no existe en la tabla de ARCA.`,
        undefined,
        commonUnitsHint(units),
      );
    }

    return unit;
  }

  if (typeof unit === 'string') {
    const match = findUnitByName(units, unit.trim().toLowerCase());

    if (match) {
      return match.id;
    }

    throw new InputValidationError(
      `La unidad "${unit}" no existe en la tabla de ARCA. Usá el nombre tal como lo informa ARCA o el código numérico.`,
      undefined,
      commonUnitsHint(units),
    );
  }

  return DEFAULT_EXPORT_UNIT_CODE;
}

/** El importe de un renglon: cantidad x precio, redondeado a dos decimales. */
function itemAmount(item: Pick<ExportItemInput, 'quantity' | 'unitPrice'>): Big {
  return new Big(item.quantity).times(item.unitPrice).round(2, Big.roundHalfUp);
}

function sumItems(inputs: readonly ExportItemInput[]): Big {
  return inputs.reduce((sum, item) => sum.plus(itemAmount(item)), new Big(0));
}

/** Suma de los items como la valida el CLI: cada renglon redondeado a dos decimales. */
export function sumExportItems(inputs: readonly ExportItemInput[]): number {
  return roundAmount(sumItems(inputs));
}

/**
 * Con items, la suma (cada renglon redondeado a dos decimales) da el monto total: 1610, WSFEX v3.1.0. Sin items va un
 * renglon con el total. En el asistente los items son un bucle propio que solo termina cuando suman el monto (NAV-3).
 */
export const EXPORT_ITEMS_TOTAL_RULE: ExportRule = {
  check: (input) => {
    const { amount, items } = input;

    if (!items?.length || typeof amount !== 'number') {
      return undefined;
    }

    const total = sumItems(items);

    if (total.eq(new Big(amount).round(2, Big.roundHalfUp))) {
      return undefined;
    }

    const currency = input.currencyCode?.trim() || DEFAULT_EXPORT_CURRENCY_CODE;
    const sum = formatMoneyLabel(roundAmount(total), currency);
    const expected = formatMoneyLabel(amount, currency);

    return {
      message: `La suma de los ítems (${sum}) no coincide con \`--monto\` (\`montoTotal\`), que es ${expected}. Con \`--item\` (\`items\`) el monto es opcional: si va, tiene que ser la suma (error 1610).`,
      question: `La suma de los ítems (${sum}) no coincide con el monto total (${expected}).`,
    };
  },
  fields: ['items'],
  id: 'export-items-total',
};

/**
 * Se valida antes de consultar ARCA: un total que no cierra no tiene por que autenticar en WSAA. Con `currencyCode`
 * (`--moneda`), el error nombra esa moneda; sin ella, la de la E por defecto.
 */
export function assertExportItemsTotal(
  inputs: readonly ExportItemInput[] | undefined,
  amount: number,
  currencyCode?: string,
): void {
  assertRules([EXPORT_ITEMS_TOTAL_RULE], { amount, currencyCode, items: inputs }, {});
}

/** La unidad del item si ya es un codigo; un nombre (`"bonificacion"`) se resuelve con la tabla de WSFEX. */
function knownUnitCode(item: ExportItemInput): number | undefined {
  if (item.unit === undefined) {
    return DEFAULT_EXPORT_UNIT_CODE;
  }

  return typeof item.unit === 'number' ? item.unit : undefined;
}

/**
 * Descripcion, cantidad y precio de un item, con hasta seis decimales. La cantidad mayor a 0 es propia (tambien en la 97 y la 99: cantidad x
 * precio es el importe). El precio, contra su unidad (`exportItemPriceProblem`) si ya se sabe: con un nombre, recien
 * en `buildExportItems`, con la tabla.
 */
function assertExportItemValues(item: ExportItemInput, unit = knownUnitCode(item)): void {
  if (!item.description.trim()) {
    throw new InputValidationError('Cada ítem necesita una descripción.');
  }

  // Los decimales, como en `--item`: con mas, ARCA recibiria otro numero que el escrito.
  const quantityReason = amountReason(item.quantity, EXCHANGE_RATE_DECIMALS);

  if (quantityReason) {
    throw new InputValidationError(describeInvalidInput(`La cantidad del ítem "${item.description}"`, quantityReason));
  }

  if (!Number.isFinite(item.unitPrice)) {
    throw new InputValidationError(`El precio del ítem "${item.description}" no es válido.`);
  }

  const priceReason = tooManyDecimalsReason(item.unitPrice, EXCHANGE_RATE_DECIMALS);

  if (priceReason) {
    throw new InputValidationError(describeInvalidInput(`El precio del ítem "${item.description}"`, priceReason));
  }

  if (unit === undefined) {
    return;
  }

  const problem = unsupportedUnitProblem(unit, item.description.trim()) ?? exportItemPriceProblem({ ...item, unit });

  if (problem) {
    throw new InputValidationError(problem);
  }
}

/** Cada item, antes de consultar ARCA: lo que se puede validar sin la tabla de unidades. */
export function assertExportItemValuesBeforeTables(inputs: readonly ExportItemInput[] | undefined): void {
  inputs?.forEach((item) => assertExportItemValues(item));
}

/**
 * Por que la suma de los items no sirve como total de la E, o `undefined` si es mayor a 0. Una sola fuente para
 * `completeExportAmount` (flags y `--cargar`) y el "Confirmar" del asistente. El total mayor a 0 es propio: la 1610
 * acepta 0, pero una E en cero no tiene uso.
 */
export function exportItemsTotalProblem(total: number): string | undefined {
  if (total > 0) {
    return undefined;
  }

  // Cada renglon se redondea a dos decimales: uno de 0,004 suma 0, y "falta el monto" no diria por que.
  if (total === 0) {
    return 'Los ítems suman 0 y la E tiene que ir por un importe mayor a 0. Revisá cantidades y precios: cada renglón se redondea a dos decimales.';
  }

  // Solo con bonificaciones (99) o anticipos (97) en negativo.
  return `Los ítems suman ${formatArgentineAmount(total)} y la E tiene que ir por un importe mayor a 0. Revisá las bonificaciones y los anticipos.`;
}

/**
 * EXPO-14 (decidido el 1/12): con items, el monto total es opcional y sale de su suma, la misma que controla la 1610
 * (`EXPORT_ITEMS_TOTAL_RULE`, cada renglon redondeado a dos decimales); asi el total cierra por construccion. Antes de
 * sumar se valida cada item, para que el error sea el suyo y no "Falta el monto". Con monto se deja: si no coincide, lo
 * dice la regla. Sin items el monto sigue siendo obligatorio (`assertExportLocalFields`). Vale para flags, `--cargar` y
 * las notas E, porque se aplica al entrar a `ExportService.resolve`.
 */
export function completeExportAmount<T extends Pick<ExportVoucherInput, 'amount' | 'items'>>(input: T): T {
  if (input.amount !== undefined || !input.items?.length) {
    return input;
  }

  assertExportItemValuesBeforeTables(input.items);

  const amount = sumExportItems(input.items);

  const problem = exportItemsTotalProblem(amount);

  if (problem) {
    throw new InputValidationError(problem);
  }

  return { ...input, amount };
}

/**
 * Un item sin `--item` resume el comprobante en un renglon con el total. Con items, la suma tiene que dar
 * el monto, y se valida aca. El manual WSFEX v3.1.0 si lo pone como control (1610).
 */
export function buildExportItems(
  inputs: readonly ExportItemInput[] | undefined,
  amount: number,
  units: readonly ExportUnit[],
  defaultDescription: string,
): ExportItemsResult {
  if (!inputs || inputs.length === 0) {
    return {
      items: [
        {
          Pro_bonificacion: 0,
          Pro_codigo: '',
          Pro_ds: defaultDescription,
          Pro_precio_uni: amount,
          Pro_qty: 1,
          Pro_total_item: roundAmount(new Big(amount)),
          Pro_umed: DEFAULT_EXPORT_UNIT_CODE,
        },
      ],
      total: roundAmount(new Big(amount)),
    };
  }

  const items = inputs.map((item) => {
    const unit = resolveUnitCode(item.unit, units);

    assertExportItemValues(item, unit);

    // 1775: la 97 y la 99 van con cantidad y precio en 0 y el importe del renglon en el total.
    const amountOnly = isAmountOnlyUnit(unit);

    return {
      Pro_bonificacion: 0,
      Pro_codigo: item.code?.trim() ?? '',
      Pro_ds: item.description.trim(),
      Pro_precio_uni: amountOnly ? 0 : item.unitPrice,
      Pro_qty: amountOnly ? 0 : new Big(item.quantity).toNumber(),
      Pro_total_item: roundAmount(itemAmount(item)),
      Pro_umed: unit,
    };
  });

  assertExportItemsTotal(inputs, amount);

  const total = items.reduce((sum, item) => sum.plus(item.Pro_total_item), new Big(0));

  return { items, total: roundAmount(total) };
}
